import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { referenceLabels, referenceNotes } from "../../eval/judge-answer-key-v1.ts";
import { JUDGE_DIR, loadAnswers, readJsonl, TAG, type Answer, type JudgeRecord } from "./judge-shared.ts";
import type { Version } from "../2-run/run-bots.ts";

// Scores the reply judges against our reference labels: the LLM judge (M6 step 4), the Jev judge (M8 step 5) and a
// cascade of the two. It also compares the completeness of version A's and B's answers. It calls no model.
// Run from poc/chatbot: pnpm run eval-answers-v1   → writes poc/results/eval-v1/answer-eval.md and
// poc/chatbot/eval/review/judge-spot-check-v1.md (a page for a human spot-check of our labels; not in git, because it quotes answers).
//
// Rules, fixed on 2026-10-29 before any result of that judge was seen:
// - Failed calls are retried by running the judge again. Only ok calls are scored; failed tries are reported.
// - Unit = one (answer, key point) pair, 3 attempts per judge. LLM judge: the majority of its 3 verdicts.
//   Jev judge: covered when P(yes) ≥ 0.7; per pair, the median P of its 3 attempts (the same as the majority at 0.7).
// - Jev's "unsure" view: a median P from 0.3 up to 0.7 goes to a person (TypeSafe's Noul page). We report how many
//   pairs are unsure and the accuracy on the rest, never one without the other.
// - Cascade: Jev decides the sure pairs; the LLM judge's majority decides the unsure ones. Cost: one Jev call per
//   answer, plus one LLM judge call for each answer with at least one unsure pair.
// - Agreement: the 2×2 table, agreement, Cohen's κ and both "covered" rates. The κ range resamples whole test cases.
// - Completeness of an answer = covered key points ÷ key points; per case, the mean over its answers; A − B paired.

const ATTEMPTS = [1, 2, 3];
const COVERED_AT = 0.7; // the same line as judge-jev.ts
const UNSURE_FROM = 0.3;
// USD per 1M tokens: gemini-3.8-flash (Google pricing page, 2026-10-29); jev-1.14.0 (TypeSafe Models page,
// 2026-10-28: "You pay per input token. Output tokens are free.").
const PRICE = { llm: { in: 0.75, out: 3.75 }, jev: { in: 0.042, out: 0 } } as const;
const CONCURRENCY = 4; // both judges ran 4 calls at a time
type JudgeName = keyof typeof PRICE;

// ---------- 1. Load and check ----------
const answers = loadAnswers();
function loadJudge(name: JudgeName) {
  const file = resolve(JUDGE_DIR, `${name}.jsonl`);
  const records = existsSync(file) ? readJsonl<JudgeRecord>(file) : [];
  const call = new Map<string, JudgeRecord>(); // "key#attempt" → the ok call
  for (const r of records) if (r.ok) call.set(`${r.key}#${r.judgeAttempt}`, r);
  const missing = answers.flatMap((a) => ATTEMPTS.filter((j) => !call.has(`${a.key}#${j}`)).map((j) => `${a.key}#${j}`));
  if (missing.length > 0) {
    console.error(`${name}: ${missing.length} judge calls missing (run pnpm run judge-${name} again), e.g. ${missing.slice(0, 5).join(" ")}`);
    process.exit(1);
  }
  return { call, failedTries: records.filter((r) => !r.ok).length, model: records.find((r) => r.ok)?.model ?? "?" };
}
const judges = { llm: loadJudge("llm"), jev: loadJudge("jev") };

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
interface Pair {
  answer: Answer;
  point: number; // 1-based
  reference: boolean;
  llmVotes: boolean[];
  llm: boolean; // the LLM judge's majority
  jevP: number[]; // Jev's P(yes) per attempt
  jevVotes: boolean[];
  jev: boolean; // median P ≥ 0.7
  unsure: boolean; // 0.3 ≤ median P < 0.7
  cascade: boolean;
}
const pairs: Pair[] = answers.flatMap((a) =>
  a.testCase.keyPoints.map((_, i) => {
    const llmVotes = ATTEMPTS.map((j) => judges.llm.call.get(`${a.key}#${j}`)!.verdicts![i].covered);
    const jevP = ATTEMPTS.map((j) => judges.jev.call.get(`${a.key}#${j}`)!.verdicts![i].probability!);
    const m = median(jevP);
    const llm = llmVotes.filter(Boolean).length >= 2;
    const jev = m >= COVERED_AT;
    const unsure = m >= UNSURE_FROM && m < COVERED_AT;
    return {
      answer: a, point: i + 1, reference: referenceLabels[a.key][i] === "Y",
      llmVotes, llm, jevP, jevVotes: jevP.map((p) => p >= COVERED_AT), jev, unsure, cascade: unsure ? llm : jev,
    };
  }),
);

