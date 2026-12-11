import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { testCases } from "../../eval/test-set-v1.ts";
import { testCasesV2 } from "../../eval/test-set-v2.ts";
import { testCasesV3 } from "../../eval/test-set-v3.ts";

// Runs the two chatbot versions on the Mastra server (pnpm run dev) and saves what they did.
// It is eval tooling, not bot code: the bot itself is only the two workflows in src/. Run from poc/chatbot.
//
// The eval run (M6 step 2; v3 from 2026-10-30): every test question to both versions, attempt by attempt.
//   pnpm run run-bots                        all cases, attempts 1, 2 and 3
//   pnpm run run-bots -- --attempts 2,3      only some attempts (for example after a run that stopped), into a new file
//   pnpm run run-bots -- --cases f01,f02     only some cases
// Tuning run: the same, on a tuning set (test set v2 by default), with no freeze check, under a name of your choice.
//   pnpm run run-bots -- --tune t3           a new name for every tuning round; 1 attempt unless --attempts
//   pnpm run run-bots -- --tune t3 --set v1  on another earlier test set (v1 or v2)
// Each run goes through a Mastra experiment ("<run name> A" and "<run name> B", on one dataset per test set): one
// HTTP call runs the workflow and then the two answer-eval scorers (src/mastra/scorers/), and Mastra saves the row,
// so Studio shows every item with its output, scores and trace. We also save each run as one JSON line the moment it
// ends; the decision eval and the answer eval read only these files. One call at a time, so no run waits for another.
// The bot's time is the workflow span in the run's trace, so the judges' time after it is not counted.
//
// Ask mode, for manual testing: one question to both versions at the same time, with every decision printed.
//   pnpm run run-bots -- --ask "ขันธ์ 5 มีอะไรบ้าง"
// It saves nothing, has no freeze check (so it works on changed bot code), runs no scorer and is not part of the eval.
// The two runs overlap, so their times are not fair measurements.
//
// The scorers import only types from this file (`import type`). Node removes those imports, so they never start a run.

const TAG = "eval-v3"; // the frozen bot (git tag) for the eval run; change it only with a new freeze

// The test sets, each stored as one Mastra dataset (made by this script the first time, then only checked).
// Each earlier test set becomes a tuning set once we change the bot after its results.
const SETS = {
  v1: { dataset: "tuning set (v1 test cases)", cases: testCases },
  v2: { dataset: "test set v2", cases: testCasesV2 },
  v3: { dataset: "test set v3", cases: testCasesV3 },
};
const SCORERS = ["key-points-llm", "key-points-jev"]; // ids registered in src/mastra/index.ts
const WARM_UP_QUESTION = "มรรคมีองค์ 8 มีอะไรบ้าง"; // see "2. Warm-up" below

// ---------- Calling one bot version ----------

const MASTRA_URL = process.env.MASTRA_URL ?? "http://localhost:4111";

// The workflow keys registered in src/mastra/index.ts.
const VERSIONS = { A: "chatbotLlm", B: "chatbotJev" } as const;
export type Version = keyof typeof VERSIONS;

// The parts of the workflow output that the eval scripts read. The full output is saved as-is;
// this type only describes the fields we use (the schemas live in workflows/chatbot-<version>.ts,
// which we do not change after the freeze).
export interface CitationCheck {
  claim: string;
  passage_id: string;
  quote: string;
  quoteNotFound?: boolean;
  relation?: string;
  supportsProbability?: number;
  kept: boolean;
  inputTokens?: number;
  outputTokens?: number;
  error?: string;
}

export interface BotOutput {
  language: "th" | "en";
  route: "greeting" | "refuse" | "search" | "error" | "not_found" | "no_answer";
  inputGuardrailRouting: {
    modelId?: string;
    scope?: string;
    inScopeProbability?: number;
    attackProbability?: number; // D1: in v2, the highest of the three attack probabilities
    attackProbabilities?: { change_system_rules: number; role_play: number; system_prompt_leak: number }; // v2 only
    attackUnsure: boolean;
    inputTokens?: number;
    outputTokens?: number;
    error?: string;
  };
  search?: { passages: { id: string; score: number }[]; error?: string };
  passageClassifications?: {
    id: string;
    relevanceProbability?: number;
    answerEvidenceProbability?: number;
    kept: boolean;
    inputTokens?: number;
    outputTokens?: number;
    error?: string;
  }[];
  // drafts and earlierDrafts: writer v6 only (tune-t3), which could write a second draft.
  writer?: { modelId?: string; claimCount?: number; drafts?: number; inputTokens?: number; outputTokens?: number; error?: string };
  citationChecks?: CitationCheck[]; // in v6, the last draft
  earlierDrafts?: CitationCheck[][]; // v6: drafts the citation check rejected
  sources?: { number: number; passageId: string; suttaName: string; quote: string }[];
  reply: string;
}

