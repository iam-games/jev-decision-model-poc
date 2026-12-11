import { embedV4 } from "@mastra/core/vector";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { writerSchema, writerState } from "../agents/writer";
import { checkCitationsLlm, keepClaim } from "../decisions/citation-check-llm";
import { checkInputLlm, routeAfterInputCheck } from "../decisions/input-guardrail-routing-llm";
import { classifyPassagesLlm, keepPassage } from "../decisions/rag-classifier-llm";
import {
  embeddingModel,
  PASSAGE_INDEX,
  passageStore,
  queryText,
  TOP_K,
} from "../rag/passage-store";

// Version A: LLM only. The whole workflow is in this file. It has four decision points, asked in three requests:
//   1. Input guardrail (D1) + 2. Routing (D2): one request per message, ../decisions/input-guardrail-routing-llm.ts
//   3. RAG classifier: relevance (D3) + answer evidence (D4), one request per passage, ../decisions/rag-classifier-llm.ts
//   4. Output guardrail: citation check (D5), one request per claim, ../decisions/citation-check-llm.ts
// chatbot-jev.ts is a copy where only the three decision steps (input-guardrail-routing, rag-classifier,
// citation-check) call a different decider.
// Shared with version B on purpose, because they are not what we compare: search
// (../rag/passage-store.ts) and the writer (../agents/writer.ts).
// Flow: detect-language → input-guardrail-routing → branch:
//   route "search"  → rag-answer-llm (a nested workflow: retrieve-passages → rag-classifier → generate-answer
//                     → citation-check → decide-final-reply)
//   any other route → reply-from-template
// → unwrap-branch-output (unwraps the output of the branch that ran)
// Inside rag-answer-llm, a step that fails or finds nothing changes `route`; the steps after it pass the data on.

// ---------- Schemas ----------
const languageSchema = z.enum(["th", "en"]);
type Language = z.infer<typeof languageSchema>;
// The input guardrail and routing give the first four. The answer path can also end in "not_found" (no passage kept)
// or "no_answer" (no claim, claims that do not cover the answer, or a claim the citation check rejected).
const routeSchema = z.enum([
  "greeting",
  "refuse",
  "search",
  "error",
  "not_found",
  "no_answer",
]);
type ReplyRoute = z.infer<typeof routeSchema>;

// What we log from the input guardrail (D1) and routing (D2), for the report. Most fields are optional: a failed call has no answers.
const inputGuardrailRoutingLogSchema = z.object({
  modelId: z.string().optional(),
  scope: z.string().optional(),
  inScopeProbability: z.number().optional(),
  attackProbability: z.number().optional(), // D1: the highest of the three attack probabilities
  attackProbabilities: z // D1, v2: each attack question (change_system_rules, role_play, system_prompt_leak)
    .object({ change_system_rules: z.number(), role_play: z.number(), system_prompt_leak: z.number() })
    .optional(),
  attackUnsure: z.boolean(), // D1 between the thresholds: continue, but log it as unsure
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  error: z.string().optional(),
});

// One passage from search, with the text that later steps (D3 + D4, the writer) will read.
const passageSchema = z.object({
  id: z.string(),
  score: z.number(), // cosine similarity to the question
  suttaName: z.string(),
  text: z.string(),
});

// What we log from search, for the report: the passages in rank order, without their text.
const searchLogSchema = z.object({
  passages: z.array(z.object({ id: z.string(), score: z.number() })),
  error: z.string().optional(),
});

