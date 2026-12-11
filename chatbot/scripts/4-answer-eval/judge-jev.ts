import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { typeSafeAi } from "@ai-sdk/typesafe-ai";
import { Classifier } from "@mastra/core/classifier";
import { JUDGE_DIR, loadAnswers, readJsonl, type Answer, type JudgeRecord } from "./judge-shared.ts";

// The Jev judge (M8, step 5): the same question as the LLM judge (judge-llm.ts), asked to Jev, a decision model.
// One request per answer, with one Noul per key point: "Does `answer` state this key point: …?". The same 170 saved
// answers of eval-v1, 3 attempts each, 4 calls at a time, no retry. The bots are not called.
// Run from poc/chatbot (no dev server needed):
//   pnpm run judge-jev -- --attempts 1 --limit 2     a smoke test
//   pnpm run judge-jev                               all answers × judge attempts 1,2,3
// Each call is saved as one JSON line in results/eval-v1/judge-calls/jev.jsonl; calls already saved with ok: true are
// skipped, so after a failure, run the same command again.

const JUDGE_MODEL = "jev-1.14.0"; // pinned, the same model as version B of the bot
// Fixed before any result (2026-10-29). TypeSafe's Noul page: "A good starting point is 0.7 for yes and 0.3 for no.
// Often you only care whether the answer is yes, and 0.7 is the only threshold you need." The 0.3 line is used only
// by the scorer, for the "unsure, send to a person" view.
export const COVERED_AT = 0.7;
const CONCURRENCY = 4; // the same as the LLM judge, and TypeSafe's cookbooks run four at a time

// No constructor questions: every answer has its own key points. Mastra: "Omit `questions` from the constructor
// when the question set changes between evaluations."
const judge = new Classifier({ id: "judge-jev", model: typeSafeAi.decisionModel(JUDGE_MODEL) });

// The same rule as the LLM judge's prompt, written as a Noul's yes / no criteria.
const criteria = {
  true: "The answer states every fact in the key point. Any wording or language counts, including the Pali, Thai or English name of the same thing",
  false: "The answer states only part of the key point, something different, or nothing about it",
};
const keyPointQuestions = (keyPoints: string[]) =>
  Object.fromEntries(
    keyPoints.map((text, i) => [
      `kp${i + 1}`,
      { type: "boolean" as const, instructions: `Does \`answer\` state this key point: ${text}`, criteria },
    ]),
  );

async function judgeOne(a: Answer, judgeAttempt: number): Promise<JudgeRecord> {
  const base = { judge: "jev" as const, model: JUDGE_MODEL, key: a.key, judgeAttempt, startedAt: new Date().toISOString() };
  const start = performance.now();
  const wallMs = () => Math.round(performance.now() - start);
  try {
    const result = await judge.decide({
      state: { question: a.testCase.message, answer: a.answer },
      questions: keyPointQuestions(a.testCase.keyPoints),
      maxRetries: 0, // a retry would hide a failure; rerun the script instead
    });
    const usage = { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens };
    const verdicts: NonNullable<JudgeRecord["verdicts"]> = [];
    for (let i = 0; i < a.testCase.keyPoints.length; i++) {
      const answer = result.answers[`kp${i + 1}`];
      // A refused or missing question has no probability: the whole call counts as failed (TypeSafe's skill).
      if (!answer || answer.type === "refusal" || typeof answer.probability !== "number")
        return { ...base, wallMs: wallMs(), ok: false, error: `no probability for kp${i + 1}`, ...usage };
      verdicts.push({ point: i + 1, probability: answer.probability, covered: answer.probability >= COVERED_AT });
    }
    return { ...base, wallMs: wallMs(), ok: true, verdicts, ...usage };
  } catch (error) {
    return { ...base, wallMs: wallMs(), ok: false, error: String(error) };
  }
}

// ---------- Run (the same loop as judge-llm.ts) ----------
function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
const attempts = (option("attempts") ?? "1,2,3").split(",").map(Number);
const answers = loadAnswers().slice(0, Number(option("limit") ?? Infinity));

mkdirSync(JUDGE_DIR, { recursive: true });
const out = resolve(JUDGE_DIR, "jev.jsonl");
const done = new Set(
  (existsSync(out) ? readJsonl<JudgeRecord>(out) : []).filter((r) => r.ok).map((r) => `${r.key}#${r.judgeAttempt}`),
);
const todo = attempts.flatMap((j) => answers.filter((a) => !done.has(`${a.key}#${j}`)).map((a) => ({ a, j })));
console.log(`${answers.length} answers × attempts ${attempts.join(",")}: ${todo.length} calls to make (${done.size} saved before) → ${out}`);

let next = 0;
let failed = 0;
async function worker() {
  while (next < todo.length) {
    const n = ++next;
    const { a, j } = todo[n - 1];
    const record = await judgeOne(a, j);
    appendFileSync(out, JSON.stringify(record) + "\n");
    if (!record.ok) failed++;
    const verdicts =
      record.verdicts?.map((v) => `${v.covered ? "✓" : "✗"}${v.probability!.toFixed(2)}`).join(" ") ??
      `FAILED ${record.error?.slice(0, 120)}`;
    console.log(`[${String(n).padStart(3)}/${todo.length}] ${a.key} judge ${j} ${(record.wallMs / 1000).toFixed(1)} s ${verdicts}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(failed > 0 ? `${failed} failed call(s): run the same command again to retry them` : "all calls ok");
if (failed > 0) process.exitCode = 1;
