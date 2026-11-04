import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  summarizeEvalRun,
  type EvalExpect,
  type EvalKind,
  type EvalRunCaseResult,
  type EvalRunSummary,
  type EvalToolName,
} from "./sourcing-chat-eval-core.js";

/**
 * S7 (PRO-306). Scores the runs `pnpm local:ai:sourcing-chat:record -- ... --out`
 * wrote and prints the model comparison the plan asks the owner to confirm:
 * for each model and effort, the pass rate (a turn that completed through
 * `runSourcingChatTurn` and met its own case's `expect`, including the question
 * count a clarify turn implies and the proposal a proposal turn carries), the
 * median and 95th percentile latency per turn, the cost per turn at the dated
 * OpenAI prices and the Exa dollars per turn.
 *
 * Provider-free and read-only: it reads local result files, recomputes every
 * score from the stored per-turn observations rather than trusting a stored
 * summary, and writes nothing.
 *
 * Each stored turn carries a snapshot of the `expect` its case had when the run
 * was made. `--rescore-from-fixture` scores the same turns against the
 * fixture's current `expect` per case instead, so a revision of an expectation
 * (which is written from a request, never from a run) applies to runs already
 * paid for without repeating them.
 */

const defaultFixturePath = fileURLToPath(
  new URL(
    "../../packages/integrations/test/fixtures/sourcing-chat-evaluation.json",
    import.meta.url,
  ),
);

const evalKinds: ReadonlySet<string> = new Set<EvalKind>([
  "acknowledge",
  "answer",
  "clarify",
  "proposal",
  "refused",
]);
const evalToolNames: ReadonlySet<string> = new Set<EvalToolName>([
  "company_lookup",
  "web_search",
]);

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

/** Whether the text is a run file from before the Exa chat: its turns carry
 * `crustCreditsMilli` and no `exaCostMicroUsd`, and its kinds and tools are the
 * previous envelope's. It is gitignored scratch output and is refused rather than
 * scored against the new expectations. */
export function isCrustEraRunFile(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text);
    return (
      isRecord(parsed) &&
      Array.isArray(parsed["results"]) &&
      parsed["results"].some(
        (entry) => isRecord(entry) && "crustCreditsMilli" in entry,
      )
    );
  } catch {
    return false;
  }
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
      typeof entry["exaCostMicroUsd"] === "number" &&
      isRecord(entry["expect"]) &&
      isRecord(entry["usage"]) &&
      Array.isArray(entry["toolsUsed"]),
  );
  return wellFormed ? (parsed as unknown as EvalRunFile) : null;
}

function parseExpect(value: unknown): EvalExpect | null {
  if (!isRecord(value)) return null;
  const kind = value["kind"];
  const tools = value["tools"];
  const kindsValid =
    typeof kind === "string"
      ? evalKinds.has(kind)
      : Array.isArray(kind) &&
        kind.length > 0 &&
        kind.every(
          (entry) => typeof entry === "string" && evalKinds.has(entry),
        );
  const toolsValid =
    Array.isArray(tools) &&
    tools.every(
      (entry) => typeof entry === "string" && evalToolNames.has(entry),
    );
  return kindsValid && toolsValid ? (value as unknown as EvalExpect) : null;
}

/** The current `expect` of every case in the fixture, by case id, or null when
 * the text is not a fixture whose every case carries a well-formed one. */
export function parseFixtureExpectations(
  text: string,
): ReadonlyMap<string, EvalExpect> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed["cases"])) return null;
  const expectations = new Map<string, EvalExpect>();
  for (const entry of parsed["cases"]) {
    if (!isRecord(entry) || typeof entry["id"] !== "string") return null;
    const expectation = parseExpect(entry["expect"]);
    if (expectation === null) return null;
    expectations.set(entry["id"], expectation);
  }
  return expectations;
}

/** The run with every turn's stored `expect` replaced by the fixture's current
 * one for that case. A turn whose case the fixture no longer has cannot be
 * rescored, so its id is returned instead of a guess. */
export function rescoreRunFromFixture(
  run: EvalRunFile,
  expectations: ReadonlyMap<string, EvalExpect>,
): EvalRunFile | Readonly<{ missing: readonly string[] }> {
  const missing = run.results
    .map((result) => result.caseId)
    .filter((caseId) => !expectations.has(caseId));
  if (missing.length > 0) return { missing };
  return {
    ...run,
    results: run.results.map((result) => ({
      ...result,
      expect: expectations.get(result.caseId)!,
    })),
  };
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
    "| Model and effort | Turns | Pass rate | p50 | p95 | Cost per turn | Total | Exa $ per turn | Kind misses | Question-count misses | Proposal misses | Tool misses |";
  const divider =
    "| ---------------- | ----- | --------- | --- | --- | ------------- | ----- | -------------- | ----------- | --------------------- | --------------- | ----------- |";
  const lines = rows.map((row) => {
    const { summary } = row;
    const note = row.status === "completed" ? "" : " (stopped early)";
    const unpriced =
      summary.unpricedTurns === 0 ? "" : ` (${summary.unpricedTurns} unpriced)`;
    return `| ${row.label}${note} | ${summary.cases} | ${summary.passed}/${summary.cases} (${percent(summary.passRate)}) | ${seconds(summary.latencyP50Ms)} | ${seconds(summary.latencyP95Ms)} | ${usd(summary.costPerTurnUsd)}${unpriced} | ${usd(summary.totalUsd, 2)} | ${usd(summary.exaUsdPerTurn, 4)} | ${summary.kindMisses} | ${summary.questionCountMisses} | ${summary.proposalMisses} | ${summary.toolMisses} |`;
  });
  return [header, divider, ...lines].join("\n");
}

export function main(
  argv: readonly string[],
  readFile: (path: string) => string = (file) => readFileSync(file, "utf8"),
  log: (line: string) => void = (line) => console.log(line),
): number {
  const arguments_ = argv[0] === "--" ? argv.slice(1) : argv;
  const rescoreFromFixture = arguments_.includes("--rescore-from-fixture");
  const paths = arguments_.filter((argument) => !argument.startsWith("--"));
  if (paths.length === 0) {
    console.error(
      "Usage: pnpm local:ai:sourcing-chat:compare -- [--rescore-from-fixture] <result.json> [<result.json> ...]",
    );
    return 2;
  }
  let expectations: ReadonlyMap<string, EvalExpect> | null = null;
  if (rescoreFromFixture) {
    try {
      expectations = parseFixtureExpectations(readFile(defaultFixturePath));
    } catch {
      console.error(`Could not read the fixture at ${defaultFixturePath}.`);
      return 1;
    }
    if (expectations === null) {
      console.error(
        "The fixture is not readable as cases that each carry an expect.",
      );
      return 1;
    }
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
      console.error(
        isCrustEraRunFile(text)
          ? `${file} is a run from before the Exa chat (its turns carry Crust credits, not Exa dollars) and cannot be compared. Record it again.`
          : `${file} is not a sourcing chat eval run result.`,
      );
      return 1;
    }
    if (expectations === null) {
      runs.push(run);
      continue;
    }
    const rescored = rescoreRunFromFixture(run, expectations);
    if ("missing" in rescored) {
      console.error(
        `${file} has cases the fixture no longer has, so it cannot be rescored: ${rescored.missing.join(", ")}.`,
      );
      return 1;
    }
    runs.push(rescored);
  }
  const rows = comparisonRows(runs);
  log(formatComparisonMarkdown(rows));
  log("");
  log(
    expectations === null
      ? "Scored against the expect each run stored with its turns."
      : "Scored against the fixture's current expect per case, not the one each run stored.",
  );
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
