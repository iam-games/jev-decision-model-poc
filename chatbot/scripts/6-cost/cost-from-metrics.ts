import { readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readRuns } from "../2-run/read-runs.ts";

// Cost of one run from Mastra's metrics (the Mastra server must be running): the bot per chat, per version, and the
// two answer judges per judged answer. The judges' cost is not in the run files (a scorer result keeps only its score
// and reason), so this is the only place where the LLM judge and the Jev judge can be compared on cost.
// How: every model call becomes token metrics in the observability store (DuckDB). Each record names the root of its
// trace: chatbot-llm, chatbot-jev, key-points-llm or key-points-jev. The run's time window (first call sent → last
// response, which includes both scorers) selects the run, so nothing else may run on the server during a run.
// Cost = tokens × our prices (the same as eval-decisions.ts). Mastra's own estimate is shown next to it as a check;
// for Jev it exists only for calls after the pricing gateway (src/mastra/gateways/typesafe-pricing.ts).
// Run from poc/chatbot: pnpm run cost-from-metrics -- --run eval-v3   → poc/results/eval-v3/cost.md

const PRICE: Record<string, { in: number; out: number }> = {
  // USD per 1M tokens. Gemini: https://ai.google.dev/gemini-api/docs/pricing. Jev: https://docs.typesafe.ai/models,
  // input only ("Output tokens are free"). Output includes thinking tokens: total = reasoning + text.
  "gemini-3-5-flash-lite": { in: 0.3, out: 2.5 },
  "gemini-3-8-flash": { in: 0.75, out: 3.75 },
  "jev-1-14-0": { in: 0.042, out: 0 },
};
const ROOTS = {
  "chatbot-llm": "Bot A (LLM only)",
  "chatbot-jev": "Bot B (LLM + Jev)",
  "key-points-llm": "LLM judge",
  "key-points-jev": "Jev judge",
} as const;
type Root = keyof typeof ROOTS;
const SERVER = "http://localhost:4111/api";
const MARGIN_MS = 5_000; // metrics are written when a span ends, a moment after the response

const option = (name: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
const run = option("run") ?? "eval-v3";
const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(here, `../../../results/${run}/runs`);
const records = readdirSync(dir)
  .filter((f) => f.endsWith(".jsonl"))
  .flatMap((f) => readRuns(resolve(dir, f)));
const counted = records.filter((r) => !r.warmup && r.ok);

// The window includes the warm-up: its calls are in the store too, and they are not counted per chat below.
const start = Math.min(...records.map((r) => Date.parse(r.startedAt)));
const end = Math.max(...records.map((r) => Date.parse(r.startedAt) + (r.httpMs ?? r.wallMs))) + MARGIN_MS;
const window = { start: new Date(start - MARGIN_MS).toISOString(), end: new Date(end).toISOString() };

type Group = { dimensions: Record<string, string | null>; value: number; estimatedCost?: number | null };
async function sumBy(metric: string): Promise<Group[]> {
  const response = await fetch(`${SERVER}/observability/metrics/breakdown`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: [metric],
      groupBy: ["rootEntityName", "model"],
      aggregation: "sum",
      limit: 100,
      filters: { timestamp: window },
    }),
  });
  if (!response.ok) throw new Error(`metrics query failed: HTTP ${response.status} ${await response.text()}`);
  return ((await response.json()) as { groups: Group[] }).groups;
}

const [inputs, outputs] = await Promise.all([sumBy("mastra_model_total_input_tokens"), sumBy("mastra_model_total_output_tokens")]);
const rows = new Map<Root, { in: number; out: number; cost: number; mastra: number; unpriced: boolean; models: Set<string> }>();
for (const [groups, side] of [[inputs, "in"], [outputs, "out"]] as const)
  for (const g of groups) {
    const root = g.dimensions.rootEntityName as Root;
    const model = (g.dimensions.model ?? "").replace(/\./g, "-"); // priced calls say "jev-1-14-0", unpriced "jev-1.14.0"
    if (!(root in ROOTS)) continue; // ask-mode tests, Studio chats, …
    const price = PRICE[model];
    if (!price) throw new Error(`no price for model "${model}" (${root}): add it to PRICE`);
    const row = rows.get(root) ?? { in: 0, out: 0, cost: 0, mastra: 0, unpriced: false, models: new Set<string>() };
    row[side] += g.value;
    row.cost += (g.value * price[side]) / 1e6;
    if (typeof g.estimatedCost === "number") row.mastra += g.estimatedCost;
    else if (price[side] > 0) row.unpriced = true; // e.g. Jev calls from before the pricing gateway
    row.models.add(model);
    rows.set(root, row);
  }

// Per unit: a bot's cost per chat (its runs in the file), a judge's cost per answer it scored.
const units: Record<Root, number> = {
  "chatbot-llm": counted.filter((r) => r.version === "A").length,
  "chatbot-jev": counted.filter((r) => r.version === "B").length,
  "key-points-llm": counted.filter((r) => r.scores?.some((s) => s.scorerId === "key-points-llm" && typeof s.score === "number")).length,
  "key-points-jev": counted.filter((r) => r.scores?.some((s) => s.scorerId === "key-points-jev" && typeof s.score === "number")).length,
};
const usd = (n: number) => `$${n.toFixed(5)}`;
const lines = [
  `# Cost from Mastra's metrics: ${run}`,
  "",
  `> Generated by \`pnpm run cost-from-metrics -- --run ${run}\` (in \`poc/chatbot\`), from the token metrics of the`,
  `> window ${window.start} → ${window.end}. Cost = tokens × our prices; "Mastra estimate" is Mastra's own figure.`,
  "> The warm-up's calls are in the totals, so a bot's cost per chat is a little high.",
  "",
  "| Who | Model | Input tokens | Output tokens | Cost | Per unit | Units | Mastra estimate |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ...(Object.keys(ROOTS) as Root[]).map((root) => {
    const r = rows.get(root);
    if (!r) return `| ${ROOTS[root]} | – | 0 | 0 | – | – | ${units[root]} | – |`;
    const per = units[root] ? usd(r.cost / units[root]) : "–";
    const unit = root.startsWith("chatbot") ? "chats" : "answers";
    const mastra = r.unpriced ? `${usd(r.mastra)} (some calls unpriced)` : usd(r.mastra);
    return `| ${ROOTS[root]} | ${[...r.models].join(", ")} | ${r.in} | ${r.out} | ${usd(r.cost)} | ${per} | ${units[root]} ${unit} | ${mastra} |`;
  }),
];
const page = resolve(here, `../../../results/${run}/cost.md`);
writeFileSync(page, lines.join("\n") + "\n");
console.log(lines.slice(6).join("\n"));
console.log(`\nwrote ${page}`);