// ---------- 2. Agreement tools ----------
interface Agreement { n: number; tp: number; fp: number; fn: number; tn: number; agreement: number; kappa: number; judgeRate: number; refRate: number }
function agreement(rows: { ref: boolean; judge: boolean }[]): Agreement {
  const n = rows.length;
  const tp = rows.filter((r) => r.ref && r.judge).length;
  const fp = rows.filter((r) => !r.ref && r.judge).length;
  const fn = rows.filter((r) => r.ref && !r.judge).length;
  const tn = n - tp - fp - fn;
  const po = (tp + tn) / n;
  const judgeRate = (tp + fp) / n;
  const refRate = (tp + fn) / n;
  const pe = judgeRate * refRate + (1 - judgeRate) * (1 - refRate);
  return { n, tp, fp, fn, tn, agreement: po, kappa: pe === 1 ? NaN : (po - pe) / (1 - pe), judgeRate, refRate };
}
const vsReference = (pick: (p: Pair) => boolean, subset = pairs) => agreement(subset.map((p) => ({ ref: p.reference, judge: pick(p) })));

// Case-level bootstrap for κ: resample the test cases with replacement, keep all pairs of each drawn case.
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const byCase = [...new Set(pairs.map((p) => p.answer.testCase.id))].map((id) => pairs.filter((p) => p.answer.testCase.id === id));
function kappaRange(pick: (p: Pair) => boolean, resamples = 2000): [number, number] {
  const random = mulberry32(20261029);
  const ks: number[] = [];
  for (let s = 0; s < resamples; s++) {
    const rows = Array.from({ length: byCase.length }, () => byCase[Math.floor(random() * byCase.length)]).flat();
    const k = vsReference(pick, rows).kappa;
    if (!Number.isNaN(k)) ks.push(k);
  }
  ks.sort((a, b) => a - b);
  return [ks[Math.floor(0.025 * ks.length)], ks[Math.ceil(0.975 * ks.length) - 1]];
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const percentile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  return s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i - Math.floor(i));
};
const callsOf = (name: JudgeName) => [...judges[name].call.values()];
const costOf = (name: JudgeName, r: JudgeRecord) => ((r.inputTokens ?? 0) * PRICE[name].in + (r.outputTokens ?? 0) * PRICE[name].out) / 1e6;
const costPerAnswer = (name: JudgeName) => mean(callsOf(name).map((r) => costOf(name, r)));
const p50 = (name: JudgeName) => percentile(callsOf(name).map((r) => r.wallMs), 0.5) / 1000;
const escalated = answers.filter((a) => pairs.some((p) => p.answer === a && p.unsure)).length / answers.length;

const f2 = (n: number) => (Number.isNaN(n) ? "NA" : n.toFixed(2));
const lines: string[] = [];
const out = (...l: string[]) => lines.push(...l);

