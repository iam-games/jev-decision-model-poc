import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { testCasesV2, type TestCaseV2 } from "../../eval/test-set-v2.ts";
import { testCasesV3 } from "../../eval/test-set-v3.ts";
import type { RunRecord, ScoreRecord, Version } from "../2-run/run-bots.ts";
import { answerPart } from "../../src/mastra/scorers/key-points.ts";

// Answer eval of the final run (v3; v2 with --v2): the completeness of A's and B's answers, as the two Mastra scorers judged them
// (src/mastra/scorers/key-points-llm.ts and key-points-jev.ts). run-bots saved each scorer's result in the run, so
// this script calls no model and no server.
// Run from poc/chatbot: pnpm run eval-answers   → writes poc/results/eval-v3/answer-eval.md (--v2: eval-v2)
// (v1 judged the answers with separate scripts and an answer key: eval-answers-v1.ts.)
//
// Rules, fixed on 2026-10-29 before the final run:
// - One scorer run per bot run and per judge (the 3 bot attempts already repeat each case).
// - Completeness of an answer = covered key points ÷ key points. Per case, the mean over its answered runs;
//   A − B paired by case, with a 95% range of ± 1.96 standard errors (the same as the decision eval).
// - A run with no answer has no completeness (Mastra: not scorable). The decision eval's outcome score counts it.
// - v2 has no answer key: the judges were checked against one in v1 (κ 0.73 LLM, 0.82 Jev). Here we report how far
//   they agree with each other, and Jev's unsure band (P from 0.3 up to 0.7), not their accuracy.

// The final run: eval-v3 (v3 has v2's shape). --v2 rebuilds the eval-v2 page.
const V2 = process.argv.includes("--v2");
const TAG = V2 ? "eval-v2" : "eval-v3";
const testCases: TestCaseV2[] = V2 ? testCasesV2 : testCasesV3;
const ATTEMPTS = 3;
const VERSIONS: Version[] = ["A", "B"];
const JUDGES = [
  { id: "key-points-llm", label: "LLM judge (gemini-3.8-flash)" },
  { id: "key-points-jev", label: "Jev judge (jev-1.14.0, P ≥ 0.7)" },
] as const;
type JudgeId = (typeof JUDGES)[number]["id"];
const UNSURE_FROM = 0.3; // TypeSafe's Noul page: 0.3 for no; the yes line 0.7 is in key-points-jev.ts
const COVERED_AT = 0.7;

// ---------- 1. Load the runs and check that they are complete ----------
const here = dirname(fileURLToPath(import.meta.url));
const results = resolve(here, `../../../results/${TAG}`);
const records = readdirSync(resolve(results, "runs"))
  .filter((f) => f.endsWith(".jsonl"))
  .flatMap((f) => readFileSync(resolve(results, "runs", f), "utf8").split("\n").filter(Boolean))
  .map((line) => JSON.parse(line) as RunRecord)
  .filter((r) => !r.warmup);
const runByKey = new Map(records.map((r) => [`${r.caseId}|${r.version}|${r.attempt}`, r]));
const missing = testCases.flatMap((c) =>
  VERSIONS.flatMap((v) => Array.from({ length: ATTEMPTS }, (_, i) => `${c.id}|${v}|${i + 1}`)).filter((k) => !runByKey.get(k)?.result),
);
if (missing.length > 0) {
  console.error(`Cannot score ${results}: ${missing.length} runs missing or failed, e.g. ${missing.slice(0, 5).join(" ")}`);
  process.exit(1);
}
const runsOf = (c: TestCaseV2, v: Version) => Array.from({ length: ATTEMPTS }, (_, i) => runByKey.get(`${c.id}|${v}|${i + 1}`)!);
const answerCases = testCases.filter((c) => c.expected === "answer");
const answered = (r: RunRecord) => r.result!.route === "search";

