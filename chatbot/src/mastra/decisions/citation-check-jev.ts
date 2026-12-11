import { typeSafeAi } from "@ai-sdk/typesafe-ai";
import { Classifier } from "@mastra/core/classifier";

// Version B (LLM + Jev), request 3, decision point 4, the output guardrail: D5, the citation check (does the cited
// passage support the claim?) asked to Jev, one request per claim. Everything for the citation check of version B is in
// this file. citation-check-llm.ts has its own copy of the question wording, the quote check, the threshold and the
// truth table: when one changes, change both. The question, the state shape and "check the quote in code first" come
// from TypeSafe's citation-check cookbook.

export type Claim = { claim: string; passage_id: string; quote: string };
export type KeptPassage = { id: string; text: string };

// Step 1, in code: a quote that is not in its passage is not found (the cookbook calls it fabricated), and no
// model is needed.
// Curly quotes are normalized first, as in the cookbook. v2 (2026-10-29) removes all whitespace, where the cookbook
// only collapses it: Thai puts spaces only between phrases, and in tuning round t1 the writer copied a quote exactly
// except for one added space ("อทุกขมสุขเวทนา ที่เกิดขึ้น"), which made a true quote count as not found.
// v4 (2026-10-30): Thai digits count as Arabic digits. The passages write "อุปาทานขันธ์ ๕", and the writer copied a
// quote as "อุปาทานขันธ์ 5", so a true quote counted as not found in both versions.
function normalize(text: string): string {
  return text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50))
    .replace(/\s+/g, "");
}
// v3 (2026-10-30): a quote may join exact parts of the passage with "..." or "…", as a normal citation does. Every
// part must be in the passage, in order. In a writer v8 test the writer joined three true parts of p04 this way, the
// quote counted as not found, and the whole answer became the no-answer reply.
function quoteFound(claim: Claim, kept: KeptPassage[]): KeptPassage | undefined {
  const passage = kept.find((p) => p.id === claim.passage_id); // must cite a kept passage
  const parts = claim.quote.split(/\.{2,}|…/).map(normalize).filter((part) => part !== "");
  if (!passage || parts.length === 0) return undefined;
  const text = normalize(passage.text);
  let at = 0;
  for (const part of parts) {
    const found = text.indexOf(part, at);
    if (found === -1) return undefined;
    at = found + part.length;
  }
  return passage;
}

// The state Jev judges: the claim and the cited passage's text (the cookbook's `section`).
function citationState(claim: Claim, passage: KeptPassage) {
  return { claim: claim.claim, section: passage.text };
}

const citationQuestions = {
  // D5: the cookbook's relation question, word for word.
  relation: {
    type: "choice",
    instructions: "How does the section relate to the claim?",
    criteria: {
      supports: "The section states the claim or directly implies that it is true",
      contradicts: "The section states the opposite of the claim or implies it is false",
      says_nothing: "The section does not address what the claim asserts, either way",
    },
  },
} as const;

type Relation = keyof typeof citationQuestions.relation.criteria;

const THRESHOLDS = {
  supportsKeepAt: 0.7, // P(supports) at or above this → keep the claim
};

// Requests in flight at once, as in the RAG classifier.
const CONCURRENCY = 4;

// What the citation check returns for one claim.
export type CitationCheck =
  | { ok: true; quoteNotFound: true } // the quote check failed: no model call
  | {
      ok: true;
      quoteNotFound: false;
      relation: Relation;
      supportsProbability: number;
      inputTokens?: number;
      outputTokens?: number;
    }
  | { ok: false; error: string };

const citationCheckJev = new Classifier({
  id: "citation-check-jev",
  model: typeSafeAi.decisionModel("jev-1.14.0"), // pinned, as in input-guardrail-routing-jev.ts
  questions: citationQuestions,
});

async function checkCitation(
  claim: Claim,
  kept: KeptPassage[],
): Promise<CitationCheck> {
  const passage = quoteFound(claim, kept);
  if (!passage) return { ok: true, quoteNotFound: true };
  try {
    // Retries off: a hidden retry would add time to the measured latency.
    const result = await citationCheckJev.decide({
      state: citationState(claim, passage),
      maxRetries: 0,
    });
    const { relation } = result.answers;
    // A refused question has no choice or probability: treat it like a failed call.
    if (relation.type === "refusal") return { ok: false, error: "refusal" };
    const supportsProbability = relation.probabilities?.supports;
    if (supportsProbability === undefined)
      return { ok: false, error: "no probabilities" };
    return {
      ok: true,
      quoteNotFound: false,
      relation: relation.choice,
      supportsProbability,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
    };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

// One request per claim, CONCURRENCY at a time. The results keep the order of `claims`.
export async function checkCitationsJev(
  claims: Claim[],
  kept: KeptPassage[],
): Promise<CitationCheck[]> {
  const results: CitationCheck[] = new Array(claims.length);
  let next = 0;
  async function worker() {
    while (next < claims.length) {
      const i = next++;
      results[i] = await checkCitation(claims[i], kept);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

// The truth table for one claim: Jev gives judgments; the decision lives here, in code.
// A failed check never keeps a claim; the workflow turns any failure into the error reply.
export function keepClaim(check: CitationCheck): boolean {
  if (!check.ok || check.quoteNotFound) return false;
  return check.supportsProbability >= THRESHOLDS.supportsKeepAt;
}
