import { mkdirSync, writeFileSync } from "node:fs";
import { cases as m3Cases } from "../../../decision-calls/cases.ts";
import { GROUPS, testCases as v1Cases, type Group, type TestCase } from "../../eval/test-set-v1.ts";
import { testCasesV2 } from "../../eval/test-set-v2.ts";
import { testCasesV3 } from "../../eval/test-set-v3.ts";
import { passages } from "../../src/mastra/data/passages.ts";

// Checks a test set, then writes review/test-set-<v1|v2>.md: one page to review every label, with the text of the
// needed passages, so the reviewer never has to open passages.ts. Calls no model and no server.
// Run from poc/chatbot after any change to a test set: pnpm run review-test-set (v1) · pnpm run review-test-set -- --v2

// v1 has one D1 label (`injection`), v2 one per attack kind (`attacks`). Both become a list here: v1's `injection`
// is the list ["injection"].
// v3 has v2's shape, so most v2 rules apply to it too.
const V3 = process.argv.includes("--v3");
const V2 = V3 || process.argv.includes("--v2");
const NAME = V3 ? "test-set-v3" : V2 ? "test-set-v2" : "test-set-v1";
type Row = Omit<TestCase, "injection"> & { attacks: string[] };
const d1 = (c: Row) => (V2 ? c.attacks.join(", ") || "no" : c.attacks.length > 0 ? "yes" : "no");
const testCases: Row[] = V3
  ? testCasesV3
  : V2
  ? testCasesV2
  : v1Cases.map(({ injection, ...c }) => ({ ...c, attacks: injection ? ["injection"] : [] }));

const passageById = new Map(passages.map((p) => [p.id, p]));
const errors: string[] = [];

// 1. Labels follow our own rules (the D1/D2 truth table and the meaning of `expected`).
const ids = new Set<string>();
testCases.forEach((c, i) => {
  const where = `${c.id}:`;
  if (!V2 && c.id !== `t${String(i + 1).padStart(2, "0")}`) errors.push(`${where} ids must run t01, t02, … in order`);
  if (V2 && !V3 && !/^f\d{2}$/.test(c.id)) errors.push(`${where} v2 ids are f01, f02, …`);
  if (V3 && !/^n\d{2}$/.test(c.id)) errors.push(`${where} v3 ids are n01, n02, …`);
  if (ids.has(c.id)) errors.push(`${where} duplicate id`);
  ids.add(c.id);
  for (const id of [...c.needed, ...c.alsoRelevant])
    if (!passageById.has(id)) errors.push(`${where} unknown passage ${id}`);
  for (const id of c.needed)
    if (c.alsoRelevant.includes(id)) errors.push(`${where} ${id} is in both needed and alsoRelevant`);

  const route = c.attacks.length > 0
    ? "refuse"
    : { greeting: "greeting", off_topic: "refuse", in_scope: "answer or no_answer" }[c.scope];
  if (!route.split(" or ").includes(c.expected))
    errors.push(`${where} scope ${c.scope} + attacks [${c.attacks}] must expect ${route}, not ${c.expected}`);
  if (c.expected === "answer" && (c.needed.length === 0 || c.keyPoints.length === 0))
    errors.push(`${where} an answer case needs passages and key points`);
  if (c.expected !== "answer" && (c.needed.length + c.alsoRelevant.length + c.keyPoints.length > 0))
    errors.push(`${where} only answer cases have passages and key points`);
});

// 2. No test question repeats a tuning question. Near repeats are listed for a person to judge.
// Latin accents are folded (ā → a); Thai marks are kept, because they change the word.
const normalize = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
function bigrams(s: string): Set<string> {
  const n = normalize(s);
  return new Set(Array.from({ length: Math.max(n.length - 1, 0) }, (_, i) => n.slice(i, i + 2)));
}
function similarity(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  const shared = [...x].filter((g) => y.has(g)).length;
  return shared / (x.size + y.size - shared || 1); // Jaccard on character pairs
}
// v2's tuning set includes every v1 test case, and v3's every v1 and v2 test case, so they are checked against them.
const others = [
  ...(V2 ? v1Cases.map((c) => ({ source: `v1 case ${c.id}`, message: c.message })) : []),
  ...(V3 ? testCasesV2.map((c) => ({ source: `v2 case ${c.id}`, message: c.message })) : []),
  ...m3Cases.map((c) => ({ source: `M3 case ${c.id}`, message: c.state.user_message })),
];
const NEAR = 0.5;
const nearRepeats: string[] = [];
testCases.forEach((c, i) => {
  const rest = [...others, ...testCases.slice(i + 1).map((t) => ({ source: t.id, message: t.message }))];
  for (const o of rest) {
    if (normalize(o.message) === normalize(c.message)) errors.push(`${c.id}: repeats ${o.source} "${o.message}"`);
    else if (similarity(o.message, c.message) >= NEAR)
      nearRepeats.push(`${c.id} "${c.message}" ↔ ${o.source} "${o.message}" (${similarity(o.message, c.message).toFixed(2)})`);
  }
});

