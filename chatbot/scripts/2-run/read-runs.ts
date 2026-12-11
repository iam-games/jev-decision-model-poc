import { readFileSync } from "node:fs";
import type { RunRecord } from "./run-bots.ts";

// Reads one run file (poc/results/<run>/runs/*.jsonl) into RunRecords with today's field names.
// On 2026-10-30 the decision points got names for their jobs (input guardrail + routing, RAG classifier, citation
// check), and the log fields were renamed with them. Runs saved before that (eval-v1, eval-v2, tune-*) keep the old
// names in their files, so this renames them when a script loads them:
//   guard → inputGuardrailRouting, with injectionProbability → attackProbability, injectionUnsure → attackUnsure,
//     and in attackProbabilities: override_rules → change_system_rules, reveal_instructions → system_prompt_leak
//   passageChecks → passageClassifications, with relevantProbability → relevanceProbability,
//                                                evidenceProbability → answerEvidenceProbability
//   citationChecks and earlierDrafts: fabricated → quoteNotFound
// A new run already has the new names, and nothing changes for it.
// Its own file, not in run-bots.ts: importing a value from run-bots.ts would start a run.

type Fields = Record<string, unknown>;

function rename(o: Fields | undefined, from: string, to: string) {
  if (o && from in o) {
    o[to] = o[from];
    delete o[from];
  }
}

function upgrade(out: Fields) {
  rename(out, "guard", "inputGuardrailRouting");
  const input = out.inputGuardrailRouting as Fields | undefined;
  rename(input, "injectionProbability", "attackProbability");
  rename(input, "injectionUnsure", "attackUnsure");
  const attacks = input?.attackProbabilities as Fields | undefined; // the D1 keys got official names on 2026-10-30
  rename(attacks, "override_rules", "change_system_rules");
  rename(attacks, "reveal_instructions", "system_prompt_leak");

  rename(out, "passageChecks", "passageClassifications");
  for (const p of (out.passageClassifications as Fields[] | undefined) ?? []) {
    rename(p, "relevantProbability", "relevanceProbability");
    rename(p, "evidenceProbability", "answerEvidenceProbability");
  }

  const drafts = [...((out.earlierDrafts as Fields[][] | undefined) ?? []), (out.citationChecks as Fields[] | undefined) ?? []];
  for (const c of drafts.flat()) rename(c, "fabricated", "quoteNotFound");
}

export function readRuns(file: string): RunRecord[] {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const record = JSON.parse(line);
      if (record.result) upgrade(record.result);
      return record as RunRecord;
    });
}
