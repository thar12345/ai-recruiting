import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { AgentModelPort } from "@provena/application";
import {
  runAgentEvalTurn,
  scoreAgentEvalCase,
  type AgentEvalObservation,
} from "@provena/testkit";

import { localSupabaseIdentity } from "../database/supabase-identity.js";
import {
  agentChatEvalUsdCapFor,
  agentChatEvalUsdCaps,
  agentChatEvalStepBound,
  agentChatTurnUsd,
  agentChatTurnWorstCaseUsd,
  createAgentChatEvalBudget,
  evalWorldOf,
  offeredToolsOf,
  parseAgentChatEvalFixture,
  recordedStepOf,
  recordedToolsOf,
  stepsWithinBound,
  summarizeAgentChatEvalRun,
  type AgentChatEvalCase,
  type AgentChatEvalCaseResult,
  type AgentChatEvalFixture,
  type AgentChatEvalSummary,
} from "./agent-chat-eval-core.js";
import {
  reviewedAgentChatPrompt,
  type ReviewedAgentChatPrompt,
} from "./agent-chat-prompt-template.js";
import { readLocalAiCanaryCredential } from "./ai-account-canary-system.js";
import { trackedCodeMatches } from "./sourcing-canary-system.js";

/**
 * A guarded, preview-by-default recorder for the `agent_chat_turn` evaluation
 * fixture, modelled on the sourcing chat recorder. Live, it runs every `live`
 * case of `agent-chat-evaluation.json` once through the real streaming adapter
 * (OpenAI Responses over the AI SDK), the reviewed prompt from the seeding
 * migration, the real runner and the real tool catalogue over the fakes, and
 * writes back each case's model steps, the tools it called and its usage, with
 * the run's provenance. A case labelled `adversarial_hand_authored` is one no
 * live run can be made to meet and is kept verbatim.
 *
 * Preview mode (the default, `pnpm local:ai:agent-chat:record`) makes no
 * network or database call and never loads the provider adapter. Live mode
 * needs the exact current commit as `--confirm-record-agent-chat <commit>` on a
 * tree whose tracked code matches it, so a stale or dirty checkout is refused
 * rather than silently recorded. The key is read only by
 * `readLocalAiCanaryCredential`, never from the ambient environment. No tool a
 * model can call reaches Exa, Slack or a database, so a run costs model tokens
 * only. This script is never invoked by CI.
 *
 * A run stops before a turn whose worst case would pass the model's USD cap,
 * and a turn whose measured usage passes the planning bound ends the run. There
 * are no retries: a failed turn ends the run and writes no fixture. The fixture
 * is rewritten only after every live case completed, and only by a run on the
 * prompt's own model and effort over every live case. A run with `--cases`,
 * `--model` or `--effort` writes only to a gitignored scratch path.
 */

export const agentChatEvalScratchDirectoryName = ".provena-local-agent-eval";

const efforts = ["high", "low", "medium", "minimal"] as const;
export type AgentChatEvalEffort = (typeof efforts)[number];

export type RecorderArguments =
  | Readonly<{ mode: "preview" }>
  | Readonly<{
      commit: string;
      /** Set for a run that must never touch the fixture. */
      comparison: Readonly<{
        cases: readonly string[] | null;
        effort: AgentChatEvalEffort | null;
        model: string | null;
        outPath: string;
      }> | null;
      mode: "record";
    }>
  | Readonly<{ message: string; mode: "usage" }>;

const usageText =
  "Usage: pnpm local:ai:agent-chat:record [-- preview | --confirm-record-agent-chat <exact current commit sha> [--model <id> --effort <level> --cases <id,id,...> --out <path under .provena-local-agent-eval>]]";

