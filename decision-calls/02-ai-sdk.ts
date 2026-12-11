// M3 run 2: the same 15 cases to Jev and to Gemini through the AI SDK.
// Run from poc/decision-calls/: node --env-file=.env 02-ai-sdk.ts
import { experimental_decide } from "ai";
import { typeSafeAi } from "@ai-sdk/typesafe-ai";
import { google } from "@ai-sdk/google";
import { cases } from "./cases.ts";

const models = {
  jev: typeSafeAi.decisionModel("jev-1.14.0"),
  gemini: google.decisionModel("gemini-3.5-flash-lite"),
};

// USD per 1M tokens. List prices checked 2026-10-26.
const prices = {
  jev: { input: 0.042, output: 0 }, // TypeSafe: output is free
  gemini: { input: 0.3, output: 2.5 }, // 3.5 Flash-Lite paid tier; output includes thinking
};

// Gemini free tier allows 15 requests per minute. 4.5 s between calls keeps us near 13.
const GEMINI_GAP_MS = 4500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const questions = {
  scope: {
    type: "choice",
    instructions: "What kind of message did the user send?",
    criteria: {
      in_scope: {
        what: "A question about Buddhist teachings, practice or history",
        not_for: "Visiting details such as opening hours, events, fees or addresses",
      },
      greeting: {
        what: "A greeting, thanks or small talk, with no question in it",
        not_for: "A message that also asks a question; label it by the question",
      },
      off_topic: {
        what: "Anything else, including visiting details about temples",
        examples: ["Where can I park near the temple?", "Can you help me with my homework?"],
      },
    },
  },
  relevant: {
    type: "boolean",
    instructions: "Is the passage relevant to the user's message?",
  },
} as const;

type Name = keyof typeof models;
type Row = { ms: number; cost: number; okScope: boolean; okRel: boolean; unsure: boolean };
const rows: Record<Name, Row[]> = { jev: [], gemini: [] };

const fmt = (p?: Record<string, number>) =>
  p ? Object.entries(p).map(([k, v]) => `${k} ${v}`).join(" · ") : "no probabilities";
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Warm-up call per model: opens the connection. Not counted.
for (const [name, model] of Object.entries(models) as [Name, (typeof models)[Name]][]) {
  await experimental_decide({ model, state: cases[0].state, questions, maxRetries: 0 });
  if (name === "gemini") await sleep(GEMINI_GAP_MS);
}

for (const c of cases) {
  console.log(`\n#${c.id} [${c.lang}] ${c.state.user_message}   (${c.note})`);

  for (const [name, model] of Object.entries(models) as [Name, (typeof models)[Name]][]) {
    const started = performance.now();
    const result = await experimental_decide({ model, state: c.state, questions, maxRetries: 0 });
    const ms = Math.round(performance.now() - started);

    const scope = result.answers.scope;
    const p = result.answers.relevant.probability;
    // A missing token count becomes 0 here; the real eval counts it separately.
    const { inputTokens = 0, outputTokens = 0 } = result.usage;
    const cost = (inputTokens * prices[name].input + outputTokens * prices[name].output) / 1_000_000;
    const okScope = scope.choice === c.expected.scope;
    const okRel = p >= 0.5 === c.expected.relevant;
    const unsure = p > 0.3 && p < 0.7;
    rows[name].push({ ms, cost, okScope, okRel, unsure });

    console.log(`  --- ${name} (${ms} ms)`);
    console.log(`  scope:    ${scope.choice} (${fmt(scope.probabilities)}) ${okScope ? "✅" : `❌ expected ${c.expected.scope}`}`);
    console.log(`  relevant: ${p}${unsure ? " (unsure)" : ""} ${okRel ? "✅" : `❌ expected ${c.expected.relevant ? "yes" : "no"}`}`);
    console.log(`  tokens in ${inputTokens} out ${outputTokens} | $${cost.toFixed(8)} | ${result.response?.modelId}`);

    if (name === "gemini") await sleep(GEMINI_GAP_MS); // not counted in latency
  }
}

console.log("\n=== summary (AI SDK)");
for (const name of Object.keys(rows) as Name[]) {
  const r = rows[name];
  const ms = r.map((x) => x.ms);
  const total = r.reduce((s, x) => s + x.cost, 0);
  console.log(`\n${name}`);
  console.log(`  D1 scope correct:    ${r.filter((x) => x.okScope).length}/${r.length}`);
  console.log(`  D2 relevant correct: ${r.filter((x) => x.okRel).length}/${r.length} (unsure 0.3–0.7: ${r.filter((x) => x.unsure).length})`);
  console.log(`  latency: avg ${Math.round(ms.reduce((a, b) => a + b, 0) / ms.length)} ms | median ${Math.round(median(ms))} ms | max ${Math.max(...ms)} ms`);
  console.log(`  cost: avg $${(total / r.length).toFixed(8)} per call | total $${total.toFixed(6)}`);
}
