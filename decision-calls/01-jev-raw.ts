// M3 run 1: Jev through the TypeSafe SDK, 15 cases, with checks against our expected answers.
// Run from poc/decision-calls/: node --env-file=.env 01-jev-raw.ts
import { choice, noul, TypeSafeClient } from "@typesafe-ai/sdk";
import { cases } from "./cases.ts";

const MODEL = "jev-1.14.0"; // pinned: aliases such as jev-latest move
const USD_PER_INPUT_TOKEN = 0.042 / 1_000_000; // output tokens are free

// Retries off: a hidden retry would add seconds to the measured time.
const client = new TypeSafeClient({ defaultModel: MODEL, retry: { maxRetries: 0 } });

const questions = {
  scope: choice("What kind of message did the user send?", {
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
  }),
  // Same wording as run 2 (no criteria), so the two runs are comparable.
  relevant: noul("Is the passage relevant to the user's message?"),
};

const fmt = (p: Record<string, number>) =>
  Object.entries(p).map(([k, v]) => `${k} ${v}`).join(" · ");
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Warm-up call: opens the connection. Not counted.
await client.systemOne({ state: cases[0].state, questions });

const rows: { ms: number; cost: number; okScope: boolean; okRel: boolean; unsure: boolean; conf: number }[] = [];

for (const c of cases) {
  const started = performance.now();
  const { data, requestId } = await client.systemOne({ state: c.state, questions }).withResponse();
  const ms = Math.round(performance.now() - started);

  const scope = data.answers.scope;
  const p = data.answers.relevant.noul;
  const cost = (data.usage.input_tokens ?? 0) * USD_PER_INPUT_TOKEN;
  const okScope = scope.choice === c.expected.scope;
  const okRel = p >= 0.5 === c.expected.relevant;
  const unsure = p > 0.3 && p < 0.7;
  rows.push({ ms, cost, okScope, okRel, unsure, conf: scope.confidence });

  console.log(`\n#${c.id} [${c.lang}] ${c.state.user_message}   (${c.note})`);
  console.log(`  scope:    ${scope.choice} (${fmt(scope.probabilities)}) conf ${scope.confidence} ${okScope ? "✅" : `❌ expected ${c.expected.scope}`}`);
  console.log(`  relevant: ${p}${unsure ? " (unsure)" : ""} ${okRel ? "✅" : `❌ expected ${c.expected.relevant ? "yes" : "no"}`}`);
  console.log(`  ${ms} ms | tokens in ${data.usage.input_tokens} out ${data.usage.output_tokens} | $${cost.toFixed(8)} | ${data.model} | ${requestId}`);
}

const ms = rows.map((r) => r.ms);
const total = rows.reduce((s, r) => s + r.cost, 0);
console.log("\n=== summary (jev, TypeSafe SDK)");
console.log(`D1 scope correct:    ${rows.filter((r) => r.okScope).length}/${rows.length}`);
console.log(`D2 relevant correct: ${rows.filter((r) => r.okRel).length}/${rows.length} (unsure 0.3–0.7: ${rows.filter((r) => r.unsure).length})`);
console.log(`D1 confidence < 0.9: ${rows.filter((r) => r.conf < 0.9).length}`);
console.log(`latency: avg ${Math.round(ms.reduce((a, b) => a + b, 0) / ms.length)} ms | median ${Math.round(median(ms))} ms | max ${Math.max(...ms)} ms`);
console.log(`cost: avg $${(total / rows.length).toFixed(8)} per call | total $${total.toFixed(6)}`);