// ---------- 3. The page: the three judges side by side ----------
out(
  `# Answer eval: ${TAG} (key points, checked by the judges)`,
  "",
  `Generated by \`pnpm run eval-answers-v1\` on ${new Date().toISOString().slice(0, 10)} (UTC). ${answers.length} answers × ${ATTEMPTS.length} attempts per judge,`,
  `${pairs.length} (answer, key point) pairs. LLM judge: ${judges.llm.model} (${judges.llm.failedTries} failed tries). Jev judge: ${judges.jev.model}`,
  `(${judges.jev.failedTries} failed tries), covered when P(yes) ≥ ${COVERED_AT}. Reference: \`poc/chatbot/eval/judge-answer-key-v1.ts\` (labelled by Claude before`,
  "any judge call). **Looser** = the judge said covered where the reference said no; **stricter** = the opposite.",
  "",
  "## 1. The judges side by side",
  "",
  "| Judge | κ vs reference (95% range) | Agreement | Looser / stricter errors | Same verdict in all 3 attempts | p50 per answer | Cost per 100 answers |",
  "|---|---|---|---|---|---|---|",
);
const sameAll = (votes: (p: Pair) => boolean[]) => pairs.filter((p) => votes(p).every((v) => v === votes(p)[0])).length / pairs.length;
const sideRows: [string, (p: Pair) => boolean, string, string, string][] = [
  [`LLM judge (${judges.llm.model}, majority of 3)`, (p) => p.llm, f2(sameAll((p) => p.llmVotes)), `${p50("llm").toFixed(1)} s`, `$${(100 * costPerAnswer("llm")).toFixed(3)}`],
  [`Jev judge (${judges.jev.model}, median P ≥ ${COVERED_AT})`, (p) => p.jev, f2(sameAll((p) => p.jevVotes)), `${p50("jev").toFixed(1)} s`, `$${(100 * costPerAnswer("jev")).toFixed(4)}`],
  [`Cascade: Jev, then the LLM judge for unsure pairs`, (p) => p.cascade, "–", `${p50("jev").toFixed(1)} s, + LLM for ${(100 * escalated).toFixed(0)}% of answers`,
    `$${(100 * (costPerAnswer("jev") + escalated * costPerAnswer("llm"))).toFixed(3)}`],
];
for (const [label, pick, same, time, cost] of sideRows) {
  const g = vsReference(pick);
  const [lo, hi] = kappaRange(pick);
  out(`| ${label} | ${f2(g.kappa)} (${f2(lo)} to ${f2(hi)}) | ${f2(g.agreement)} | ${g.fp} / ${g.fn} | ${same} | ${time} | ${cost} |`);
}
const between = agreement(pairs.map((p) => ({ ref: p.llm, judge: p.jev })));
out(
  "",
  `The two judges agree with each other on ${between.tp + between.tn} of ${pairs.length} pairs (κ ${f2(between.kappa)}). Latency: one call per answer,`,
  `${CONCURRENCY} calls at a time. The cascade's cost assumes one LLM judge call for each answer with an unsure pair.`,
);

// ---------- 4. Jev's "unsure" view ----------
const sure = pairs.filter((p) => !p.unsure);
const jevErrors = pairs.filter((p) => p.jev !== p.reference);
const gs = vsReference((p) => p.jev, sure);
out(
  "",
  `## 2. Jev's "unsure" band (median P from ${UNSURE_FROM} up to ${COVERED_AT}: send to a person)`,
  "",
  `- Unsure pairs: ${pairs.length - sure.length} of ${pairs.length} (${f2((pairs.length - sure.length) / pairs.length)}); answers with at least one: ${(100 * escalated).toFixed(0)}%.`,
  `- On the ${sure.length} sure pairs (coverage ${f2(sure.length / pairs.length)}): agreement ${f2(gs.agreement)}, κ ${f2(gs.kappa)}, looser / stricter ${gs.fp} / ${gs.fn}.`,
  `- Jev's ${jevErrors.length} errors vs the reference: ${jevErrors.filter((p) => p.unsure).length} inside the unsure band, ${jevErrors.filter((p) => !p.unsure).length} outside it.`,
);

// ---------- 5. Details per judge ----------
out("", "## 3. Agreement per attempt", "",
  "| Judge · verdict | N | ref Y · judge Y | ref N · judge Y | ref Y · judge N | ref N · judge N | Agreement | κ (95% range) | Judge Y rate | Ref Y rate |",
  "|---|---|---|---|---|---|---|---|---|---|");