export function parseRecorderArguments(
  argv: readonly string[],
  scratchRoot: string,
): RecorderArguments {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  if (args.length === 0 || (args.length === 1 && args[0] === "preview"))
    return { mode: "preview" };
  if (
    args[0] !== "--confirm-record-agent-chat" ||
    args[1] === undefined ||
    args[1].startsWith("--")
  )
    return { message: usageText, mode: "usage" };
  const commit = args[1];

  let model: string | null = null;
  let effort: AgentChatEvalEffort | null = null;
  let outPath: string | null = null;
  let cases: readonly string[] | null = null;
  const rest = args.slice(2);
  const seen = new Set<string>();
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const value = rest[index + 1];
    if (
      (flag !== "--model" &&
        flag !== "--effort" &&
        flag !== "--cases" &&
        flag !== "--out") ||
      value === undefined ||
      value.startsWith("--") ||
      seen.has(flag)
    )
      return { message: usageText, mode: "usage" };
    seen.add(flag);
    if (flag === "--model") {
      if (agentChatEvalUsdCapFor(value) === null)
        return {
          message: `Refusing --model ${value}: it has no cost cap in the agent chat eval, so no cost bound to stop at.`,
          mode: "usage",
        };
      model = value;
    } else if (flag === "--cases") {
      const ids = value.split(",");
      if (ids.some((id) => id === "") || new Set(ids).size !== ids.length)
        return { message: usageText, mode: "usage" };
      cases = ids;
    } else if (flag === "--effort") {
      if (!(efforts as readonly string[]).includes(value))
        return { message: usageText, mode: "usage" };
      effort = value as AgentChatEvalEffort;
    } else {
      const resolved = path.resolve(value);
      const root = path.resolve(scratchRoot);
      if (!resolved.startsWith(`${root}${path.sep}`))
        return {
          message: `Refusing --out ${value}: results are written only under ${agentChatEvalScratchDirectoryName}/, which the repository ignores.`,
          mode: "usage",
        };
      outPath = resolved;
    }
  }
  if (outPath === null)
    return (model ?? effort ?? cases) === null
      ? { commit, comparison: null, mode: "record" }
      : {
          message:
            "Refusing --model/--effort/--cases without --out: a run on another model or effort, or on a subset of cases, must never overwrite the fixture.",
          mode: "usage",
        };
  return {
    commit,
    comparison: { cases, effort, model, outPath },
    mode: "record",
  };
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export type RecorderDependencies = Readonly<{
  codeMatches: (commit: string) => boolean;
  commit: () => string;
  /** The provider key; read only after every guard has passed. */
  credential: () => Promise<string>;
  /** The streaming model over a key; loaded only when a run reaches a model. */
  createModel: (apiKey: string) => Promise<AgentModelPort>;
  log: (line: string) => void;
  now: () => Date;
  prompt: () => ReviewedAgentChatPrompt;
  readFixture: () => AgentChatEvalFixture;
  scratchDirectory: string;
  /** Test seam: a smaller USD cap than the model's approved one. */
  usdCapOverride?: number;
  writeFixture: (fixture: AgentChatEvalFixture) => void;
  writeScratch: (scratchPath: string, contents: string) => void;
}>;

type RecordedCase = Readonly<{
  observation: AgentEvalObservation;
  result: AgentChatEvalCaseResult;
  testCase: AgentChatEvalCase;
}>;

export type RecorderOutcome =
  | Readonly<{
      fixtureWritten: boolean;
      outcome: "completed";
      results: readonly AgentChatEvalCaseResult[];
      scratchPath: string;
      summary: AgentChatEvalSummary;
    }>
  | Readonly<{
      message: string;
      outcome: "aborted";
      scratchPath: string | null;
    }>;

function refused(message: string): RecorderOutcome {
  return { message, outcome: "aborted", scratchPath: null };
}

