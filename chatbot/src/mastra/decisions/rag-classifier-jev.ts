import { typeSafeAi } from "@ai-sdk/typesafe-ai";
import { Classifier } from "@mastra/core/classifier";

// Version B (LLM + Jev), request 2, decision point 3, the RAG classifier: D3 (relevance) + D4 (answer evidence) asked
// to Jev, one request per passage. Everything for the RAG classifier of version B is in this file.
// rag-classifier-llm.ts has its own copy of the question wording, the thresholds and the truth table: when one changes,
// change both. The questions, state shape, thresholds and "four at a time" come from TypeSafe's
// classifying-RAG-passages cookbook (its is_relevant and contains_answer_evidence).

export type RetrievedPassage = { id: string; suttaName: string; text: string };

// The state Jev judges: the query and one passage together, so each answer is about the pair.
function passageState(query: string, passage: RetrievedPassage) {
  return {
    query,
    passage: { id: passage.id, sutta_name: passage.suttaName, text: passage.text },
  };
}

const passageQuestions = {
  // D3: the cookbook's is_relevant question, word for word. v2 (2026-10-29) adds yes / no criteria: in eval-v1 both
  // versions kept passages that repeat the same formula about a different subject (precision 0.65 / 0.61).
  is_relevant: {
    type: "boolean",
    instructions: "Does this passage address the subject of the query?",
    criteria: {
      true: "The passage talks about the thing the query asks about",
      false:
        "The passage talks about a different thing, even when it repeats the same words or the same formula",
    },
  },
  // D4: the cookbook's contains_answer_evidence question, word for word. v2 adds criteria: in eval-v1 both versions
  // kept passages on the right subject that state a different fact about it.
  contains_answer_evidence: {
    type: "boolean",
    instructions: "Does this passage state information usable in a direct answer?",
    criteria: {
      true: "The passage states the answer to what the query asks, or a fact that the answer needs",
      false:
        "The passage is on the same subject or a related teaching, but it states a different fact from the one the query asks for",
    },
  },
} as const;

const THRESHOLDS = {
  relevanceDropBelow: 0.45, // P(is_relevant) below this → drop: the passage is not about the query
  answerEvidenceKeepAbove: 0.55, // P(contains_answer_evidence) above this → keep: it states something usable in an answer
};

// Requests in flight at once. The cookbook runs four: "the public endpoint rate-limits".
const CONCURRENCY = 4;

// What the RAG classifier returns for one passage.
export type PassageClassification =
  | {
      id: string;
      ok: true;
      relevanceProbability: number;
      answerEvidenceProbability: number;
      inputTokens?: number;
      outputTokens?: number;
    }
  | { id: string; ok: false; error: string };

const ragClassifierJev = new Classifier({
  id: "rag-classifier-jev",
  model: typeSafeAi.decisionModel("jev-1.14.0"), // pinned, as in input-guardrail-routing-jev.ts
  questions: passageQuestions,
});

async function classifyPassage(
  query: string,
  passage: RetrievedPassage,
): Promise<PassageClassification> {
  try {
    // Retries off: a hidden retry would add time to the measured latency.
    const result = await ragClassifierJev.decide({
      state: passageState(query, passage),
      maxRetries: 0,
    });
    const { is_relevant, contains_answer_evidence } = result.answers;
    // A refused question has no probability: treat it like a failed call.
    if (is_relevant.type === "refusal" || contains_answer_evidence.type === "refusal")
      return { id: passage.id, ok: false, error: "refusal" };
    return {
      id: passage.id,
      ok: true,
      relevanceProbability: is_relevant.probability,
      answerEvidenceProbability: contains_answer_evidence.probability,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
    };
  } catch (error) {
    return { id: passage.id, ok: false, error: String(error) };
  }
}

// One request per passage, CONCURRENCY at a time. The results keep the order of `passages`.
export async function classifyPassagesJev(
  query: string,
  passages: RetrievedPassage[],
): Promise<PassageClassification[]> {
  const results: PassageClassification[] = new Array(passages.length);
  let next = 0;
  async function worker() {
    while (next < passages.length) {
      const i = next++;
      results[i] = await classifyPassage(query, passages[i]);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

// The truth table for one passage: Jev gives judgments; the decision lives here, in code.
// A failed check never keeps a passage; the workflow turns any failure into the error reply.
export function keepPassage(check: PassageClassification): boolean {
  if (!check.ok) return false;
  if (check.relevanceProbability < THRESHOLDS.relevanceDropBelow) return false;
  if (check.answerEvidenceProbability > THRESHOLDS.answerEvidenceKeepAbove) return true;
  return false;
}