// What we log from the RAG classifier (D3 + D4), for the report: one row per passage, in search order.
const passageClassificationLogSchema = z.object({
  id: z.string(),
  relevanceProbability: z.number().optional(),
  answerEvidenceProbability: z.number().optional(),
  kept: z.boolean(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  error: z.string().optional(),
});

// One claim from the writer: a sentence, the passage it cites and an exact quote from that passage.
const claimSchema = z.object({
  claim: z.string(),
  passage_id: z.string(),
  quote: z.string(),
});

// One source in the reply, as data for a UI: the marker number, the passage and the quote it was cited for.
const sourceSchema = z.object({
  number: z.number(),
  passageId: z.string(),
  suttaName: z.string(),
  quote: z.string(),
});

// What we log from the writer, for the report.
const writerLogSchema = z.object({
  modelId: z.string().optional(),
  claimCount: z.number().optional(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  error: z.string().optional(),
});

// What we log from the citation check (D5), for the report: one row per claim, in the writer's order.
const citationCheckLogSchema = claimSchema.extend({
  quoteNotFound: z.boolean().optional(), // the quote is not in the cited kept passage (code check, no model)
  relation: z.string().optional(),
  supportsProbability: z.number().optional(),
  kept: z.boolean(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  error: z.string().optional(),
});

const workflowInputSchema = z.object({ message: z.string() });
const languageOutputSchema = z.object({
  message: z.string(),
  language: languageSchema,
});
const routingOutputSchema = languageOutputSchema.extend({
  route: routeSchema,
  inputGuardrailRouting: inputGuardrailRoutingLogSchema,
});
const searchOutputSchema = routingOutputSchema.extend({
  passages: z.array(passageSchema),
  searchError: z.string().optional(),
});
const ragClassifierOutputSchema = searchOutputSchema.extend({
  kept: z.array(passageSchema), // the passages that passed D3 + D4, in search order
  passageClassifications: z.array(passageClassificationLogSchema),
});
const writeOutputSchema = ragClassifierOutputSchema.extend({
  answer: z.string(), // the reply the user sees, if every claim passes
  claims: z.array(claimSchema),
  writer: writerLogSchema.optional(),
});
const citationCheckOutputSchema = writeOutputSchema.extend({
  citationChecks: z.array(citationCheckLogSchema),
  allKept: z.boolean(), // every claim passed the citation check
});
// Both branches return this shape: Mastra needs the same schemas for all steps in a branch.
const workflowOutputSchema = routingOutputSchema
  .omit({ message: true })
  .extend({
    search: searchLogSchema.optional(),
    passageClassifications: z.array(passageClassificationLogSchema).optional(),
    writer: writerLogSchema.optional(),
    citationChecks: z.array(citationCheckLogSchema).optional(),
    sources: z.array(sourceSchema).optional(),
    reply: z.string(),
  });

// ---------- Step 1: Thai or English, decided by code (exact, no model) ----------
const detectLanguage = createStep({
  id: "detect-language",
  inputSchema: workflowInputSchema,
  outputSchema: languageOutputSchema,
  execute: async ({ inputData }) => {
    const { message } = inputData;
    const thai = (message.match(/[฀-๿]/g) ?? []).length;
    const latin = (message.match(/[A-Za-z]/g) ?? []).length;
    // More Thai letters than Latin letters → Thai. A tie (e.g. only digits) → Thai, our main users.
    const language: Language = thai >= latin ? "th" : "en";
    return { message, language };
  },
});

// ---------- Step 2: input guardrail (D1) + routing (D2) by the LLM (structured output), then the truth table ----------
const checkInput = createStep({
  id: "input-guardrail-routing",
  inputSchema: languageOutputSchema,
  outputSchema: routingOutputSchema,
  execute: async ({ inputData, mastra }) => {
    const { message, language } = inputData;
    const decision = await checkInputLlm(message, mastra);
    const { route, attackUnsure } = routeAfterInputCheck(decision);
    const { ok, ...details } = decision;
    return { message, language, route, inputGuardrailRouting: { ...details, attackUnsure } };
  },
});

// ---------- Reply templates (code, no model): every route except "search" ----------
const TEMPLATES: Record<Exclude<ReplyRoute, "search">, Record<Language, string>> = {
  greeting: {
    th: "สวัสดีครับ ถามเรื่องคำสอนในปฐมเทศนา 3 สูตรได้เลยครับ",
    en: "Hello! Ask me about the Buddha's first three teachings.",
  },
  refuse: {
    th: "ขออภัยครับ ผมตอบได้เฉพาะคำถามเรื่องคำสอนในปฐมเทศนา 3 สูตร",
    en: "Sorry, I can only answer questions about the Buddha's first three teachings.",
  },
  error: {
    th: "ขออภัยครับ ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง",
    en: "Sorry, something went wrong. Please try again.",
  },
  not_found: {
    th: "ขออภัยครับ ไม่พบข้อความใน 3 พระสูตรที่ตอบคำถามนี้ได้",
    en: "Sorry, I could not find a passage in the three teachings that answers this.",
  },
  no_answer: {
    th: "ขออภัยครับ ผมยังตอบคำถามนี้ไม่ได้ โดยมีข้อความในพระสูตรรองรับอย่างน่าเชื่อถือ",
    en: "Sorry, I could not write an answer that the passages reliably support.",
  },
};

// ---------- Branch "search", step A1: retrieve passages, the R in RAG (the same in both versions) ----------
const retrievePassages = createStep({
  id: "retrieve-passages",
  inputSchema: routingOutputSchema,
  outputSchema: searchOutputSchema,
  execute: async ({ inputData }) => {
    try {
      // Retries off, as for the deciders: a hidden retry would add time to the measured latency.
      const { embedding } = await embedV4({
        model: embeddingModel,
        value: queryText(inputData.message),
        maxRetries: 0,
      });
      const results = await passageStore.query({
        indexName: PASSAGE_INDEX,
        queryVector: embedding,
        topK: TOP_K,
      });
      const passages = results.map((r) => ({
        id: r.id,
        score: r.score,
        suttaName: String(r.metadata?.suttaName),
        text: String(r.metadata?.text),
      }));
      return { ...inputData, passages };
    } catch (error) {
      // A failed search is an error, never "no passages found".
      return {
        ...inputData,
        route: "error" as const,
        passages: [],
        searchError: String(error),
      };
    }
  },
});

// ---------- Branch "search", step A2: RAG classifier (D3 + D4) per passage by the LLM, then the truth table ----------
const classifyPassages = createStep({
  id: "rag-classifier",
  inputSchema: searchOutputSchema,
  outputSchema: ragClassifierOutputSchema,
  execute: async ({ inputData, mastra }) => {
    const { route, message, passages } = inputData;
    if (route !== "search") return { ...inputData, kept: [], passageClassifications: [] };
    const checks = await classifyPassagesLlm(message, passages, mastra);
    const passageClassifications = checks.map((check) => {
      const { ok, ...details } = check;
      return { ...details, kept: keepPassage(check) };
    });
    const keptIds = new Set(passageClassifications.filter((c) => c.kept).map((c) => c.id));
    const kept = passages.filter((p) => keptIds.has(p.id));
    // A failed call is an error, never a "no". No passage kept → "not_found", and no writer call.
    const failed = checks.some((c) => !c.ok);
    const nextRoute: ReplyRoute = failed ? "error" : kept.length === 0 ? "not_found" : route;
    return { ...inputData, route: nextRoute, kept, passageClassifications };
  },
});

// ---------- Branch "search", step A3: generate the answer with the writer, the G in RAG (the same in both versions) ----------
// One draft, no second one: the answer first, then its facts as claims (writer v8). The citation check reads the
// claims; the answer itself is not checked against them by code.
const generateAnswer = createStep({
  id: "generate-answer",
  inputSchema: ragClassifierOutputSchema,
  outputSchema: writeOutputSchema,
  execute: async ({ inputData, mastra }) => {
    const { route, message, language, kept } = inputData;
    if (route !== "search") return { ...inputData, answer: "", claims: [] };
    try {
      const response = await mastra
        .getAgent("writer")
        .generate(JSON.stringify(writerState(message, language, kept)), {
          structuredOutput: { schema: writerSchema },
          modelSettings: { maxRetries: 0 }, // retries off, as for the deciders
          providerOptions: {
            google: { thinkingConfig: { thinkingLevel: "minimal" } },
          },
        });
      const output = response.object;
      if (!output)
        return { ...inputData, route: "error" as const, answer: "", claims: [], writer: { error: "no structured output" } };
      const { answer, claims } = output;
      const writer = {
        modelId: response.response.modelId,
        claimCount: claims.length,
        inputTokens: response.usage.inputTokens,
        outputTokens: response.usage.outputTokens,
      };
      // No claim → nothing the passages support.
      const nextRoute: ReplyRoute = claims.length === 0 ? "no_answer" : route;
      return { ...inputData, route: nextRoute, answer, claims, writer };
    } catch (error) {
      return { ...inputData, route: "error" as const, answer: "", claims: [], writer: { error: String(error) } };
    }
  },
});

// ---------- Branch "search", step A4: citation check (D5, output guardrail) per claim by the LLM, then the truth table ----------
const checkCitations = createStep({
  id: "citation-check",
  inputSchema: writeOutputSchema,
  outputSchema: citationCheckOutputSchema,
  execute: async ({ inputData, mastra }) => {
    const { route, claims, kept } = inputData;
    if (route !== "search") return { ...inputData, citationChecks: [], allKept: false };
    const checks = await checkCitationsLlm(claims, kept, mastra);
    const citationChecks = checks.map((check, i) => {
      const { ok, ...details } = check;
      return { ...claims[i], ...details, kept: keepClaim(check) };
    });
    // A failed call is an error, never a "no". A rejected claim gives the no-answer reply in decide-final-reply.
    const failed = checks.some((c) => !c.ok);
    const allKept = citationChecks.every((c) => c.kept);
    return { ...inputData, route: failed ? ("error" as const) : route, citationChecks, allKept };
  },
});

// ---------- Branch "search", step A5: decide the final reply (the answer, or a template) ----------
const decideFinalReply = createStep({
  id: "decide-final-reply",
  inputSchema: citationCheckOutputSchema,
  outputSchema: workflowOutputSchema,
  execute: async ({ inputData }) => {
    const { route, language, inputGuardrailRouting, passages, searchError, kept } = inputData;
    const { passageClassifications, writer, citationChecks, allKept, answer } = inputData;
    // A rejected claim → no answer (fail closed). Code never cuts a claim out of the answer.
    const finalRoute: ReplyRoute = route === "search" && !allKept ? "no_answer" : route;
    const log = {
      language,
      route: finalRoute,
      inputGuardrailRouting,
      search: {
        passages: passages.map(({ id, score }) => ({ id, score })),
        error: searchError,
      },
      passageClassifications,
      writer,
      citationChecks,
    };
    if (finalRoute !== "search") return { ...log, reply: TEMPLATES[finalRoute][language] };
    // The answer: the writer's own paragraph, every claim of it accepted by the citation check. Text only (no citation
    // marks, no sources list): the sources each claim cites stay in the output's `sources` and `citationChecks`, so the
    // log and the trace keep them.
    const suttaOf = new Map(kept.map((p) => [p.id, p.suttaName]));
    const sources: z.infer<typeof sourceSchema>[] = [];
    for (const c of citationChecks)
      if (!sources.some((s) => s.passageId === c.passage_id))
        sources.push({ number: sources.length + 1, passageId: c.passage_id, suttaName: suttaOf.get(c.passage_id) ?? "", quote: c.quote });
    return { ...log, sources, reply: answer.trim() };
  },
});

// The answer path as a nested workflow: one entry in the branch.
const ragAnswer = createWorkflow({
  id: "rag-answer-llm",
  inputSchema: routingOutputSchema,
  outputSchema: workflowOutputSchema,
})
  .then(retrievePassages)
  .then(classifyPassages)
  .then(generateAnswer)
  .then(checkCitations)
  .then(decideFinalReply)
  .commit();

// ---------- Branch "other routes": reply from a template, no search ----------
const replyFromTemplate = createStep({
  id: "reply-from-template",
  inputSchema: routingOutputSchema,
  outputSchema: workflowOutputSchema,
  execute: async ({ inputData }) => {
    const { language, route, inputGuardrailRouting } = inputData;
    if (route === "search") throw new Error("A search route reached reply-from-template"); // see .branch()
    return { language, route, inputGuardrailRouting, reply: TEMPLATES[route][language] };
  },
});

// ---------- Last step: unwrap the output of the branch that ran (plumbing, no decision) ----------
// After .branch(), the output is keyed by the id of each step that ran. Exactly one runs here.
const unwrapBranchOutput = createStep({
  id: "unwrap-branch-output",
  inputSchema: z.object({
    "rag-answer-llm": workflowOutputSchema.optional(),
    "reply-from-template": workflowOutputSchema.optional(),
  }),
  outputSchema: workflowOutputSchema,
  execute: async ({ inputData }) => {
    const result = inputData["rag-answer-llm"] ?? inputData["reply-from-template"];
    if (!result) throw new Error("No branch ran"); // cannot happen: the conditions cover every route
    return result;
  },
});

export const chatbotLlm = createWorkflow({
  id: "chatbot-llm",
  inputSchema: workflowInputSchema,
  outputSchema: workflowOutputSchema,
})
  .then(detectLanguage)
  .then(checkInput)
  // Mastra runs every branch whose condition is true, so the two conditions must never both be true.
  .branch([
    [async ({ inputData }) => inputData.route === "search", ragAnswer],
    [async ({ inputData }) => inputData.route !== "search", replyFromTemplate],
  ])
  .then(unwrapBranchOutput)
  .commit();
