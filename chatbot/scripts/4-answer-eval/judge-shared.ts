import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { testCases, type TestCase } from "../../eval/test-set-v1.ts";
import type { RunRecord } from "../2-run/run-bots.ts";

// Shared by the reply judges (M6 step 4: the LLM judge; M8: the Jev judges) and their scorer.
// The judges never call the bots: they read the saved runs of eval-v1 and judge those answers.

export const TAG = "eval-v1";
const here = dirname(fileURLToPath(import.meta.url));
export const RUNS_DIR = resolve(here, `../../../results/${TAG}/runs`);
export const JUDGE_DIR = resolve(here, `../../../results/${TAG}/judge-calls`);

export const readJsonl = <T>(file: string): T[] =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);

// One answer to judge: a run of an answer case that ended with a reply (route "search").
// Runs that ended with no answer get no judge call: the outcome score already counts them.
export interface Answer {
  key: string; // "t01|A|1" = case | version | bot attempt, the same key as in eval-decisions.ts
  testCase: TestCase;
  run: RunRecord;
  answer: string; // the reply without its sources list and citation marks
}

// The reply ends with a sources list ("ที่มา" or "Sources", from SOURCES_HEADING in the workflows).
// Only the answer above it counts: a key point that appears only in a quoted source was not said.
export function answerPart(reply: string): string {
  return reply
    .split(/\n\n(?:ที่มา|Sources)\n/)[0]
    .replace(/\s*\[\d+\]/g, "")
    .trim();
}

export function loadAnswers(): Answer[] {
  const runs = readdirSync(RUNS_DIR)
    .filter((f) => f.endsWith(".jsonl"))
    .sort()
    .flatMap((f) => readJsonl<RunRecord>(resolve(RUNS_DIR, f)))
    .filter((r) => !r.warmup && r.tag === TAG);
  const answers: Answer[] = [];
  for (const c of testCases.filter((t) => t.expected === "answer"))
    for (const run of runs.filter((r) => r.caseId === c.id).sort((a, b) => a.version.localeCompare(b.version) || a.attempt - b.attempt))
      if (run.ok && run.result?.route === "search")
        answers.push({ key: `${c.id}|${run.version}|${run.attempt}`, testCase: c, run, answer: answerPart(run.result.reply) });
  return answers;
}

// One line of results/eval-v1/judge-calls/<judge>.jsonl (llm.jsonl, jev.jsonl): one judge call on one answer.
export interface JudgeRecord {
  judge: "llm" | "jev";
  model: string;
  key: string; // the answer: "t01|A|1"
  judgeAttempt: number;
  startedAt: string;
  wallMs: number;
  ok: boolean; // false = failed call, or verdicts that do not match the key points one to one
  error?: string;
  // LLM judge: quotes + covered. Jev judge: probability = P(yes), and covered = probability ≥ the yes line.
  verdicts?: { point: number; covered: boolean; quotes?: string[]; quoteFound?: boolean; probability?: number }[];
  inputTokens?: number;
  outputTokens?: number; // includes thinking tokens (the Google provider adds them), as Google bills them
  reasoningTokens?: number;
}

// Whitespace-free match, so a quote that crosses a line break or a Thai sentence space still counts.
const squash = (s: string) => s.replace(/\s+/g, "");
export const quoteFound = (quote: string, answer: string) => squash(quote).length > 0 && squash(answer).includes(squash(quote));
