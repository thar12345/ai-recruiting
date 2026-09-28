import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import {
  summarizeEvalRun,
  type EvalRunCaseResult,
  type EvalRunSummary,
} from "./sourcing-chat-eval-core.js";

/**
 * S7 (PRO-306). Scores the runs `pnpm local:ai:sourcing-chat:record -- ... --out`
 * wrote and prints the model comparison the plan asks the owner to confirm:
 * for each model and effort, the pass rate (a turn that completed through
 * `runSourcingChatTurn` and met its own case's `expect`), the median and 95th
 * percentile latency per turn, and the cost per turn at the dated OpenAI
 * prices.
 *
 * Provider-free and read-only: it reads local result files, recomputes every
 * score from the stored per-turn observations rather than trusting a stored
 * summary, and writes nothing.
 */

export interface EvalRunFile {
  readonly commit: string;
  readonly model: string;
  readonly promptVersion: number;
  readonly reasoningEffort: string;
  readonly recordedAt: string;
  readonly results: readonly EvalRunCaseResult[];
  readonly status: string;
  readonly templateHash: string;
}

export interface ComparisonRow {
  readonly effort: string;
  readonly label: string;
  readonly model: string;
  readonly promptVersion: number;
  readonly status: string;
  readonly summary: EvalRunSummary;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses one result file, or returns null when it is not one -- a stray file
 * in the scratch directory must not break a comparison of the others. */
export function parseEvalRunFile(text: string): EvalRunFile | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    typeof parsed["model"] !== "string" ||
    typeof parsed["reasoningEffort"] !== "string" ||
    typeof parsed["commit"] !== "string" ||
    typeof parsed["status"] !== "string" ||
    typeof parsed["recordedAt"] !== "string" ||
    typeof parsed["promptVersion"] !== "number" ||
    typeof parsed["templateHash"] !== "string" ||
    !Array.isArray(parsed["results"])
  ) {
    return null;
  }
  const results = parsed["results"];
  const wellFormed = results.every(
    (entry) =>
      isRecord(entry) &&
      typeof entry["caseId"] === "string" &&
      typeof entry["durationMs"] === "number" &&
      typeof entry["crustCreditsMilli"] === "number" &&
      isRecord(entry["expect"]) &&
      isRecord(entry["usage"]) &&
      Array.isArray(entry["toolsUsed"]),
  );
  return wellFormed ? (parsed as unknown as EvalRunFile) : null;
}

export function comparisonRows(
  runs: readonly EvalRunFile[],
): readonly ComparisonRow[] {
  return runs.map((run) =>
    Object.freeze({
      effort: run.reasoningEffort,
      label: `${run.model} at ${run.reasoningEffort}`,
      model: run.model,
      promptVersion: run.promptVersion,
      status: run.status,
      summary: summarizeEvalRun(run.model, run.results),
    }),
  );
}

function usd(value: number | null, digits = 3): string {
  return value === null ? "n/a" : `$${value.toFixed(digits)}`;
}

function seconds(value: number | null): string {
  return value === null ? "n/a" : `${(value / 1000).toFixed(1)} s`;
}

function percent(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(0)}%`;
}

/** The table the plan's section 16 records: one row per run. A run that did
 * not complete is marked, because its figures cover fewer turns. */
export function formatComparisonMarkdown(
  rows: readonly ComparisonRow[],
): string {
  const header =
    "| Model and effort | Turns | Pass rate | p50 | p95 | Cost per turn | Total | Crust credits per turn | Kind misses | Tool misses |";
  const divider =
    "| ---------------- | ----- | --------- | --- | --- | ------------- | ----- | ---------------------- | ----------- | ----------- |";
  const lines = rows.map((row) => {
    const { summary } = row;
    const note = row.status === "completed" ? "" : " (stopped early)";
    const unpriced =
      summary.unpricedTurns === 0 ? "" : ` (${summary.unpricedTurns} unpriced)`;
    return `| ${row.label}${note} | ${summary.cases} | ${summary.passed}/${summary.cases} (${percent(summary.passRate)}) | ${seconds(summary.latencyP50Ms)} | ${seconds(summary.latencyP95Ms)} | ${usd(summary.costPerTurnUsd)}${unpriced} | ${usd(summary.totalUsd, 2)} | ${summary.crustCreditsPerTurn.toFixed(2)} | ${summary.kindMisses} | ${summary.toolMisses} |`;
  });
  return [header, divider, ...lines].join("\n");
}

export function main(
  argv: readonly string[],
  readFile: (path: string) => string = (file) => readFileSync(file, "utf8"),
  log: (line: string) => void = (line) => console.log(line),
): number {
  const paths = (argv[0] === "--" ? argv.slice(1) : argv).filter(
    (argument) => !argument.startsWith("--"),
  );
  if (paths.length === 0) {
    console.error(
      "Usage: pnpm local:ai:sourcing-chat:compare -- <result.json> [<result.json> ...]",
    );
    return 2;
  }
  const runs: EvalRunFile[] = [];
  for (const file of paths) {
    let text: string;
    try {
      text = readFile(file);
    } catch {
      console.error(`Could not read ${file}.`);
      return 1;
    }
    const run = parseEvalRunFile(text);
    if (run === null) {
      console.error(`${file} is not a sourcing chat eval run result.`);
      return 1;
    }
    runs.push(run);
  }
  const rows = comparisonRows(runs);
  log(formatComparisonMarkdown(rows));
  log("");
  for (const run of runs) {
    log(
      `${run.model} at ${run.reasoningEffort}: prompt v${run.promptVersion}, commit ${run.commit.slice(0, 12)}, template ${run.templateHash.slice(0, 12)}, recorded ${run.recordedAt}.`,
    );
  }
  return 0;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  process.exitCode = main(process.argv.slice(2));
}