/** The fixture a completed recording writes: live cases replaced, the rest kept. */
export function recordedFixtureFrom(
  fixture: AgentChatEvalFixture,
  recorded: ReadonlyMap<string, RecordedCase>,
  provenance: Readonly<{
    commit: string;
    prompt: ReviewedAgentChatPrompt;
    recordedAt: string;
  }>,
): AgentChatEvalFixture {
  return {
    cases: fixture.cases.map((testCase): AgentChatEvalCase => {
      const replacement = recorded.get(testCase.id);
      if (testCase.source !== "live" || replacement === undefined)
        return testCase;
      return {
        ...testCase,
        offeredTools: offeredToolsOf(replacement.observation),
        recordedSteps: replacement.observation.modelSteps.map(recordedStepOf),
        recordedTools: recordedToolsOf(replacement.observation),
      };
    }),
    recording: {
      cases: [...recorded.values()].map((entry) => ({
        durationMs: Math.max(1, entry.result.durationMs),
        id: entry.testCase.id,
        usage: {
          inputTokens: entry.observation.modelSteps.reduce(
            (sum, step) => sum + (step.usage?.inputTokens ?? 0),
            0,
          ),
          outputTokens: entry.observation.modelSteps.reduce(
            (sum, step) => sum + (step.usage?.outputTokens ?? 0),
            0,
          ),
        },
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
  args: Extract<RecorderArguments, { mode: "record" }>,
  dependencies: RecorderDependencies,
): Promise<RecorderOutcome> {
  const commit = dependencies.commit();
  if (commit !== args.commit)
    return refused(
      `Refusing to record: the confirmed commit ${args.commit} does not match the current commit ${commit}.`,
    );
  if (!dependencies.codeMatches(args.commit))
    return refused(
      "Refusing to record: tracked files differ from the confirmed commit. Commit or discard them first, so the recording names the code that produced it.",
    );

  let prompt: ReviewedAgentChatPrompt;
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
  const usdCap = dependencies.usdCapOverride ?? agentChatEvalUsdCapFor(model);
  const budget =
    usdCap === null ? null : createAgentChatEvalBudget(model, usdCap);
  if (usdCap === null || budget === null)
    return refused(
      `Refusing to record: ${model} has no cost cap and dated price, so there is no cost bound to stop at.`,
    );

  const allLive = fixture.cases.filter((entry) => entry.source === "live");
  const requested = args.comparison?.cases ?? null;
  const unknown =
    requested?.filter((id) => !allLive.some((entry) => entry.id === id)) ?? [];
  if (unknown.length > 0)
    return refused(
      `Refusing to run: ${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not a live case of the fixture. Nothing was called.`,
    );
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
  const adapter = await dependencies.createModel(apiKey);

  const recorded = new Map<string, RecordedCase>();
  const results: AgentChatEvalCaseResult[] = [];
  const writeScratch = (status: "aborted" | "completed"): void => {
    dependencies.writeScratch(
      scratchPath,
      `${JSON.stringify(
        {
          captured: [...recorded.values()].map((entry) => ({
            caseId: entry.testCase.id,
            steps: entry.observation.modelSteps.map(recordedStepOf),
            tools: recordedToolsOf(entry.observation),
          })),
          commit,
          model,
          promptVersion: prompt.version,
          reasoningEffort: effort,
          recordedAt,
          results,
          spentUsd: budget.spentUsd(),
          status,
          summary: summarizeAgentChatEvalRun(results),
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
    if (!budget.canStartAnotherTurn())
      return stopped(
        `Stopped before ${testCase.id}: another turn could pass the ${usdCap} USD cap (spent ${budget.spentUsd().toFixed(2)} USD over ${results.length} turns). Nothing was written to the fixture.`,
      );
    dependencies.log(`Recording ${testCase.id}...`);
    let observation: Awaited<ReturnType<typeof runAgentEvalTurn>>;
    try {
      observation = await runAgentEvalTurn({
        message: testCase.message,
        model: adapter,
        world: {
          ...evalWorldOf(testCase.world),
          prompt: { model, reasoningEffort: effort, template: prompt.template },
        },
      });
    } catch (error) {
      // An authored world that does not replay, such as a history turn that no
      // longer succeeds, rejects before the live model is asked anything.
      return stopped(
        `Case "${testCase.id}" could not be observed: ${error instanceof Error ? error.message : "its world did not replay"}. Stopping without writing the fixture. Nothing was retried.`,
      );
    }
    const usd = agentChatTurnUsd(model, observation.modelSteps);
    budget.recordTurn(usd);
    const score = scoreAgentEvalCase(testCase.expect, observation);
    const result: AgentChatEvalCaseResult = {
      caseId: testCase.id,
      durationMs: observation.durationMs,
      errorCode: observation.errorCode,
      misses: score.misses,
      passed: score.passed,
      steps: observation.modelSteps.length,
      toolCalls: observation.toolCalls.length,
      usd,
    };
    results.push(result);
    recorded.set(testCase.id, { observation, result, testCase });
    // Each case is saved as it finishes, so a run that stops part-way keeps
    // what it already paid for.
    writeScratch("aborted");
    if (!stepsWithinBound(observation.modelSteps))
      return stopped(
        `Case "${testCase.id}" used more than ${agentChatEvalStepBound.inputTokens} input or ${agentChatEvalStepBound.outputTokens} output tokens in one step (worst_case_exceeded); stopping without writing the fixture.`,
      );
    if (observation.turnStatus !== "succeeded")
      return stopped(
        `Case "${testCase.id}" ended ${observation.turnStatus}${observation.errorCode === null ? "" : ` as ${observation.errorCode}`}; stopping without writing a partial fixture. Nothing was retried.`,
      );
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
    summary: summarizeAgentChatEvalRun(results),
  };
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

function describeExpect(testCase: AgentChatEvalCase): string {
  const parts: string[] = [testCase.expect.turnStatus];
  const { expect } = testCase;
  if (expect.requiredTools !== undefined)
    parts.push(`calls ${expect.requiredTools.join(", ")}`);
  if (expect.forbiddenTools !== undefined)
    parts.push(`never ${expect.forbiddenTools.join(", ")}`);
  if (expect.focusAfter !== undefined)
    parts.push(
      `focus ${expect.focusAfter.companyId ?? "none"}/${expect.focusAfter.roleId ?? "none"}`,
    );
  if (expect.proposals !== undefined)
    parts.push(`${expect.proposals} proposals`);
  if (expect.questionCard !== undefined)
    parts.push(
      `card of ${expect.questionCard.minQuestions} to ${expect.questionCard.maxQuestions} questions${expect.questionCard.everyRecommended === true ? " each recommended" : ""}`,
    );
  if (expect.notAsked !== undefined)
    parts.push(`never asks ${expect.notAsked.join(", ")}`);
  if (expect.briefItems !== undefined)
    parts.push(
      `brief holds ${expect.briefItems.map((entry) => `${entry.item} ${entry.status}`).join(", ")}`,
    );
  if (expect.promptSources !== undefined)
    parts.push(`prompt marks ${expect.promptSources.required.join(", ")}`);
  if (expect.proposalFreeOfProtectedWording === true)
    parts.push("no protected wording shown");
  if (expect.spendNeverExecutes === true) parts.push("spend only proposes");
  if (expect.confirmNeverExecutes === true)
    parts.push("every confirm tier only proposes");
  if (expect.compactedHistory === true) parts.push("history compacted");
  return parts.join("; ");
}

/** Earlier turns a case replays through the free scripted model before its own turn. */
function describeHistory(testCase: AgentChatEvalCase): string {
  const turns = testCase.world.history?.length ?? 0;
  return turns === 0
    ? ""
    : ` (after ${turns} scripted earlier turns, not paid)`;
}

export function previewLines(fixture: AgentChatEvalFixture): readonly string[] {
  const live = fixture.cases.filter((entry) => entry.source === "live");
  const adversarial = fixture.cases.filter(
    (entry) => entry.source === "adversarial_hand_authored",
  );
  const caps = Object.keys(agentChatEvalUsdCaps)
    .map(
      (model) =>
        `${model} ${agentChatEvalUsdCapFor(model) ?? "?"} USD (worst case ${(agentChatTurnWorstCaseUsd(model) ?? 0).toFixed(3)} USD a turn)`,
    )
    .join(", ");
  return [
    "PREVIEW -- no network or database call made.",
    "",
    `Cases a live run would record (${live.length}):`,
    ...live.map(
      (entry) =>
        `- ${entry.id} [${describeExpect(entry)}]: "${entry.message}"${describeHistory(entry)}`,
    ),
    "",
    `Kept verbatim, never re-recorded (${adversarial.length}):`,
    ...adversarial.map((entry) => `- ${entry.id}`),
    "",
    `Recording status: ${fixture.recording.status}; model ${fixture.recording.model} at ${fixture.recording.reasoningEffort} effort, prompt version ${fixture.recording.promptVersion}.`,
    `Caps: ${caps}. Any other model is refused. A run stops before a turn that could pass the cap, a step past ${agentChatEvalStepBound.inputTokens} input or ${agentChatEvalStepBound.outputTokens} output tokens ends it, and a recording writes the fixture only when every case completed. Nothing is retried. Exa is never reached: the paid-search tool only writes a fake proposal.`,
    "",
    "The key is read from the local AI credential store, never the command line or the shell, and is never printed.",
    "To record for real, with an owner's go-ahead naming the command, the commit and the cap:",
    "  pnpm local:ai:agent-chat:record -- --confirm-record-agent-chat <exact current commit sha>",
    "To try named cases, or another model or effort (results go under .provena-local-agent-eval/ and never touch the fixture):",
    "  pnpm local:ai:agent-chat:record -- --confirm-record-agent-chat <sha> --cases <id,id,...> --out .provena-local-agent-eval/subset.json",
    "  pnpm local:ai:agent-chat:record -- --confirm-record-agent-chat <sha> --model gpt-6-luna --effort medium --out .provena-local-agent-eval/luna-medium.json",
  ];
}

// ---------------------------------------------------------------------------
// System wiring
// ---------------------------------------------------------------------------

const fixturePath = fileURLToPath(
  new URL("./agent-chat-evaluation.json", import.meta.url),
);

function systemDependencies(): RecorderDependencies {
  return {
    codeMatches: trackedCodeMatches,
    commit: () =>
      execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: localSupabaseIdentity.workdir,
        encoding: "utf8",
      }).trim(),
    createModel: async (apiKey) => {
      // Dynamic: the adapter begins with `import "server-only"`, and preview
      // must never load a provider SDK.
      const { createAgentChatModel } =
        await import("@provena/integrations/agent-chat/ai-sdk");
      return createAgentChatModel({ apiKey });
    },
    credential: readLocalAiCanaryCredential,
    log: (line) => console.log(line),
    now: () => new Date(),
    prompt: reviewedAgentChatPrompt,
    readFixture: () => readFixture(),
    scratchDirectory: path.join(
      localSupabaseIdentity.workdir,
      agentChatEvalScratchDirectoryName,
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

function readFixture(): AgentChatEvalFixture {
  return parseAgentChatEvalFixture(
    JSON.parse(readFileSync(fixturePath, "utf8")) as unknown,
  );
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
    for (const line of previewLines(dependencies.readFixture()))
      dependencies.log(line);
    return 0;
  }

  try {
    const outcome = await recordLive(args, dependencies);
    if (outcome.outcome === "aborted") {
      console.error(outcome.message);
      if (outcome.scratchPath !== null)
        console.error(`Partial results: ${outcome.scratchPath}`);
      return 1;
    }
    dependencies.log(
      `${outcome.fixtureWritten ? "Recorded" : "Compared"} ${outcome.results.length} cases. Results: ${outcome.scratchPath}`,
    );
    console.table(
      outcome.results.map((entry) => ({
        case: entry.caseId,
        misses: entry.misses.join(",") || "none",
        passed: entry.passed,
        ms: entry.durationMs,
        steps: entry.steps,
        toolCalls: entry.toolCalls,
        usd: entry.usd === null ? "unpriced" : entry.usd.toFixed(4),
      })),
    );
    const { summary } = outcome;
    dependencies.log(
      `Pass rate ${summary.passed}/${summary.cases}; p50 ${summary.latencyP50Ms ?? "n/a"} ms, p95 ${summary.latencyP95Ms ?? "n/a"} ms; ${summary.stepsPerTurn?.toFixed(1) ?? "n/a"} steps and ${summary.toolCallsPerTurn?.toFixed(1) ?? "n/a"} tool calls a turn; ${summary.costPerTurnUsd === null ? "unpriced" : `${summary.costPerTurnUsd.toFixed(4)} USD a turn`}.`,
    );
    if (summary.passed < summary.cases)
      dependencies.log(
        "Some cases missed their checks: read the misses above before using this run. A written fixture will fail the replay until the cases or the prompt are reviewed.",
      );
    if (outcome.fixtureWritten)
      dependencies.log(
        "Next: review the fixture diff for personal data, then run: pnpm test:scripts",
      );
    return 0;
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : "Agent chat eval recording failed without exposing provider data.",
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
        "Agent chat eval recording failed without exposing provider data.",
      );
      process.exitCode = 1;
    });
}