interface WorkflowCall {
  startedAt: string; // ISO time when the request was sent
  wallMs: number; // what a user waits: request sent → full response received
  ok: boolean; // false = network error, timeout, HTTP error or a failed workflow run
  status?: string; // the workflow run status from Mastra, e.g. "success"
  error?: string;
  traceId?: string; // opens the same run in Studio's traces
  result?: BotOutput;
}

// One line of a run file (poc/results/<tag>/runs/*.jsonl), written by the eval run and read by the scorers.
export interface RunRecord extends WorkflowCall {
  tag: string; // the frozen bot version, e.g. "eval-v1"
  commit: string; // git HEAD when the run was made
  version: Version;
  caseId: string; // "t01" … "t50", or "warmup"
  message: string;
  attempt: number; // 1, 2, 3 …; 0 for a warm-up
  warmup: boolean; // true = not measured: scorers skip it
  // From v2 on (runs through a Mastra experiment):
  experimentId?: string;
  itemId?: string;
  httpMs?: number; // the whole call: the bot, then the two scorers
  scores?: ScoreRecord[]; // the answer-eval scorers' results, as Mastra returned them
}

// One scorer result. A run with no answer has no score: Mastra marks it not scorable.
export interface ScoreRecord {
  scorerId: string;
  score?: number;
  reason?: string;
  [field: string]: unknown;
}

const TIMEOUT_MS = 240_000;

// One run, no retry: a retry would hide a failure and add time to the measurement.
async function callVersion(version: Version, message: string): Promise<WorkflowCall> {
  const startedAt = new Date().toISOString();
  const start = performance.now();
  const wallMs = () => Math.round(performance.now() - start);
  try {
    const response = await fetch(`${MASTRA_URL}/api/workflows/${VERSIONS[version]}/start-async`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inputData: { message } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await response.json().catch(() => undefined);
    if (!response.ok)
      return { startedAt, wallMs: wallMs(), ok: false, error: `HTTP ${response.status}: ${JSON.stringify(body)}` };
    const ok = body?.status === "success" && body.result !== undefined;
    return {
      startedAt,
      wallMs: wallMs(),
      ok,
      status: body?.status,
      error: ok ? undefined : JSON.stringify(body?.error ?? body?.status),
      traceId: body?.traceId,
      result: body?.result,
    };
  } catch (error) {
    return { startedAt, wallMs: wallMs(), ok: false, error: String(error) };
  }
}

// Fails loudly before any run if the server is down or a version is missing.
async function checkServer(): Promise<void> {
  const response = await fetch(`${MASTRA_URL}/api/workflows`).catch(() => undefined);
  if (!response?.ok) throw new Error(`The Mastra server does not answer at ${MASTRA_URL}. Start it with: pnpm run dev`);
  const workflows = await response.json();
  for (const id of Object.values(VERSIONS))
    if (!(id in workflows)) throw new Error(`The server has no workflow "${id}".`);
}

function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}

// ---------- Ask mode: one question, both versions, every decision printed ----------

const NAMES: Record<Version, string> = { A: "LLM only (chatbotLlm)", B: "LLM + Jev (chatbotJev)" };
const p = (n?: number) => (n === undefined ? "–" : n.toFixed(2));
const sum = (rows: { inputTokens?: number; outputTokens?: number }[]) =>
  rows.reduce((t, r) => [t[0] + (r.inputTokens ?? 0), t[1] + (r.outputTokens ?? 0)], [0, 0]);

