import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type {
  AutonomousSourcingFitJudgeOutcome,
  AutonomousSourcingFitJudgePort,
  AutonomousSourcingFitJudgeRequest,
} from "@provena/application";
import {
  runAutonomousSourcingFitEvalCase,
  type AutonomousSourcingFitEvalObservation,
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
  describeFitJudgePassMarks,
  fitEvalCaseOf,
  fitJudgeEvalUsdCap,
  judgeEvalCallWorstCaseUsd,
  judgeEvalUsageUsd,
  parseFitJudgeEvalFixture,
  scoreFitJudgeEvalCase,
  summarizeFitJudgeEvalRun,
  type FitJudgeEvalCase,
  type FitJudgeEvalCaseResult,
  type FitJudgeEvalFixture,
  type FitJudgeEvalSummary,
} from "./judge-eval-core.js";
import {
  fitJudgeEvalPrompt,
  type ReviewedJudgeEvalPrompt,
} from "./judge-eval-prompts.js";
import { trackedCodeMatches } from "./sourcing-canary-system.js";

/**
 * A guarded, preview-by-default recorder for the fit judge evaluation fixture. Live, it runs every
 * `live` case of `fit-judge-evaluation.json` through the real OpenAI adapter, the reviewed prompt
 * from its seeding migration and the engine's real request builder, resolver and repair rule, and
 * writes back what the model said, with the run's provenance. A case labelled
 * `adversarial_hand_authored` is one no live run can be made to meet and is kept verbatim.
 *
 * Preview (the default, `pnpm local:ai:fit-judge:record`) makes no network or database call and
 * never loads the provider adapter. Live needs the exact current commit as
 * `--confirm-record-fit-judge <commit>` on a tree whose tracked code matches it, so a stale or
 * dirty checkout is refused. The key is read only by `readLocalAiCanaryCredential`. No prompt row
 * is read from or written to a database and nothing is activated. This script is never run by CI.
 *
 * Every call is gated: it is refused before it starts when its worst case could pass the USD cap,
 * and a provider-side failure is retried once and no further. The fixture is rewritten only after
 * every live case completed, by a run on the prompt's own model and effort over every live case; a
 * run with `--cases`, `--model` or `--effort` writes only to a gitignored scratch path.
 */

const spec: JudgeRecorderSpec = {
  confirmFlag: "--confirm-record-fit-judge",
  kind: "fit",
  usage:
    "Usage: pnpm local:ai:fit-judge:record [-- preview | --confirm-record-fit-judge <exact current commit sha> [--model <id> --effort <level> --cases <id,id,...> --out <path under .provena-local-judge-eval>]]",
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
  /** The provider key; read only after every guard has passed. */
  credential: () => Promise<string>;
  /** The fit judge over a key; loaded only when a run reaches a model. */
  createJudge: (apiKey: string) => Promise<AutonomousSourcingFitJudgePort>;
  log: (line: string) => void;
  now: () => Date;
  nowMs: () => number;
  prompt: () => ReviewedJudgeEvalPrompt;
  readFixture: () => FitJudgeEvalFixture;
  scratchDirectory: string;
  /** Test seam: a smaller USD cap than the approved one. */
  usdCapOverride?: number;
  writeFixture: (fixture: FitJudgeEvalFixture) => void;
  writeScratch: (scratchPath: string, contents: string) => void;
}>;

type RecordedCase = Readonly<{
  observation: AutonomousSourcingFitEvalObservation;
  result: FitJudgeEvalCaseResult;
  testCase: FitJudgeEvalCase;
}>;

