import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type {
  AutonomousSourcingMoveReadOutcome,
  AutonomousSourcingMoveReaderPort,
  AutonomousSourcingMoveReadRequest,
} from "@provena/application";
import {
  runAutonomousSourcingMoveEvalCase,
  type AutonomousSourcingMoveEvalObservation,
} from "@provena/testkit";

import { localSupabaseIdentity } from "../database/supabase-identity.js";
import { readLocalAiCanaryCredential } from "./ai-account-canary-system.js";
import {
  JudgeEvalBudgetStop,
  callUnderBudget,
  judgeEvalScratchDirectoryName,
  parseJudgeRecorderArguments,
  type JudgeRecorderArguments,
  type JudgeRecorderSpec,
} from "./judge-eval-record-core.js";
import {
  createJudgeEvalBudget,
  judgeEvalCallWorstCaseUsd,
  judgeEvalUsageUsd,
  moveEvalCaseOf,
  moveReadEvalRepeats,
  moveReadEvalUsdCap,
  parseMoveReadEvalFixture,
  scoreMoveReadEvalCase,
  summarizeMoveReadEvalRun,
  type MoveReadEvalCase,
  type MoveReadEvalCaseResult,
  type MoveReadEvalFixture,
  type MoveReadEvalSummary,
} from "./judge-eval-core.js";
import {
  moveReadEvalPrompt,
  type ReviewedJudgeEvalPrompt,
} from "./judge-eval-prompts.js";
import { trackedCodeMatches } from "./sourcing-canary-system.js";

/**
 * A guarded, preview-by-default recorder for the willingness evaluation fixture, modelled on the
 * fit judge's. Live, it runs every `live` case that has something to read
 * `moveReadEvalRepeats` times through the real OpenAI adapter and the reviewed prompt, resolves
 * each answer with the real resolver, and writes back what the model said. A case that code
 * decides is `not_enough_data` is never sent to a model, in the fixture or here, and an
 * `adversarial_hand_authored` case is kept verbatim.
 *
 * Preview (the default, `pnpm local:ai:move-read:record`) makes no network or database call and
 * never loads the provider adapter. Live needs the exact current commit as
 * `--confirm-record-move-read <commit>` on a tree whose tracked code matches it. The key is read
 * only by `readLocalAiCanaryCredential`. Every call is refused before it starts when its worst
 * case could pass the USD cap, and a provider-side failure is retried once and no further.
 */

const spec: JudgeRecorderSpec = {
  confirmFlag: "--confirm-record-move-read",
  kind: "move",
  usage:
    "Usage: pnpm local:ai:move-read:record [-- preview | --confirm-record-move-read <exact current commit sha> [--model <id> --effort <level> --cases <id,id,...> --out <path under .provena-local-judge-eval>]]",
};

export function parseRecorderArguments(
  argv: readonly string[],
  scratchRoot: string,
): JudgeRecorderArguments {
  return parseJudgeRecorderArguments(argv, scratchRoot, spec);
}

export type RecorderDependencies = Readonly<{
  codeMatches: (commit: string) => boolean;
  commit: () => string;
  credential: () => Promise<string>;
  createReader: (apiKey: string) => Promise<AutonomousSourcingMoveReaderPort>;
  log: (line: string) => void;
  now: () => Date;
  nowMs: () => number;
  prompt: () => ReviewedJudgeEvalPrompt;
  readFixture: () => MoveReadEvalFixture;
  scratchDirectory: string;
  usdCapOverride?: number;
  writeFixture: (fixture: MoveReadEvalFixture) => void;
  writeScratch: (scratchPath: string, contents: string) => void;
}>;

type RecordedCase = Readonly<{
  observation: AutonomousSourcingMoveEvalObservation;
  result: MoveReadEvalCaseResult;
  testCase: MoveReadEvalCase;
}>;

export type RecorderOutcome =
  | Readonly<{
      fixtureWritten: boolean;
      outcome: "completed";
      results: readonly MoveReadEvalCaseResult[];
      scratchPath: string;
      summary: MoveReadEvalSummary;
    }>
  | Readonly<{
      message: string;
      outcome: "aborted";
      scratchPath: string | null;
    }>;

function refused(message: string): RecorderOutcome {
  return { message, outcome: "aborted", scratchPath: null };
}

const retryableCodes: ReadonlySet<string> = new Set([
  "provider_rate_limited",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
]);