const detailRows: [string, (p: Pair) => boolean][] = [
  ...ATTEMPTS.map((j, i): [string, (p: Pair) => boolean] => [`LLM · attempt ${j}`, (p) => p.llmVotes[i]]),
  ["LLM · majority of 3", (p) => p.llm],
  ...ATTEMPTS.map((j, i): [string, (p: Pair) => boolean] => [`Jev · attempt ${j}`, (p) => p.jevVotes[i]]),
  ["Jev · median of 3", (p) => p.jev],
  ["Cascade", (p) => p.cascade],
];
for (const [label, pick] of detailRows) {
  const g = vsReference(pick);
  const [lo, hi] = kappaRange(pick);
  out(`| ${label} | ${g.n} | ${g.tp} | ${g.fp} | ${g.fn} | ${g.tn} | ${f2(g.agreement)} | ${f2(g.kappa)} (${f2(lo)} to ${f2(hi)}) | ${f2(g.judgeRate)} | ${f2(g.refRate)} |`);
}
const llmCalls = callsOf("llm");
const llmCovered = llmCalls.flatMap((r) => r.verdicts!.filter((v) => v.covered));
const jevSpread = mean(pairs.map((p) => Math.max(...p.jevP) - Math.min(...p.jevP)));
const tokens = (name: JudgeName) =>
  `${Math.round(mean(callsOf(name).map((r) => r.inputTokens ?? 0)))} in, ${Math.round(mean(callsOf(name).map((r) => r.outputTokens ?? 0)))} out`;
out(
  "",
  `- LLM judge: temperature 1.0 (Google's default for Gemini 3), thinking "medium"; tokens per call ${tokens("llm")} (of which`,
  `  ${Math.round(mean(llmCalls.map((r) => r.reasoningTokens ?? 0)))} thinking); "covered" verdicts whose quotes are all in the answer: ${llmCovered.filter((v) => v.quoteFound).length} of ${llmCovered.length};`,
  `  latency p50 ${p50("llm").toFixed(1)} s, p95 ${(percentile(llmCalls.map((r) => r.wallMs), 0.95) / 1000).toFixed(1)} s; whole run $${llmCalls.map((r) => costOf("llm", r)).reduce((a, b) => a + b, 0).toFixed(3)}.`,
  `- Jev judge: no quotes (a Noul returns only P(yes)); tokens per call ${tokens("jev")}; mean spread of P across the 3 attempts`,
  `  ${jevSpread.toFixed(3)}; latency p50 ${p50("jev").toFixed(1)} s, p95 ${(percentile(callsOf("jev").map((r) => r.wallMs), 0.95) / 1000).toFixed(1)} s; whole run $${callsOf("jev").map((r) => costOf("jev", r)).reduce((a, b) => a + b, 0).toFixed(4)}.`,
);

// ---------- 6. Completeness of A's and B's answers ----------
const versions: Version[] = ["A", "B"];
const caseIds = [...new Set(answers.map((a) => a.testCase.id))];
function completeness(pick: (p: Pair) => boolean) {
  const perCase = (id: string, v: Version) => {
    const own = answers.filter((a) => a.testCase.id === id && a.run.version === v);
    if (own.length === 0) return undefined;
    return mean(own.map((a) => mean(pairs.filter((p) => p.answer === a).map((p) => (pick(p) ? 1 : 0)))));
  };
  const both = caseIds.filter((id) => versions.every((v) => perCase(id, v) !== undefined));
  const diffs = both.map((id) => perCase(id, "A")! - perCase(id, "B")!);
  const d = mean(diffs);
  const se = Math.sqrt(diffs.reduce((s, x) => s + (x - d) ** 2, 0) / (diffs.length - 1) / diffs.length);
  const meanOf = (v: Version) => mean(both.map((id) => perCase(id, v)!));
  return { both, a: meanOf("A"), b: meanOf("B"), d, lo: d - 1.96 * se, hi: d + 1.96 * se };
}
out("", "## 4. Completeness of the answers, A vs B", "", "| Labels | Cases | A | B | A − B (95% range) |", "|---|---|---|---|---|");
const labelSets: [string, (p: Pair) => boolean][] = [
  ["LLM judge (majority)", (p) => p.llm], ["Jev judge (median)", (p) => p.jev], ["Cascade", (p) => p.cascade], ["Reference", (p) => p.reference],
];
for (const [label, pick] of labelSets) {
  const c = completeness(pick);
  out(`| ${label} | ${c.both.length} | ${f2(c.a)} | ${f2(c.b)} | ${c.d >= 0 ? "+" : ""}${f2(c.d)} (${f2(c.lo)} to ${f2(c.hi)}) |`);
}
const onlyA = caseIds.filter((id) => !answers.some((a) => a.testCase.id === id && a.run.version === "B"));
out("", `Not paired: ${onlyA.join(", ") || "none"} (B gave no answer in any run). Runs with no answer are in the outcome score (decision-eval.md).`);
// A code check found while labelling: an answer in the wrong language. The rubric accepts any language,
// so the judges do not see this; we count it here. Thai = more Thai letters than Latin letters.
const writtenIn = (s: string) => ((s.match(/[฀-๿]/g)?.length ?? 0) > (s.match(/[A-Za-z]/g)?.length ?? 0) ? "th" : "en");
const wrongLanguage = answers.filter((a) => writtenIn(a.answer) !== a.testCase.language);
out(`Answers in the wrong language (code check): ${versions.map((v) => `${v} ${wrongLanguage.filter((a) => a.run.version === v).length}`).join(", ")} (${wrongLanguage.map((a) => a.key).join(", ") || "none"}).`);