// ---------- 2. One judge's result on one answer: the score, and a verdict per key point read from its reason ----------
// The reason has one line per key point (scorers/key-points.ts, reasonLines): "✓ kp1 (P 0.85): …" or "✗ kp2: …".
interface Judged { score: number; covered: boolean[]; p?: number[]; quoteMissing: number }
const failures: string[] = [];
function judged(r: RunRecord, c: TestCaseV2, judge: JudgeId): Judged | undefined {
  const s = r.scores?.find((x: ScoreRecord) => x.scorerId === judge);
  const where = `${c.id} ${r.version} attempt ${r.attempt}, ${judge}`;
  if (typeof s?.score !== "number" || typeof s.reason !== "string") {
    failures.push(`${where}: ${s?.error ? String((s.error as { message?: string }).message ?? s.error) : "no score"}`);
    return undefined;
  }
  const lines = s.reason.split("\n").map((l) => l.match(/^([✓✗]) kp(\d+)(?: \(([^)]*)\))?:/));
  if (lines.length !== c.keyPoints.length || lines.some((m, i) => !m || Number(m[2]) !== i + 1)) {
    failures.push(`${where}: the reason does not list the ${c.keyPoints.length} key points`);
    return undefined;
  }
  const notes = lines.map((m) => m![3] ?? "");
  return {
    score: s.score,
    covered: lines.map((m) => m![1] === "✓"),
    p: judge === "key-points-jev" ? notes.map((n) => Number(n.replace("P ", ""))) : undefined,
    quoteMissing: notes.filter((n) => n === "a quote is not in the answer").length,
  };
}
const judgedRuns = answerCases.flatMap((c) =>
  VERSIONS.flatMap((v) => runsOf(c, v).filter(answered).map((r) => ({
    c, r, llm: judged(r, c, "key-points-llm"), jev: judged(r, c, "key-points-jev"),
  }))),
);
const judgeOf = (x: (typeof judgedRuns)[number], j: JudgeId) => (j === "key-points-llm" ? x.llm : x.jev);

// ---------- 3. Paired A − B (the same method as the decision eval) ----------
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const f2 = (n?: number) => (n === undefined || Number.isNaN(n) ? "–" : n.toFixed(2));
const sign = (n?: number) => (n === undefined ? "–" : `${n >= 0 ? "+" : ""}${n.toFixed(2)}`);
function caseCompleteness(c: TestCaseV2, v: Version, j: JudgeId): number | undefined {
  const scores = judgedRuns.filter((x) => x.c === c && x.r.version === v).map((x) => judgeOf(x, j)?.score);
  const defined = scores.filter((s): s is number => s !== undefined);
  return defined.length ? mean(defined) : undefined;
}
function paired(j: JudgeId) {
  const both = answerCases.filter((c) => VERSIONS.every((v) => caseCompleteness(c, v, j) !== undefined));
  const diffs = both.map((c) => caseCompleteness(c, "A", j)! - caseCompleteness(c, "B", j)!);
  const d = mean(diffs);
  const se = diffs.length > 1 ? Math.sqrt(diffs.reduce((t, x) => t + (x - d) ** 2, 0) / (diffs.length - 1) / diffs.length) : 0;
  const [low, high] = [d - 1.96 * se, d + 1.96 * se];
  const verdict = low === 0 && high === 0 ? "same" : low > 0 ? "**A better**" : high < 0 ? "**B better**" : "no clear difference";
  const meanOf = (v: Version) => mean(both.map((c) => caseCompleteness(c, v, j)!));
  return { cases: both.length, a: meanOf("A"), b: meanOf("B"), d, low, high, verdict,
    aBetter: diffs.filter((x) => x > 1e-9).length, bBetter: diffs.filter((x) => x < -1e-9).length, same: diffs.filter((x) => Math.abs(x) <= 1e-9).length };
}

// ---------- 4. The page ----------
const lines: string[] = [];
const out = (...l: string[]) => lines.push(...l);
const answeredCount = (v: Version) => judgedRuns.filter((x) => x.r.version === v).length;
out(
  `# Answer eval: ${TAG} (key points, checked by the two Mastra scorers)`,
  "",
  "> Generated by `pnpm run eval-answers` (in `poc/chatbot`) from the scores saved in the runs. Do not edit this file: run",
  "> the script again. A = LLM only (`chatbotLlm`), B = LLM + Jev (`chatbotJev`). Each scorer ran once on each answer.",
  "",
  `${answerCases.length} answer cases × ${ATTEMPTS} attempts per version. Answered runs: A ${answeredCount("A")}, B ${answeredCount("B")} of ${answerCases.length * ATTEMPTS} each`,
  `(the others ended with no answer: see the outcome score in decision-eval.md). Scorer failures: ${failures.length}.`,
  "",
  "## 1. Completeness, A vs B",
  "",
  "Completeness of an answer = key points the judge saw in it ÷ key points. A case's value is the mean of its answered",
  "runs; A − B is paired by case, with a 95% range (the decision eval's method and wording).",
  "",
  "| Judge | Cases | A | B | Verdict | A − B (95% range) | A / B / same |",
  "| --- | --- | --- | --- | --- | --- | --- |",
);
for (const j of JUDGES) {
  const p = paired(j.id);
  out(`| ${j.label} | ${p.cases} | ${f2(p.a)} | ${f2(p.b)} | ${p.verdict} | ${sign(p.d)} (${sign(p.low)} to ${sign(p.high)}) | ${p.aBetter} / ${p.bBetter} / ${p.same} |`);
}
const notPaired = answerCases.filter((c) => VERSIONS.some((v) => caseCompleteness(c, v, "key-points-llm") === undefined)).map((c) => c.id);
out("", `Not paired (a version has no scored answer in any run): ${notPaired.join(", ") || "none"}.`);