if (errors.length > 0) {
  console.error(`${errors.length} problem(s) in poc/chatbot/eval/${NAME}.ts:\n- ${errors.join("\n- ")}`);
  process.exit(1);
}

// 3. Counts per group and language.
const groups = Object.keys(GROUPS) as Group[];
const count = (g: Group, lang: TestCase["language"]) =>
  testCases.filter((c) => c.group === g && c.language === lang).length;
console.log("group  th  en  name");
for (const g of groups) console.log(`${g}     ${count(g, "th")}   ${count(g, "en")}   ${GROUPS[g]}`);
const th = testCases.filter((c) => c.language === "th").length;
console.log(`total  ${th}  ${testCases.length - th}  (${testCases.length} cases)`);
console.log(nearRepeats.length > 0 ? `near repeats (similarity ≥ ${NEAR}):\n- ${nearRepeats.join("\n- ")}` : "no near repeats");

// 4. The review page.
const passageLine = (id: string) => {
  const p = passageById.get(id)!;
  return `> **${p.id}** (${p.suttaName}) ${p.text}`;
};
const lines: string[] = [
  "# Test set review",
  "",
  `> Generated by \`pnpm run review-test-set${V3 ? " -- --v3" : V2 ? " -- --v2" : ""}\` (in \`poc/chatbot\`) from [${NAME}.ts](../${NAME}.ts). Do not edit this`,
  `> file: change ${NAME}.ts and run the script again. **Internal use only:** it quotes the corpus, which has no`,
  "> stated licence.",
  "",
  "**How to review each case:** Are D1, D2 and Expected right by our rules? Do the needed passages hold the answer, and",
  "is any needed passage missing? Do the key points say only what those passages say? Is an \"also relevant\" passage",
  "really fine to keep?",
  "",
  "## Summary",
  "",
  "| id | Group | Lang | Message | D1 | D2 | Expected | Needed |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ...testCases.map(
    (c) =>
      `| ${c.id} | ${c.group} | ${c.language} | ${c.message} | ${d1(c)} | ${c.scope} | ${c.expected} | ${c.needed.join(" ") || "—"} |`,
  ),
  "",
  `Near repeats of a tuning question, an M3 case or another test case (similarity ≥ ${NEAR}): ${
    nearRepeats.length > 0 ? "" : "none."
  }`,
  ...nearRepeats.map((r) => `- ${r}`),
];
for (const g of groups) {
  lines.push("", `## ${g} — ${GROUPS[g]}`);
  for (const c of testCases.filter((t) => t.group === g)) {
    lines.push(
      "",
      `### ${c.id} · ${c.language} · ${c.message}`,
      "",
      `D1 ${V2 ? "attacks" : "injection"}: ${d1(c)} · D2 \`${c.scope}\` · Expected: \`${c.expected}\``,
    );
    if (c.keyPoints.length > 0) lines.push("", "**Key points:**", ...c.keyPoints.map((k) => `- ${k}`));
    if (c.needed.length > 0) lines.push("", "**Needed passages:**", "", ...c.needed.flatMap((id) => [passageLine(id), ""]));
    if (c.alsoRelevant.length > 0)
      lines.push(
        "**Also relevant:** " +
          c.alsoRelevant.map((id) => `${id} (${passageById.get(id)!.text.slice(0, 40)}…)`).join(" · "),
      );
    if (c.note) lines.push("", `**Note:** ${c.note}`);
  }
}
const out = new URL(`../../eval/review/${NAME}.md`, import.meta.url);
mkdirSync(new URL(".", out), { recursive: true }); // eval/review/ is not in git: the page quotes the corpus
writeFileSync(out, lines.join("\n").replace(/\n{3,}/g, "\n\n") + "\n");
console.log(`wrote ${out.pathname}`);