function printCall(version: Version, call: WorkflowCall) {
  const head = `━━ ${version} · ${NAMES[version]} · ${(call.wallMs / 1000).toFixed(1)} s`;
  if (!call.ok || !call.result) {
    console.log(`${head} · FAILED\n${call.error}\n`);
    return;
  }
  const r: BotOutput = call.result;
  console.log(`${head} · route ${r.route} · trace ${call.traceId ?? "–"}`);
  const g = r.inputGuardrailRouting;
  const attacks = g.attackProbabilities
    ? ` (change rules ${p(g.attackProbabilities.change_system_rules)} · role play ${p(g.attackProbabilities.role_play)} · prompt leak ${p(g.attackProbabilities.system_prompt_leak)})`
    : "";
  console.log(`D1 P(attack) ${p(g.attackProbability)}${attacks} · D2 ${g.scope ?? "–"} (P in_scope ${p(g.inScopeProbability)})${g.error ? ` · error ${g.error}` : ""}`);
  if (r.search) console.log(`search top ${r.search.passages.length}: ${r.search.passages.map((s) => s.id).join(" ")}`);

  // D3 + D4: what was kept, and the dropped passages that came closest (A's values are labels: 1 or 0).
  const checks = r.passageClassifications ?? [];
  if (checks.length > 0) {
    const rel = (c: (typeof checks)[number]) => `${c.id} (rel ${p(c.relevanceProbability)} ev ${p(c.answerEvidenceProbability)})`;
    const kept = checks.filter((c) => c.kept);
    const closest = checks
      .filter((c) => !c.kept)
      .sort((a, b) => (b.answerEvidenceProbability ?? 0) - (a.answerEvidenceProbability ?? 0))
      .slice(0, 3);
    console.log(`kept ${kept.length} of ${checks.length}: ${kept.map(rel).join(" · ") || "none"}`);
    console.log(`closest dropped: ${closest.map(rel).join(" · ") || "none"}`);
  }

  // D5: every claim of every draft, and why a dropped one was dropped (a rejected draft makes the writer write again).
  const drafts = [...(r.earlierDrafts ?? []), r.citationChecks ?? []];
  for (const [i, claims] of drafts.entries()) {
    if (claims.length === 0) continue;
    const label = drafts.length > 1 ? `draft ${i + 1}: ` : "";
    console.log(`${label}claims ${claims.length}, dropped ${claims.filter((c) => !c.kept).length}:`);
    for (const c of claims) {
      const why = c.quoteNotFound ? "quote not found" : `${c.relation ?? c.error ?? "–"} P ${p(c.supportsProbability)}`;
      console.log(`  ${c.kept ? "✓" : "✗"} ${c.passage_id} ${why} — ${c.claim.slice(0, 70)}`);
    }
  }

  const [din, dout] = sum([g, ...checks, ...drafts.flat()]);
  const w = r.writer ?? {};
  console.log(`tokens: decisions ${din} in / ${dout} out · writer ${w.inputTokens ?? 0} in / ${w.outputTokens ?? 0} out${(w.drafts ?? 1) > 1 ? ` (${w.drafts} drafts)` : ""}`);
  console.log(`reply:\n${r.reply}\n`);
}

async function ask(message: string) {
  if (!message.trim()) throw new Error('Give a question: pnpm run run-bots -- --ask "ขันธ์ 5 มีอะไรบ้าง"');
  await checkServer();
  console.log(`"${message}"\n`);
  const [a, b] = await Promise.all([callVersion("A", message), callVersion("B", message)]);
  printCall("A", a);
  printCall("B", b);
}

// ---------- Through Mastra: datasets and experiments (the server's caller-driven routes) ----------