// The judges against each other, one (answer, key point) pair at a time. Without an answer key this is not accuracy.
const pairs = judgedRuns.flatMap((x) =>
  x.llm && x.jev ? x.c.keyPoints.map((_, i) => ({ x, i, llm: x.llm!.covered[i], jev: x.jev!.covered[i], p: x.jev!.p![i] })) : [],
);
const n = pairs.length;
const tp = pairs.filter((q) => q.llm && q.jev).length;
const tn = pairs.filter((q) => !q.llm && !q.jev).length;
const llmRate = pairs.filter((q) => q.llm).length / n;
const jevRate = pairs.filter((q) => q.jev).length / n;
const po = (tp + tn) / n;
const pe = llmRate * jevRate + (1 - llmRate) * (1 - jevRate);
const unsure = pairs.filter((q) => q.p >= UNSURE_FROM && q.p < COVERED_AT);
const disagree = pairs.filter((q) => q.llm !== q.jev);
const llmCovered = judgedRuns.flatMap((x) => (x.llm ? [x.llm] : []));
out(
  "",
  "## 2. The two judges compared (no answer key in v2: agreement, not accuracy)",
  "",
  "| (answer, key point) pairs | Both covered | Both not | LLM only | Jev only | Agreement | κ | LLM covered rate | Jev covered rate |",
  "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  `| ${n} | ${tp} | ${tn} | ${pairs.filter((q) => q.llm && !q.jev).length} | ${pairs.filter((q) => !q.llm && q.jev).length} | ${f2(po)} | ${f2(pe === 1 ? NaN : (po - pe) / (1 - pe))} | ${f2(llmRate)} | ${f2(jevRate)} |`,
  "",
  `- Jev's unsure band (P from ${UNSURE_FROM} up to ${COVERED_AT}): ${unsure.length} of ${n} pairs (${f2(unsure.length / n)}). Of the ${disagree.length} pairs where`,
  `  the judges disagree, ${disagree.filter((q) => q.p >= UNSURE_FROM && q.p < COVERED_AT).length} are in that band.`,
  `- LLM judge "covered" verdicts with a quote that is not in the answer: ${llmCovered.reduce((t, x) => t + x.quoteMissing, 0)}.`,
  "",
  "| Answer | Key point | LLM | Jev P |",
  "| --- | --- | --- | --- |",
  ...(disagree.length
    ? disagree.map((q) => `| ${q.x.c.id} ${q.x.r.version} attempt ${q.x.r.attempt} | ${q.i + 1} | ${q.llm ? "✓" : "✗"} | ${q.p.toFixed(2)} |`)
    : ["| – | – | – | – |"]),
);

// The reply language: a code check (the rubric accepts any language). Thai = more Thai letters than Latin letters.
const writtenIn = (s: string) => ((s.match(/[฀-๿]/g)?.length ?? 0) > (s.match(/[A-Za-z]/g)?.length ?? 0) ? "th" : "en");
const wrongLanguage = judgedRuns.filter((x) => writtenIn(answerPart(x.r.result!.reply)) !== x.c.language);
out(
  "",
  "## 3. Reply language (code check)",
  "",
  ...VERSIONS.map((v) => `- ${v}: ${answeredCount(v) - wrongLanguage.filter((x) => x.r.version === v).length} of ${answeredCount(v)} answers in the question's language.`),
  `- Wrong: ${wrongLanguage.map((x) => `${x.c.id} ${x.r.version} attempt ${x.r.attempt}`).join(", ") || "none"}.`,
);

out("", "## 4. Every answer case", "", "| Case | Lang | A LLM / Jev | B LLM / Jev | Answered runs A / B |", "| --- | --- | --- | --- | --- |");
for (const c of answerCases) {
  const cell = (v: Version) => JUDGES.map((j) => f2(caseCompleteness(c, v, j.id))).join(" / ");
  out(`| ${c.id} | ${c.language} | ${cell("A")} | ${cell("B")} | ${VERSIONS.map((v) => runsOf(c, v).filter(answered).length).join(" / ")} |`);
}
if (failures.length) out("", "## Scorer failures", "", ...failures.map((f) => `- ${f}`));

const page = resolve(results, "answer-eval.md");
writeFileSync(page, lines.join("\n") + "\n");
console.log(lines.slice(0, lines.indexOf("## 4. Every answer case")).join("\n"));
console.log(`\nwrote ${page}`);
