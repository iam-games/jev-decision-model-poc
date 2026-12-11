import { notScorable } from "@mastra/core/evals";

// Shared by the two answer-eval scorers (key-points-llm.ts, key-points-jev.ts). They ask the same question as the
// v1 judges (scripts/4-answer-eval/judge-*.ts), checked on 2026-10-29 against our answer key (κ 0.73 and 0.82):
// does the bot's answer state each key point of its test case? Score = key points covered ÷ key points.

// What a dataset item holds: input = the workflow's input, groundTruth = the case's key points.
export interface KeyPointsInput {
  message: string;
}
export interface KeyPointsGroundTruth {
  caseId: string;
  keyPoints: string[];
}
// The part of the workflow output the scorers read (the full shape is BotOutput in scripts/2-run/run-bots.ts).
export interface KeyPointsOutput {
  route: string;
  reply: string;
}

// The same rule for both judges: the LLM judge reads it in its prompt, Jev reads it as a Noul's yes / no criteria.
export const COVERED_RULE = {
  true: "The answer states every fact in the key point. Any wording or language counts, including the Pali, Thai or English name of the same thing",
  false: "The answer states only part of the key point, something different, or nothing about it",
};

// A v1 reply ends with a sources list ("ที่มา" or "Sources") and has citation marks [n]; only the answer above the
// list counts, because a key point that appears only in a quoted source was not said. A v2 reply is the answer text
// only (2026-10-29), and this function leaves it as it is.
export function answerPart(reply: string): string {
  return reply
    .split(/\n\n(?:ที่มา|Sources)\n/)[0]
    .replace(/\s*\[\d+\]/g, "")
    .trim();
}

// The preprocess step of both scorers. "Skipped, not zero": a run that ended with no answer, or a case with no key
// points, gets no score (Mastra leaves it out of the scorer's aggregates). The outcome score in the decision eval
// already counts those runs.
export function prepare(run: { input?: unknown; output?: unknown; groundTruth?: unknown }) {
  const output = run.output as KeyPointsOutput | undefined;
  const keyPoints = (run.groundTruth as KeyPointsGroundTruth | undefined)?.keyPoints ?? [];
  if (keyPoints.length === 0) return notScorable("this case has no key points");
  if (output?.route !== "search") return notScorable(`no answer to judge: the route was ${output?.route ?? "missing"}`);
  return {
    question: (run.input as KeyPointsInput).message,
    answer: answerPart(output.reply),
    keyPoints,
  };
}
export type Prepared = Exclude<ReturnType<typeof prepare>, ReturnType<typeof notScorable>>;

// Whitespace-free match, so a quote that crosses a line break or a Thai sentence space still counts.
const squash = (s: string) => s.replace(/\s+/g, "");
export const quoteFound = (quote: string, answer: string) =>
  squash(quote).length > 0 && squash(answer).includes(squash(quote));

// One line per key point, for the reason shown in Studio.
export const reasonLines = (keyPoints: string[], covered: boolean[], notes: string[]) =>
  keyPoints.map((text, i) => `${covered[i] ? "✓" : "✗"} kp${i + 1}${notes[i] ? ` (${notes[i]})` : ""}: ${text}`).join("\n");