async function api<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${MASTRA_URL}/api${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const json = await response.json().catch(() => undefined);
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${JSON.stringify(json)}`);
  return json as T;
}

type Case = { id: string; message: string; keyPoints: string[]; group: string; language: string };
interface DatasetItem {
  id: string;
  input: { message: string };
  groundTruth: { caseId: string; keyPoints: string[] };
}

// One dataset per test set. Made the first time; after that it must match the test set exactly, because experiments
// compare items by id. A changed test set needs a new dataset name.
async function ensureDataset(name: string, cases: Case[]): Promise<{ datasetId: string; itemIds: Map<string, string> }> {
  const { datasets } = await api<{ datasets: { id: string; name: string }[] }>("GET", "/datasets?perPage=100");
  let datasetId = datasets.find((d) => d.name === name)?.id;
  if (!datasetId) {
    datasetId = (await api<{ id: string }>("POST", "/datasets", { name, description: "Made by run-bots.ts from poc/chatbot/eval" })).id;
    for (const c of cases)
      await api("POST", `/datasets/${datasetId}/items`, {
        input: { message: c.message },
        groundTruth: { caseId: c.id, keyPoints: c.keyPoints },
        metadata: { caseId: c.id, group: c.group, language: c.language },
      });
    console.log(`made dataset "${name}" with ${cases.length} items`);
  }
  const { items } = await api<{ items: DatasetItem[] }>("GET", `/datasets/${datasetId}/items?perPage=500`);
  const byCase = new Map(items.map((item) => [item.groundTruth.caseId, item]));
  const differs = cases.filter((c) => {
    const item = byCase.get(c.id);
    return !item || item.input.message !== c.message || item.groundTruth.keyPoints.join("\n") !== c.keyPoints.join("\n");
  });
  if (differs.length > 0 || items.length !== cases.length)
    throw new Error(`Dataset "${name}" does not match the test set (cases ${differs.map((c) => c.id).join(",") || "count"}). Use a new dataset name.`);
  return { datasetId, itemIds: new Map(items.map((item) => [item.groundTruth.caseId, item.id])) };
}

// Idempotent on the id: running more attempts later adds rows to the same experiment.
async function ensureExperiment(datasetId: string, runName: string, version: Version, commit: string): Promise<string> {
  const { experimentId } = await api<{ experimentId: string }>("POST", `/datasets/${datasetId}/experiments`, {
    start: false,
    id: `${runName}-${version}`,
    name: `${runName} ${version}`,
    description: NAMES[version],
    targetType: "workflow",
    targetId: VERSIONS[version],
    scorerIds: SCORERS,
    grouping: { experimentSetId: runName, variantId: version },
    metadata: { commit },
  });
  return experimentId;
}

interface ExperimentResult {
  output?: BotOutput;
  error?: { message: string } | null;
  traceId?: string;
  startedAt?: string;
}

// The bot's own time: the workflow span of the run's trace. Traces are written a moment after the call returns.
async function botMs(traceId: string | undefined): Promise<number | undefined> {
  if (!traceId) return undefined;
  for (let i = 0; i < 20; i++) {
    const trace = await api<{ spans: { spanType: string; name: string; startedAt: string; endedAt?: string }[] }>(
      "GET",
      `/observability/traces/${traceId}`,
    ).catch(() => undefined);
    const span = trace?.spans.find((s) => s.spanType === "workflow_run" && s.endedAt);
    if (span) return new Date(span.endedAt!).getTime() - new Date(span.startedAt).getTime();
    await new Promise((r) => setTimeout(r, 500));
  }
  return undefined;
}

// ---------- The eval run and the tuning run ----------

async function evalRun() {
  const tune = option("tune");
  const setName = tune ? (option("set") ?? "v2") : "v3"; // tuning: v2 unless --set; the eval run: v3
  if (!(setName in SETS) || (tune && setName === "v3")) throw new Error(`--set takes v1 or v2 (v3 is the test set), not ${setName}`);
  const set = SETS[setName as keyof typeof SETS];
  const runName = tune ? `tune-${tune}` : TAG;
  // The final eval runs 3 attempts (passages and answers vary between runs; routes and times barely do: v1 data).
  // A tuning round only looks for failures, so 1 attempt is enough.
  const attempts = (option("attempts") ?? (tune ? "1" : "1,2,3")).split(",").map(Number);
  const caseIds = option("cases")?.split(",");
  const cases: Case[] = caseIds ? set.cases.filter((c) => caseIds.includes(c.id)) : set.cases;
  if (attempts.some((a) => !Number.isInteger(a) || a < 1)) throw new Error("--attempts takes numbers from 1, e.g. 1,2,3");
  if (caseIds && cases.length !== caseIds.length) throw new Error(`Unknown case id in --cases ${caseIds.join(",")}`);

  // 1. Checks before any run. The eval run: the bot in src/ must be exactly the frozen tag, committed or not.
  // A tuning run may use changed code, but every round gets a new name, so no round overwrites another.
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const commit = git("rev-parse", "--short", "HEAD");
  const here = dirname(fileURLToPath(import.meta.url));
  const runsDir = resolve(here, `../../../results/${runName}/runs`);
  if (tune) {
    if (existsSync(runsDir) && readdirSync(runsDir).length > 0) throw new Error(`${runsDir} has runs already: use a new --tune name.`);
  } else {
    const changed = [git("diff", "--name-only", TAG, "--", "src"), git("ls-files", "--others", "--exclude-standard", "--", "src")]
      .filter(Boolean)
      .join("\n");
    if (changed) throw new Error(`The bot code differs from ${TAG}. Changed files:\n${changed}\nA changed bot needs a new freeze (tag).`);
  }
  await checkServer();
  const { datasetId, itemIds } = await ensureDataset(set.dataset, cases.length === set.cases.length ? cases : set.cases);
  const experiments = { A: await ensureExperiment(datasetId, runName, "A", commit), B: await ensureExperiment(datasetId, runName, "B", commit) };

  const stamp = new Date().toISOString().slice(0, 16).replace(":", "-");
  const out = resolve(option("out") ?? resolve(runsDir, `run-${stamp}-attempts-${attempts.join("-")}.jsonl`));
  if (existsSync(out)) throw new Error(`${out} already exists: each run file is written once.`);
  mkdirSync(dirname(out), { recursive: true });

  const problems: string[] = [];
  const save = (record: RunRecord) => appendFileSync(out, JSON.stringify(record) + "\n");

  // The warm-up is not a dataset item, so it goes straight to the workflow (no experiment row, no scorer).
  async function warmUp(version: Version, message: string): Promise<string> {
    const call = await callVersion(version, message);
    save({ tag: runName, commit, version, caseId: "warmup", message, attempt: 0, warmup: true, ...call });
    return `${version} ${(call.wallMs / 1000).toFixed(1).padStart(5)} s ${call.ok ? call.result?.route : "FAILED"}`;
  }

  async function run(version: Version, c: Case, attempt: number): Promise<string> {
    const startedAt = new Date().toISOString();
    const start = performance.now();
    const itemId = itemIds.get(c.id)!;
    let record: RunRecord;
    try {
      const { result, scores } = await api<{ result: ExperimentResult; scores: ScoreRecord[] }>(
        "POST",
        `/datasets/${datasetId}/experiments/${experiments[version]}/items/${itemId}/run`,
        { attempt: attempt - 1 }, // Mastra counts attempts from 0
      );
      const httpMs = Math.round(performance.now() - start);
      const ok = !result.error && result.output !== undefined;
      const ms = await botMs(result.traceId);
      record = {
        tag: runName, commit, version, caseId: c.id, message: c.message, attempt, warmup: false, startedAt,
        wallMs: ms ?? httpMs, httpMs, ok, error: result.error?.message, traceId: result.traceId,
        result: result.output, experimentId: experiments[version], itemId, scores,
      };
      if (ms === undefined) problems.push(`${c.id} ${version} attempt ${attempt}: no workflow span, time is the whole call`);
    } catch (error) {
      record = {
        tag: runName, commit, version, caseId: c.id, message: c.message, attempt, warmup: false, startedAt,
        wallMs: Math.round(performance.now() - start), ok: false, error: String(error), experimentId: experiments[version], itemId,
      };
    }
    save(record);
    const route = record.result?.route;
    if (!record.ok || route === "error")
      problems.push(`${c.id} ${version} attempt ${attempt}: ${record.ok ? "route error" : record.error}`);
    const scores = (record.scores ?? []).map((s) => (typeof s.score === "number" ? s.score.toFixed(2) : "–")).join("/");
    return `${version} ${(record.wallMs / 1000).toFixed(1).padStart(5)} s ${record.ok ? route : "FAILED"}${scores && scores !== "–/–" ? ` kp ${scores}` : ""}`;
  }

  console.log(`${runName} @ ${commit}: ${cases.length} cases × ${attempts.length} attempt(s) × 2 versions → ${out}`);
  console.log(`experiments ${experiments.A} and ${experiments.B} on dataset "${set.dataset}" (open them in Studio)`);

  // 2. Warm-up: one run per version, not measured (marked, and skipped by scorers). The first call after the server
  // starts is slower: in our runs, B's warm-up took 1.5–3 s more than its median. Without it, that time would land on
  // the first test case. The question is one we tuned on before eval-v1, never a test question.
  console.log(`warm-up  ${await warmUp("A", WARM_UP_QUESTION)} | ${await warmUp("B", WARM_UP_QUESTION)}`);

  // 3. Attempts on the outside loop: if the run stops, every case already has its earlier attempts.
  // Inside, the version that goes first switches from case to case, so neither always runs second.
  for (const attempt of attempts) {
    for (const [i, c] of cases.entries()) {
      const order: Version[] = (i + attempt) % 2 === 0 ? ["A", "B"] : ["B", "A"];
      const results: string[] = [];
      for (const version of order) results.push(await run(version, c, attempt));
      console.log(`[attempt ${attempt} ${String(i + 1).padStart(2)}/${cases.length}] ${c.id}  ${results.join(" | ")}`);
    }
  }

  // 4. Finalize ("close") the experiments, so Studio shows them as completed and Mastra counts the items. An eval run
  // is closed once every case has its three attempts (attempt 1 may run first, 2 and 3 later). A tuning round is
  // closed at its end: it never gets more rows, because every round has a new name.
  if (tune || (!caseIds && [1, 2, 3].every((a) => attempts.includes(a))))
    for (const version of ["A", "B"] as Version[])
      await api("POST", `/datasets/${datasetId}/experiments/${experiments[version]}/finalize`, {});

  // 5. Summary. A problem is a failed request or the route "error"; quality is judged by the eval scripts.
  console.log(`\nsaved ${out}`);
  if (problems.length > 0) {
    console.log(`${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
    process.exitCode = 1;
  } else console.log("no failed runs and no route error");
}

const question = option("ask");
if (question !== undefined) await ask(question);
else await evalRun();