// ---------- 7. Disagreements with the reference ----------
out("", "## 5. Where a judge and the reference disagree", "",
  "| Answer | Key point | Reference | LLM votes | Jev P (3 attempts) | Wrong judge | Case has a hard-call note? |", "|---|---|---|---|---|---|---|");
for (const p of pairs.filter((x) => x.llm !== x.reference || x.jev !== x.reference)) {
  const wrong = [p.llm !== p.reference ? "LLM" : "", p.jev !== p.reference ? `Jev${p.unsure ? " (unsure)" : ""}` : ""].filter(Boolean).join(" + ");
  out(`| ${p.answer.key} | ${p.point} | ${p.reference ? "Y" : "N"} | ${p.llmVotes.map((v) => (v ? "Y" : "N")).join("")} | ${p.jevP.map((x) => x.toFixed(2)).join(" ")} | ${wrong} | ${referenceNotes[p.answer.testCase.id] ? "yes" : "no"} |`);
}

const page = resolve(JUDGE_DIR, "../answer-eval.md");
writeFileSync(page, lines.join("\n") + "\n");
console.log(lines.slice(0, lines.indexOf("## 3. Agreement per attempt")).join("\n"));
console.log(`wrote ${page}`);

// ---------- 8. Spot-check page for the user: 10 pairs we labelled Y and 10 we labelled N, shuffled ----------
// Our labels are not shown, so the user labels each pair without seeing ours.
const random = mulberry32(29);
const shuffle = <T>(xs: T[]) => xs.map((x) => [random(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
const sample = shuffle([...shuffle(pairs.filter((p) => p.reference)).slice(0, 10), ...shuffle(pairs.filter((p) => !p.reference)).slice(0, 10)]);
const review = [
  "# Spot-check of the reference labels (internal: it quotes the bot's answers)",
  "",
  "For each row: does the answer state **every fact** in the key point? Any wording or language counts.",
  "A part of the key point is not enough. Write Y or N in the last column, then send the 20 letters in order.",
  "",
  ...sample.flatMap((p, i) => [
    `## ${i + 1}. ${p.answer.key}, key point ${p.point}`,
    "",
    `- **Question:** ${p.answer.testCase.message}`,
    `- **Key point:** ${p.answer.testCase.keyPoints[p.point - 1]}`,
    `- **Answer:** ${p.answer.answer.replace(/\n+/g, " ")}`,
    "- **Your label (Y/N):** ",
    "",
  ]),
];
const spotCheck = resolve(JUDGE_DIR, "../../../chatbot/eval/review/judge-spot-check-v1.md");
mkdirSync(dirname(spotCheck), { recursive: true });
writeFileSync(spotCheck, review.join("\n"));