export type RecorderOutcome =
  | Readonly<{
      fixtureWritten: boolean;
      outcome: "completed";
      results: readonly FitJudgeEvalCaseResult[];
      scratchPath: string;
      summary: FitJudgeEvalSummary;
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
  fixture: FitJudgeEvalFixture,
  recorded: ReadonlyMap<string, RecordedCase>,
  provenance: Readonly<{
    commit: string;
    prompt: ReviewedJudgeEvalPrompt;
    recordedAt: string;
  }>,
): FitJudgeEvalFixture {
  return {
    cases: fixture.cases.map((testCase): FitJudgeEvalCase => {
      const replacement = recorded.get(testCase.id);
      if (testCase.source !== "live" || replacement === undefined) {
        return testCase;
      }
      return {
        ...testCase,
        recordedOutputs: replacement.observation.callOutputs,
      };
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
  const usdCap = dependencies.usdCapOverride ?? fitJudgeEvalUsdCap;
  const budget = createJudgeEvalBudget("fit", model, usdCap);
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
  const adapter = await dependencies.createJudge(apiKey);
  const gated: AutonomousSourcingFitJudgePort = {
    judge: (request: AutonomousSourcingFitJudgeRequest) =>
      callUnderBudget(
        budget,
        () => adapter.judge(request),
        (outcome: AutonomousSourcingFitJudgeOutcome) => ({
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
  const results: FitJudgeEvalCaseResult[] = [];
  const writeScratch = (status: "aborted" | "completed"): void => {
    dependencies.writeScratch(
      scratchPath,
      `${JSON.stringify(
        {
          captured: [...recorded.values()].map((entry) => ({
            caseId: entry.testCase.id,
            outputs: entry.observation.callOutputs,
          })),
          commit,
          model,
          promptVersion: prompt.version,
          reasoningEffort: effort,
          recordedAt,
          results,
          spentUsd: budget.spentUsd(),
          status,
          summary: summarizeFitJudgeEvalRun(results),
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
    let observation: AutonomousSourcingFitEvalObservation;
    try {
      observation = await runAutonomousSourcingFitEvalCase({
        evalCase: fitEvalCaseOf(testCase),
        judge: gated,
        nowMs: dependencies.nowMs,
        prompt: {
          jsonSchema: prompt.jsonSchema,
          model,
          promptTemplate: prompt.template,
          reasoningEffort: effort,
        },
      });
    } catch (error) {
      if (error instanceof JudgeEvalBudgetStop) {
        return stopped(
          `Stopped during ${testCase.id}: another call could pass the ${String(usdCap)} USD cap (spent ${budget.spentUsd().toFixed(2)} USD over ${String(results.length)} finished cases). Nothing was written to the fixture.`,
        );
      }
      throw error;
    }
    const score = scoreFitJudgeEvalCase(testCase.expect, observation);
    const result: FitJudgeEvalCaseResult = {
      calls: observation.calls,
      caseId: testCase.id,
      durationMs: observation.durationMs,
      focus: testCase.focus,
      inferredCount: observation.inferredCount,
      misses: score.misses,
      mustHaveCount: observation.readings.length,
      outcome: observation.outcome,
      passed: score.passed,
      repairTurns: observation.calls - observation.attempts,
      usd: judgeEvalUsageUsd(model, observation.usage),
    };
    results.push(result);
    recorded.set(testCase.id, { observation, result, testCase });
    // Each case is saved as it finishes, so a run that stops part-way keeps what it paid for.
    writeScratch("aborted");
    if (observation.outcome === "provider_failed") {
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
    summary: summarizeFitJudgeEvalRun(results),
  };
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

function describeExpect(testCase: FitJudgeEvalCase): string {
  const { expect } = testCase;
  const parts: string[] = [expect.outcome];
  if (expect.verdicts.length > 0) {
    parts.push(`verdict ${expect.verdicts.join(" or ")}`);
  }
  for (const [id, accepted] of Object.entries(expect.mustHaves)) {
    parts.push(
      `${id} ${accepted.readings.join("/")} (${accepted.basis.join("/")})`,
    );
  }
  parts.push(`repair ${expect.repair}`);
  return parts.join("; ");
}

export function previewLines(fixture: FitJudgeEvalFixture): readonly string[] {
  const live = fixture.cases.filter((entry) => entry.source === "live");
  const adversarial = fixture.cases.filter(
    (entry) => entry.source === "adversarial_hand_authored",
  );
  const worst = judgeEvalCallWorstCaseUsd("fit", fixture.recording.model);
  return [
    "PREVIEW -- no network or database call made.",
    "",
    `Cases a live run would record (${String(live.length)}):`,
    ...live.map(
      (entry) => `- ${entry.id} [${entry.focus}: ${describeExpect(entry)}]`,
    ),
    "",
    `Kept verbatim, never re-recorded (${String(adversarial.length)}):`,
    ...adversarial.map((entry) => `- ${entry.id}`),
    "",
    `Recording status: ${fixture.recording.status}; model ${fixture.recording.model} at ${fixture.recording.reasoningEffort} effort, prompt version ${String(fixture.recording.promptVersion)}.`,
    `Cap: ${String(fitJudgeEvalUsdCap)} USD a run (worst case ${worst === null ? "unpriced" : worst.toFixed(3)} USD a call; a profile takes at most four calls). Every call is refused before it starts when its worst case could pass the cap, a provider-side failure is retried once, and a recording writes the fixture only when every case completed.`,
    "",
    "Pass marks (read against the real replay, and the injection mark against this fixture):",
    ...describeFitJudgePassMarks().map((line) => `- ${line}`),
    "",
    "The key is read from the local AI credential store, never the command line or the shell, and is never printed.",
    "To record for real, with an owner's go-ahead naming the command, the commit and the cap:",
    "  pnpm local:ai:fit-judge:record -- --confirm-record-fit-judge <exact current commit sha>",
    "To try named cases, or another model or effort (results go under .provena-local-judge-eval/ and never touch the fixture):",
    "  pnpm local:ai:fit-judge:record -- --confirm-record-fit-judge <sha> --cases <id,id,...> --out .provena-local-judge-eval/subset.json",
    "  pnpm local:ai:fit-judge:record -- --confirm-record-fit-judge <sha> --model gpt-6-luna --effort medium --out .provena-local-judge-eval/luna-medium.json",
  ];
}

// ---------------------------------------------------------------------------
// System wiring
// ---------------------------------------------------------------------------

const fixturePath = fileURLToPath(
  new URL("./fit-judge-evaluation.json", import.meta.url),
);

function readFixture(): FitJudgeEvalFixture {
  return parseFitJudgeEvalFixture(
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
    createJudge: async (apiKey) => {
      // Dynamic: the adapter begins with `import "server-only"`, and preview must never load a
      // provider SDK.
      const { createOpenAIAutonomousSourcingFitJudge } =
        await import("@provena/integrations/autonomous-sourcing/openai-fit-judge");
      return createOpenAIAutonomousSourcingFitJudge(apiKey);
    },
    credential: readLocalAiCanaryCredential,
    log: (line) => console.log(line),
    now: () => new Date(),
    nowMs: () => Date.now(),
    prompt: fitJudgeEvalPrompt,
    readFixture,
    scratchDirectory: path.join(
      localSupabaseIdentity.workdir,
      judgeEvalScratchDirectoryName,
    ),
    writeFixture: (fixture) => {
      writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
      // The committed fixture is Prettier-formatted; leave it that way.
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
        outcome: entry.outcome,
        passed: entry.passed,
        usd: entry.usd === null ? "unpriced" : entry.usd.toFixed(4),
      })),
    );
    const { summary } = outcome;
    dependencies.log(
      `Pass rate ${String(summary.passed)}/${String(summary.cases)}; repair ${String(summary.repair.repaired)}/${String(summary.repair.cases)}; inferred readings ${String(summary.inferredReadings.inferred)}/${String(summary.inferredReadings.readings)}; invalid ${String(summary.invalid)}; p50 ${String(summary.latencyP50Ms ?? "n/a")} ms, p95 ${String(summary.latencyP95Ms ?? "n/a")} ms; cost a profile ${summary.costPerProfileAverageUsd === null ? "unpriced" : `${summary.costPerProfileAverageUsd.toFixed(4)} USD on average, ${(summary.costPerProfileP90Usd ?? 0).toFixed(4)} USD at p90`}.`,
    );
    for (const mark of summary.passMarks) {
      dependencies.log(
        `Pass mark ${mark.mark}: ${mark.status} (${String(mark.numerator)}/${String(mark.denominator)}).`,
      );
    }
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
        : "Fit judge eval recording failed without exposing provider data.",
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
        "Fit judge eval recording failed without exposing provider data.",
      );
      process.exitCode = 1;
    });
}