/** The fixture a completed recording writes: live cases replaced, the rest kept. */
export function recordedFixtureFrom(
  fixture: MoveReadEvalFixture,
  recorded: ReadonlyMap<string, RecordedCase>,
  provenance: Readonly<{
    commit: string;
    prompt: ReviewedJudgeEvalPrompt;
    recordedAt: string;
  }>,
): MoveReadEvalFixture {
  return {
    cases: fixture.cases.map((testCase): MoveReadEvalCase => {
      const replacement = recorded.get(testCase.id);
      if (testCase.source !== "live" || replacement === undefined) {
        return testCase;
      }
      return { ...testCase, recordedOutputs: replacement.observation.outputs };
    }),
    recording: {
      cases: [...recorded.values()].map((entry) => ({
        calls: entry.observation.calls,
        durationMs: Math.max(1, entry.result.durationMs),
        id: entry.testCase.id,
        usage: entry.observation.usage,
      })),
      commit: provenance.commit,
      model: provenance.prompt.model,
      promptVersion: provenance.prompt.version,
      reasoningEffort: provenance.prompt.reasoningEffort,
      recordedAt: provenance.recordedAt,
      status: "recorded",
      templateHash: provenance.prompt.templateHash,
    },
  };
}

export async function recordLive(
  args: Extract<JudgeRecorderArguments, { mode: "record" }>,
  dependencies: RecorderDependencies,
): Promise<RecorderOutcome> {
  const commit = dependencies.commit();
  if (commit !== args.commit) {
    return refused(
      `Refusing to record: the confirmed commit ${args.commit} does not match the current commit ${commit}.`,
    );
  }
  if (!dependencies.codeMatches(args.commit)) {
    return refused(
      "Refusing to record: tracked files differ from the confirmed commit. Commit or discard them first, so the recording names the code that produced it.",
    );
  }
  let prompt: ReviewedJudgeEvalPrompt;
  try {
    prompt = dependencies.prompt();
  } catch {
    return refused(
      "Refusing to record: the prompt template in the migration is not the reviewed pin. Nothing was called.",
    );
  }
  const fixture = dependencies.readFixture();
  const model = args.comparison?.model ?? prompt.model;
  const effort = args.comparison?.effort ?? prompt.reasoningEffort;
  const usdCap = dependencies.usdCapOverride ?? moveReadEvalUsdCap;
  const budget = createJudgeEvalBudget("move", model, usdCap);
  if (budget === null) {
    return refused(
      `Refusing to record: ${model} has no dated price, so there is no cost bound to stop at.`,
    );
  }
  const allLive = fixture.cases.filter((entry) => entry.source === "live");
  const requested = args.comparison?.cases ?? null;
  const unknown =
    requested?.filter((id) => !allLive.some((entry) => entry.id === id)) ?? [];
  if (unknown.length > 0) {
    return refused(
      `Refusing to run: ${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not a live case of the fixture. Nothing was called.`,
    );
  }
  const liveCases =
    requested === null
      ? allLive
      : allLive.filter((entry) => requested.includes(entry.id));

  const recordedAt = dependencies.now().toISOString();
  const scratchPath =
    args.comparison?.outPath ??
    path.join(
      dependencies.scratchDirectory,
      `record-${recordedAt.replaceAll(/[:.]/gu, "-")}.json`,
    );
  const apiKey = await dependencies.credential();
  const adapter = await dependencies.createReader(apiKey);
  const gated: AutonomousSourcingMoveReaderPort = {
    read: (request: AutonomousSourcingMoveReadRequest) =>
      callUnderBudget(
        budget,
        () => adapter.read(request),
        (outcome: AutonomousSourcingMoveReadOutcome) => ({
          retryable:
            outcome.outcome === "failed" &&
            outcome.retryable &&
            retryableCodes.has(outcome.errorCode),
          usd:
            outcome.outcome === "failed" &&
            outcome.inputTokenCount === undefined
              ? 0
              : judgeEvalUsageUsd(model, {
                  inputTokens: outcome.inputTokenCount ?? 0,
                  outputTokens: outcome.outputTokenCount ?? 0,
                }),
        }),
      ),
  };

  const recorded = new Map<string, RecordedCase>();
  const results: MoveReadEvalCaseResult[] = [];
  const writeScratch = (status: "aborted" | "completed"): void => {
    dependencies.writeScratch(
      scratchPath,
      `${JSON.stringify(
        {
          captured: [...recorded.values()].map((entry) => ({
            caseId: entry.testCase.id,
            outputs: entry.observation.outputs,
          })),
          commit,
          model,
          promptVersion: prompt.version,
          reasoningEffort: effort,
          recordedAt,
          repeats: moveReadEvalRepeats,
          results,
          spentUsd: budget.spentUsd(),
          status,
          summary: summarizeMoveReadEvalRun(results),
          templateHash: prompt.templateHash,
          usdCap,
        },
        null,
        2,
      )}\n`,
    );
  };
  const stopped = (message: string): RecorderOutcome => {
    writeScratch("aborted");
    return { message, outcome: "aborted", scratchPath };
  };

  for (const testCase of liveCases) {
    dependencies.log(`Recording ${testCase.id}...`);
    const startedAt = dependencies.nowMs();
    let observation: AutonomousSourcingMoveEvalObservation;
    try {
      observation = await runAutonomousSourcingMoveEvalCase({
        evalCase: moveEvalCaseOf(testCase),
        prompt: {
          jsonSchema: prompt.jsonSchema,
          model,
          promptTemplate: prompt.template,
          reasoningEffort: effort,
        },
        reader: gated,
        repeats: moveReadEvalRepeats,
      });
    } catch (error) {
      if (error instanceof JudgeEvalBudgetStop) {
        return stopped(
          `Stopped during ${testCase.id}: another call could pass the ${String(usdCap)} USD cap (spent ${budget.spentUsd().toFixed(2)} USD over ${String(results.length)} finished cases). Nothing was written to the fixture.`,
        );
      }
      throw error;
    }
    const score = scoreMoveReadEvalCase(testCase.expect, observation);
    const result: MoveReadEvalCaseResult = {
      calls: observation.calls,
      caseId: testCase.id,
      durationMs: Math.max(0, dependencies.nowMs() - startedAt),
      misses: score.misses,
      passed: score.passed,
      status: observation.status,
      usd: judgeEvalUsageUsd(model, observation.usage),
    };
    results.push(result);
    recorded.set(testCase.id, { observation, result, testCase });
    writeScratch("aborted");
    if (observation.status === "provider_failed") {
      return stopped(
        `Case "${testCase.id}" ended with ${observation.errorCode ?? "a provider failure"}; stopping without writing a partial fixture. Nothing was retried past the one built-in retry.`,
      );
    }
  }

  writeScratch("completed");
  let fixtureWritten = false;
  if (args.comparison === null) {
    dependencies.writeFixture(
      recordedFixtureFrom(fixture, recorded, { commit, prompt, recordedAt }),
    );
    fixtureWritten = true;
  }
  return {
    fixtureWritten,
    outcome: "completed",
    results,
    scratchPath,
    summary: summarizeMoveReadEvalRun(results),
  };
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

function describeExpect(testCase: MoveReadEvalCase): string {
  const { expect } = testCase;
  const parts: string[] = [expect.status];
  if (expect.bands !== undefined)
    parts.push(`band ${expect.bands.join(" or ")}`);
  if (expect.invalidReason !== undefined) parts.push(expect.invalidReason);
  return parts.join("; ");
}

export function previewLines(fixture: MoveReadEvalFixture): readonly string[] {
  const live = fixture.cases.filter((entry) => entry.source === "live");
  const adversarial = fixture.cases.filter(
    (entry) => entry.source === "adversarial_hand_authored",
  );
  const worst = judgeEvalCallWorstCaseUsd("move", fixture.recording.model);
  return [
    "PREVIEW -- no network or database call made.",
    "",
    `Cases a live run would record (${String(live.length)}), each live case with something to read run ${String(moveReadEvalRepeats)} times:`,
    ...live.map(
      (entry) =>
        `- ${entry.id} [${describeExpect(entry)}]${entry.expect.status === "not_enough_data" ? " (decided by code, never sent to a model)" : ""}`,
    ),
    "",
    `Kept verbatim, never re-recorded (${String(adversarial.length)}):`,
    ...adversarial.map((entry) => `- ${entry.id}`),
    "",
    `Recording status: ${fixture.recording.status}; model ${fixture.recording.model} at ${fixture.recording.reasoningEffort} effort, prompt version ${String(fixture.recording.promptVersion)}.`,
    `Cap: ${String(moveReadEvalUsdCap)} USD a run (worst case ${worst === null ? "unpriced" : worst.toFixed(3)} USD a call). Every call is refused before it starts when its worst case could pass the cap, a provider-side failure is retried once, and a recording writes the fixture only when every case completed.`,
    "",
    "The key is read from the local AI credential store, never the command line or the shell, and is never printed.",
    "To record for real, with an owner's go-ahead naming the command, the commit and the cap:",
    "  pnpm local:ai:move-read:record -- --confirm-record-move-read <exact current commit sha>",
    "To try named cases, or another model or effort (results go under .provena-local-judge-eval/ and never touch the fixture):",
    "  pnpm local:ai:move-read:record -- --confirm-record-move-read <sha> --model gpt-6-luna --effort medium --out .provena-local-judge-eval/move-luna.json",
  ];
}

// ---------------------------------------------------------------------------
// System wiring
// ---------------------------------------------------------------------------

const fixturePath = fileURLToPath(
  new URL("./move-read-evaluation.json", import.meta.url),
);

function readFixture(): MoveReadEvalFixture {
  return parseMoveReadEvalFixture(
    JSON.parse(readFileSync(fixturePath, "utf8")) as unknown,
  );
}

function systemDependencies(): RecorderDependencies {
  return {
    codeMatches: trackedCodeMatches,
    commit: () =>
      execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: localSupabaseIdentity.workdir,
        encoding: "utf8",
      }).trim(),
    createReader: async (apiKey) => {
      // Dynamic: the adapter begins with `import "server-only"`, and preview must never load a
      // provider SDK.
      const { createOpenAIAutonomousSourcingMoveReader } =
        await import("@provena/integrations/autonomous-sourcing/openai-move-reader");
      return createOpenAIAutonomousSourcingMoveReader(apiKey);
    },
    credential: readLocalAiCanaryCredential,
    log: (line) => console.log(line),
    now: () => new Date(),
    nowMs: () => Date.now(),
    prompt: moveReadEvalPrompt,
    readFixture,
    scratchDirectory: path.join(
      localSupabaseIdentity.workdir,
      judgeEvalScratchDirectoryName,
    ),
    writeFixture: (fixture) => {
      writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
      execFileSync("pnpm", ["exec", "prettier", "--write", fixturePath], {
        cwd: localSupabaseIdentity.workdir,
        stdio: "ignore",
      });
    },
    writeScratch: (scratchPath, contents) => {
      mkdirSync(path.dirname(scratchPath), { recursive: true });
      writeFileSync(scratchPath, contents);
    },
  };
}

export async function main(
  argv: readonly string[],
  dependencies: RecorderDependencies = systemDependencies(),
): Promise<number> {
  const args = parseRecorderArguments(argv, dependencies.scratchDirectory);
  if (args.mode === "usage") {
    console.error(args.message);
    return 2;
  }
  if (args.mode === "preview") {
    for (const line of previewLines(dependencies.readFixture())) {
      dependencies.log(line);
    }
    return 0;
  }
  try {
    const outcome = await recordLive(args, dependencies);
    if (outcome.outcome === "aborted") {
      console.error(outcome.message);
      if (outcome.scratchPath !== null) {
        console.error(`Partial results: ${outcome.scratchPath}`);
      }
      return 1;
    }
    dependencies.log(
      `${outcome.fixtureWritten ? "Recorded" : "Compared"} ${String(outcome.results.length)} cases. Results: ${outcome.scratchPath}`,
    );
    console.table(
      outcome.results.map((entry) => ({
        calls: entry.calls,
        case: entry.caseId,
        misses: entry.misses.join(",") || "none",
        ms: entry.durationMs,
        passed: entry.passed,
        status: entry.status,
        usd: entry.usd === null ? "unpriced" : entry.usd.toFixed(4),
      })),
    );
    const { summary } = outcome;
    dependencies.log(
      `Pass rate ${String(summary.passed)}/${String(summary.cases)} over ${String(summary.calls)} calls; ${String(summary.notEnoughData)} decided by code; p50 ${String(summary.latencyP50Ms ?? "n/a")} ms, p95 ${String(summary.latencyP95Ms ?? "n/a")} ms; ${summary.costPerCaseUsd === null ? "unpriced" : `${summary.costPerCaseUsd.toFixed(4)} USD a case`}.`,
    );
    if (summary.passed < summary.cases) {
      dependencies.log(
        "Some cases missed their checks: read the misses above before using this run. A written fixture will fail the replay until the cases or the prompt are reviewed.",
      );
    }
    if (outcome.fixtureWritten) {
      dependencies.log(
        "Next: review the fixture diff for personal data, then run: pnpm test:scripts",
      );
    }
    return 0;
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : "Willingness eval recording failed without exposing provider data.",
    );
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error(
        "Willingness eval recording failed without exposing provider data.",
      );
      process.exitCode = 1;
    });
}
