import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  readRecentTurnComponents,
  type SourcingChatTurnClaim,
  type SourcingChatTurnEnvelopeCompletion,
} from "@provena/application";
import type { SourcingChatResolvedAnswer } from "@provena/contracts";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import { readLocalAiCanaryCredential } from "./ai-account-canary-system.js";
import {
  createExaSpendLedger,
  defaultExaSessionCapMicroUsd,
  exaBudgetExhaustedCode,
  extractExaCapUsdFlag,
  formatExaUsd,
  type ExaSpendLedger,
} from "./exa-spend-ledger.js";
import {
  openAiModelPrices,
  type PricedOpenAiModel,
} from "./openai-model-prices.js";
import { sourcingChatTurnSchemaVersion } from "./sourcing-canary-core.js";
import { trackedCodeMatches } from "./sourcing-canary-system.js";
import { systemSourcingCanaryProviders } from "./sourcing-canary.js";
import {
  fixtureRoundsOf,
  recordedToolRoundsFromWire,
  toolsUsedByRounds,
  webSearchCallStatuses,
  type CapturedToolRound,
} from "./sourcing-chat-eval-capture.js";
import {
  createEvalRunBudget,
  describeAcceptedKinds,
  evalTurnUsd,
  evalUsdCapFor,
  observedKindOf,
  scoreEvalCase,
  summarizeEvalRun,
  type EvalExpect,
  type EvalRunCaseResult,
  type EvalRunSummary,
} from "./sourcing-chat-eval-core.js";
import {
  runInstrumentedTurn,
  type CanaryTurnThread,
  type SourcingChatWireExchange,
  type SourcingTurnProviders,
} from "./sourcing-turn-harness.js";

/**
 * PRO-254, extended by S7 (PRO-306) and retargeted to Exa by PRO-490. A
 * guarded, preview-by-default recorder for the sourcing chat evaluation
 * fixture. Live, it runs every `live` case of `sourcing-chat-evaluation.json`
 * once through the real production path -- the real OpenAI adapter, the real
 * Exa company lookup, the active prompt row (v24) and `runSourcingChatTurn`
 * itself -- and writes back each case's actual model envelope, the
 * `company_lookup` rounds it made and what each answered, its duration and its
 * usage, plus the provenance of the run: the model and reasoning effort, the
 * prompt version and template hash and the exact commit. A case labelled
 * `adversarial_hand_authored` is one no live run can be made to meet (a
 * refusal path, a hostile tool result) and is kept verbatim.
 *
 * Preview mode (the default, `pnpm local:ai:sourcing-chat:record`) makes no
 * network or database call: it only prints the cases and their expectations.
 * Live mode requires the exact current commit as an explicit
 * `--confirm-record-sourcing-chat <commit>` token on a tree whose tracked code
 * matches it, so a stale or dirty checkout is refused rather than silently
 * recorded, and reads the OpenAI key only from `readLocalAiCanaryCredential` --
 * never an ambient environment variable -- and the Exa key from
 * `EXA_API_KEY` through `@provena/config/exa-probe`. This script is never
 * invoked by CI.
 *
 * A comparison run adds `--model <id> --effort <level> --out <path>`: the same
 * turns on another model or effort, written only to a gitignored scratch path
 * and never to the fixture. Both modes hold an Exa dollar ledger (five dollars
 * a session, changed only by `--exa-cap-usd <dollars>`) and a USD tally. A
 * lookup the ledger cannot cover is refused and recorded as
 * `exa_budget_exhausted`, which stops the run at that case; the run also stops
 * before a turn that could pass the OpenAI USD cap; a recording writes the
 * fixture only when every live case completed. A recording tries a turn once
 * more when it failed on the provider's side or its answer was refused as
 * invalid output; a stopped run cannot be resumed. A comparison run may add
 * `--cases <id,id,...>` to run only the named live cases, in fixture order, so
 * a few new cases can be tried on their own ledger before a full recording.
 * That subset run, on the prompt row's own model and effort, keeps the captured
 * answers in its scratch file; a run on another model or effort never does.
 *
 * Only `company_lookup` rounds reach the fixture. A hosted `web_search` round
 * stays in the scratch run file and in `toolsUsed`: the fixture's strict schema
 * cannot replay one.
 */

// ---------------------------------------------------------------------------
// Fixture shape (the parts the recorder reads and writes)
// ---------------------------------------------------------------------------

type SourceLine = Readonly<{ ordinal: number; section: string; text: string }>;

export interface FixtureCase {
  readonly answers: readonly SourcingChatResolvedAnswer[] | null;
  readonly companyBrainItems: readonly SourceLine[];
  readonly companyName: string;
  readonly currentPersona: Readonly<{
    promptText: string;
    spec: unknown;
  }> | null;
  readonly expect: EvalExpect;
  readonly id: string;
  readonly jobDescription: string | null;
  readonly newMessage: string;
  readonly recentTurns: readonly Readonly<{
    agentReply: string;
    answers: readonly unknown[] | null;
    components?: readonly unknown[] | null;
    memberMessage: string;
    questions: readonly unknown[] | null;
  }>[];
  readonly recordedOutput: unknown;
  readonly recordedRepairOutput?: unknown;
  readonly recordedToolRounds: readonly unknown[];
  readonly roleBrainItems: readonly SourceLine[];
  readonly roleTitle: string;
  readonly source: "adversarial_hand_authored" | "live";
}

export type ReasoningEffort = "high" | "low" | "medium" | "minimal";

export interface FixtureRecording {
  readonly cases?: readonly Readonly<{
    durationMs: number;
    id: string;
    usage: Readonly<{ inputTokens: number; outputTokens: number }>;
  }>[];
  readonly commit?: string;
  readonly model?: string;
  readonly promptVersion?: number;
  readonly reasoningEffort?: ReasoningEffort;
  readonly recordedAt?: string;
  readonly status: "provisional_hand_authored" | "recorded";
  readonly templateHash?: string;
}

export interface Fixture {
  readonly cases: readonly FixtureCase[];
  readonly recording: FixtureRecording;
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

const efforts: readonly ReasoningEffort[] = [
  "high",
  "low",
  "medium",
  "minimal",
];

/** Where a comparison run's results may be written: a directory the
 * repository ignores, so a scratch result is never staged by accident. */
export const evalScratchDirectoryName = ".provena-local-sourcing-eval";

export type RecorderArguments =
  | Readonly<{ mode: "preview" }>
  | Readonly<{
      commit: string;
      /** Set for a comparison run: the fixture is never touched. */
      comparison: Readonly<{
        /** The live case ids to run, or null for every live case. */
        cases: readonly string[] | null;
        effort: ReasoningEffort | null;
        model: PricedOpenAiModel | null;
        outPath: string;
      }> | null;
      /** The explicit `--exa-cap-usd` in micro-dollars, or null for the
       * five-dollar default. */
      exaCapMicroUsd: number | null;
      mode: "record";
    }>
  | Readonly<{ message: string; mode: "usage" }>;

const usageText =
  "Usage: pnpm local:ai:sourcing-chat:record [-- preview | --confirm-record-sourcing-chat <exact current commit sha> [--model <id> --effort <level> --cases <id,id,...> --out <path under .provena-local-sourcing-eval>] [--exa-cap-usd <dollars>]]";

export function parseRecorderArguments(
  argv: readonly string[],
  scratchRoot: string,
): RecorderArguments {
  const withoutSeparator = argv[0] === "--" ? argv.slice(1) : argv;
  // The only way to change the Exa session cap is this flag; a malformed one is
  // refused rather than defaulted.
  const capFlag = extractExaCapUsdFlag(withoutSeparator);
  if (!capFlag.ok) return { message: capFlag.message, mode: "usage" };
  const arguments_ = capFlag.args;
  const exaCapMicroUsd = capFlag.capMicroUsd;
  if (
    arguments_.length === 0 ||
    (arguments_.length === 1 && arguments_[0] === "preview")
  ) {
    return { mode: "preview" };
  }
  if (
    arguments_[0] !== "--confirm-record-sourcing-chat" ||
    arguments_[1] === undefined ||
    arguments_[1].startsWith("--")
  ) {
    return { message: usageText, mode: "usage" };
  }
  const commit = arguments_[1];

  let model: PricedOpenAiModel | null = null;
  let effort: ReasoningEffort | null = null;
  let outPath: string | null = null;
  let cases: readonly string[] | null = null;
  const rest = arguments_.slice(2);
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
    ) {
      return { message: usageText, mode: "usage" };
    }
    seen.add(flag);
    if (flag === "--model") {
      if (!Object.hasOwn(openAiModelPrices, value)) {
        return {
          message: `Refusing --model ${value}: no dated price, so no cost bound to stop at.`,
          mode: "usage",
        };
      }
      model = value as PricedOpenAiModel;
    } else if (flag === "--cases") {
      const ids = value.split(",");
      if (ids.some((id) => id === "") || new Set(ids).size !== ids.length) {
        return { message: usageText, mode: "usage" };
      }
      cases = ids;
    } else if (flag === "--effort") {
      if (!efforts.includes(value as ReasoningEffort)) {
        return { message: usageText, mode: "usage" };
      }
      effort = value as ReasoningEffort;
    } else {
      const resolved = path.resolve(value);
      const root = path.resolve(scratchRoot);
      if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
        return {
          message: `Refusing --out ${value}: comparison results are written only under ${evalScratchDirectoryName}/, which the repository ignores.`,
          mode: "usage",
        };
      }
      outPath = resolved;
    }
  }
  if (outPath === null) {
    return (model ?? effort ?? cases) === null
      ? { commit, comparison: null, exaCapMicroUsd, mode: "record" }
      : {
          message:
            "Refusing --model/--effort/--cases without --out: a run on another model or effort, or on a subset of cases, must never overwrite the fixture.",
          mode: "usage",
        };
  }
  return {
    commit,
    comparison: { cases, effort, model, outPath },
    exaCapMicroUsd,
    mode: "record",
  };
}

// ---------------------------------------------------------------------------
// One case
// ---------------------------------------------------------------------------

export interface RecorderPromptRow {
  readonly id: string;
  readonly model: string;
  readonly outputSchema: unknown;
  readonly promptTemplate: string;
  readonly reasoningEffort: ReasoningEffort | null;
  readonly templateHash: string;
  readonly version: number;
}

function claimForCase(
  testCase: FixtureCase,
  prompt: RecorderPromptRow,
  model: string,
  effort: ReasoningEffort,
): SourcingChatTurnClaim {
  const persona = testCase.currentPersona;
  return Object.freeze({
    aiRunId: randomUUID(),
    answers: testCase.answers,
    baseEstimate: null,
    baseSpec: persona?.spec ?? null,
    baseVersionEstimated: false,
    baseVersionId: persona === null ? null : randomUUID(),
    claimToken: randomUUID(),
    companyId: randomUUID(),
    companyName: testCase.companyName,
    jobId: randomUUID(),
    kind: "message",
    memberMessage: testCase.newMessage,
    model,
    outputSchema: prompt.outputSchema,
    promptTemplate: prompt.promptTemplate,
    promptVersionId: prompt.id,
    reasoningEffort: effort,
    recentTurns: Object.freeze(
      testCase.recentTurns.map(({ components, ...turn }) => {
        const shown = readRecentTurnComponents(components);
        return Object.freeze({
          ...turn,
          ...(shown === null ? {} : { components: shown }),
        });
      }),
    ) as SourcingChatTurnClaim["recentTurns"],
    roleId: randomUUID(),
    roleTitle: testCase.roleTitle,
    schemaVersion: sourcingChatTurnSchemaVersion,
    sources: Object.freeze([
      ...testCase.roleBrainItems.map((item) => ({
        kind: "role_brain" as const,
        ...item,
      })),
      ...testCase.companyBrainItems.map((item) => ({
        kind: "company_brain" as const,
        ...item,
      })),
    ]),
    strategyId: persona === null ? null : randomUUID(),
    turnId: randomUUID(),
  });
}

/** What the thread carries into the case's turn: the pasted job description
 * and, for a follow-up, the persona's text and plan. */
function threadForCase(testCase: FixtureCase): CanaryTurnThread {
  const persona = testCase.currentPersona;
  const plan = (persona?.spec as { queryPlan?: unknown } | null | undefined)
    ?.queryPlan;
  return Object.freeze({
    jobDescriptionText: testCase.jobDescription,
    promptText: persona?.promptText ?? null,
    queryPlan:
      typeof plan === "object" && plan !== null
        ? (plan as Readonly<Record<string, unknown>>)
        : null,
  });
}

/** The model's own final envelope, read from the last exchange's text: what
 * the replay sender must send back, not the post-processed stored turn. A turn
 * that spent its repair round ends on the repair's answer -- the one the
 * application accepted -- so the replay sends it as the final answer and needs
 * no repair of its own. */
function finalEnvelope(
  exchanges: readonly SourcingChatWireExchange[],
): unknown | null {
  const last = exchanges.at(-1)?.response;
  if (typeof last !== "object" || last === null) return null;
  const text = (last as Record<string, unknown>)["output_text"];
  if (typeof text !== "string") return null;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (
      typeof parsed["kind"] !== "string" ||
      typeof parsed["reply"] !== "string"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** How many questions a completed turn asked, or null. */
function questionCountOf(
  completion: SourcingChatTurnEnvelopeCompletion | undefined,
): number | null {
  return completion?.turnIntent === "clarify"
    ? (completion.questions?.length ?? null)
    : null;
}

export interface RecordedCase {
  readonly caseId: string;
  /** The completed turn's own command, undefined when it did not complete. */
  readonly completion: SourcingChatTurnEnvelopeCompletion | undefined;
  readonly errorCategory: string | null;
  /** Whether the session ledger refused a lookup during this turn. */
  readonly exaBudgetExhausted: boolean;
  readonly output: unknown | null;
  readonly result: EvalRunCaseResult;
  readonly rounds: readonly CapturedToolRound[];
}

async function recordOneCase(
  testCase: FixtureCase,
  options: Readonly<{
    apiKeys: Readonly<{ exa: string; openAi: string }>;
    effort: ReasoningEffort;
    ledger: ExaSpendLedger;
    model: string;
    prompt: RecorderPromptRow;
    providers: SourcingTurnProviders;
  }>,
): Promise<RecordedCase> {
  const exchanges: SourcingChatWireExchange[] = [];
  // What each lookup the provider answered cost, in the order made: the wire
  // carries the answer, not the price.
  const lookupCosts: (number | null)[] = [];

  const startedAt = Date.now();
  const execution = await runInstrumentedTurn({
    claim: claimForCase(
      testCase,
      options.prompt,
      options.model,
      options.effort,
    ),
    exaApiKey: options.apiKeys.exa,
    ledger: options.ledger,
    openAiApiKey: options.apiKeys.openAi,
    providers: options.providers,
    taps: {
      onLookup: (outcome) => {
        if (outcome.outcome === "accepted") {
          lookupCosts.push(outcome.metadata.costMicroUsd);
        }
      },
      onWire: (exchange) => {
        exchanges.push(exchange);
      },
    },
    thread: threadForCase(testCase),
  });
  const durationMs = Date.now() - startedAt;

  const rounds = recordedToolRoundsFromWire(exchanges, { lookupCosts });
  const output = finalEnvelope(exchanges);
  // A lookup the session ledger refused is a budget failure whatever the turn
  // did next: the model went on without it, so the answer is not the one an
  // unconstrained run would give and must not be recorded as one.
  const exaBudgetExhausted = execution.exaRefusalCount > 0;
  const errorCategory = exaBudgetExhausted
    ? "credits"
    : execution.errorCategory;
  const observedKind = observedKindOf(execution.completion, errorCategory);
  const searchStatuses = webSearchCallStatuses(exchanges);
  const toolsUsed = [
    ...new Set([
      ...toolsUsedByRounds(rounds),
      ...Object.keys(execution.toolCounts).filter(
        (tool) => (execution.toolCounts[tool] ?? 0) > 0,
      ),
    ]),
  ];
  return Object.freeze({
    caseId: testCase.id,
    completion: execution.completion,
    errorCategory,
    exaBudgetExhausted,
    output,
    result: Object.freeze({
      caseId: testCase.id,
      durationMs,
      errorCategory,
      errorCode: exaBudgetExhausted
        ? exaBudgetExhaustedCode
        : execution.errorCode,
      exaCostMicroUsd: execution.exaCostMicroUsd,
      ...(errorCategory === null
        ? {}
        : {
            failureIssues: execution.failureIssues,
            failureReason: execution.failureReason,
            ungroundedCompanyIdCount: execution.ungroundedCompanyIdCount,
            webSearchCallStatuses: searchStatuses,
          }),
      // A turn goes on past a search the provider did not finish, so a
      // completed turn keeps the statuses only when one did not.
      ...(errorCategory === null &&
      searchStatuses.some((status) => !status.endsWith(":completed"))
        ? { webSearchCallStatuses: searchStatuses }
        : {}),
      expect: testCase.expect,
      observedKind,
      proposalPresent:
        execution.completion === undefined
          ? null
          : execution.completion.spec !== null,
      questionCount: questionCountOf(execution.completion),
      toolsUsed,
      usage: Object.freeze({
        inputTokens: execution.inputTokens,
        outputTokens: execution.outputTokens,
        reported: execution.usageReported,
        webSearches: execution.toolCounts["web_search"] ?? 0,
      }),
    }),
    rounds,
  });
}

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

export interface RecorderDependencies {
  readonly codeMatches: (commit: string) => boolean;
  readonly commit: () => string;
  readonly credentials: () => Promise<
    Readonly<{ exaApiKey: string; openAiApiKey: string }>
  >;
  readonly log: (line: string) => void;
  readonly now: () => Date;
  readonly providers: SourcingTurnProviders;
  readonly readFixture: () => Fixture;
  readonly readPrompt: () => Promise<RecorderPromptRow>;
  readonly scratchDirectory: string;
  /** Test seam: a smaller USD cap than the model's approved one. */
  readonly usdCapOverride?: number;
  readonly writeFixture: (fixture: Fixture) => void;
  readonly writeScratch: (scratchPath: string, contents: string) => void;
}

export interface EvalRunReport {
  readonly cases: readonly Readonly<{
    caseId: string;
    kindMet: boolean;
    passed: boolean;
    proposalMet: boolean;
    questionCountMet: boolean;
    toolsMet: boolean;
  }>[];
  readonly commit: string;
  /** The Exa session cap the run held, in dollars. */
  readonly exaUsdCap: number;
  readonly model: string;
  readonly promptVersion: number;
  readonly reasoningEffort: ReasoningEffort;
  readonly recordedAt: string;
  /** First attempts a recording discarded after a provider-side failure or a
   * refused answer and tried once more; their spend is in the ledger and the
   * USD tally, not in `results`. */
  readonly retried: readonly EvalRunCaseResult[];
  readonly results: readonly EvalRunCaseResult[];
  readonly status: "aborted" | "completed";
  readonly summary: EvalRunSummary;
  readonly templateHash: string;
  readonly usdCap: number;
}

export type RecorderOutcome =
  | Readonly<{
      fixtureWritten: boolean;
      outcome: "completed";
      report: EvalRunReport;
      scratchPath: string;
    }>
  | Readonly<{
      message: string;
      outcome: "aborted";
      scratchPath: string | null;
    }>;

/** The fixture a completed recording writes: every live case's output and
 * `company_lookup` rounds replaced, every adversarial case kept, and the run's provenance. */
export function recordedFixtureFrom(
  fixture: Fixture,
  recorded: ReadonlyMap<string, RecordedCase>,
  provenance: Readonly<{
    commit: string;
    model: string;
    promptVersion: number;
    reasoningEffort: ReasoningEffort;
    recordedAt: string;
    templateHash: string;
  }>,
): Fixture {
  const cases = fixture.cases.map((testCase): FixtureCase => {
    const replacement = recorded.get(testCase.id);
    if (testCase.source !== "live" || replacement === undefined) {
      return testCase;
    }
    // A live recording replaces the rounds and any repair answer outright: a
    // case the model now answers with no tool must not keep the hand-authored
    // rounds it used to. Only `company_lookup` rounds belong in the fixture,
    // and the wire index that merges parallel calls is not one of its fields.
    const {
      recordedRepairOutput: _repair,
      recordedToolRounds: _rounds,
      ...kept
    } = testCase;
    void _repair;
    void _rounds;
    return {
      ...kept,
      recordedOutput: replacement.output ?? testCase.recordedOutput,
      recordedToolRounds: fixtureRoundsOf(replacement.rounds),
    };
  });
  return {
    cases,
    recording: {
      cases: [...recorded.values()].map((entry) => ({
        durationMs: Math.max(1, entry.result.durationMs),
        id: entry.caseId,
        usage: {
          inputTokens: entry.result.usage.inputTokens,
          outputTokens: entry.result.usage.outputTokens,
        },
      })),
      commit: provenance.commit,
      model: provenance.model,
      promptVersion: provenance.promptVersion,
      reasoningEffort: provenance.reasoningEffort,
      recordedAt: provenance.recordedAt,
      status: "recorded",
      templateHash: provenance.templateHash,
    },
  };
}

/** Failures a recording tries once more on the same ledger and cache. The
 * first three are provider-side, and the production worker retries them under
 * a fresh claim. `invalid_output` is terminal in production; a recording
 * retries it because one refused answer would otherwise cost the whole run,
 * and it keeps the refused attempt with its closed failure detail in
 * `retried`, so the retry is reported and never hidden. A provider refusal,
 * exhausted credits and missing configuration are never retried. */
const retriedErrorCategories: ReadonlySet<string> = new Set([
  "invalid_output",
  "provider_failure",
  "rate_limit",
  "timeout",
]);

/** One content-free line for a failed turn: the closed reason, the schema
 * paths and codes of its issues, a count of ungrounded company ids and the
 * status of each hosted search call. */
function logFailureDetail(
  log: (line: string) => void,
  result: EvalRunCaseResult,
): void {
  if (result.errorCategory === null) return;
  const issues = (result.failureIssues ?? [])
    .map((issue) => `${issue.path}:${issue.code}`)
    .join(",");
  log(
    `Failure detail: reason=${result.failureReason ?? result.errorCode ?? "none"} issues=${issues === "" ? "none" : issues} ungroundedCompanyIds=${result.ungroundedCompanyIdCount ?? 0} webSearchCalls=${(result.webSearchCallStatuses ?? []).join(",") || "none"}`,
  );
}

/** One content-free line for a completed turn that carried a hosted search the
 * provider did not finish (PRO-322): the turn went on, and this is the only
 * place the run shows it. */
function logUnfinishedSearch(
  log: (line: string) => void,
  result: EvalRunCaseResult,
): void {
  if (result.errorCategory !== null) return;
  if (result.webSearchCallStatuses === undefined) return;
  log(
    `Hosted search not completed in ${result.caseId}; the turn went on: webSearchCalls=${result.webSearchCallStatuses.join(",")}`,
  );
}

export async function recordLive(
  args: Extract<RecorderArguments, { mode: "record" }>,
  dependencies: RecorderDependencies,
): Promise<RecorderOutcome> {
  const commit = dependencies.commit();
  if (commit !== args.commit) {
    return {
      message: `Refusing to record: the confirmed commit ${args.commit} does not match the current commit ${commit}.`,
      outcome: "aborted",
      scratchPath: null,
    };
  }
  if (!dependencies.codeMatches(args.commit)) {
    return {
      message:
        "Refusing to record: tracked files differ from the confirmed commit. Commit or discard them first, so the recording names the code that produced it.",
      outcome: "aborted",
      scratchPath: null,
    };
  }

  const fixture = dependencies.readFixture();
  const prompt = await dependencies.readPrompt();
  const model = args.comparison?.model ?? prompt.model;
  // The adapter falls back to `low` for a prompt row with no stored effort;
  // record the effort the request actually carried.
  const effort = args.comparison?.effort ?? prompt.reasoningEffort ?? "low";
  const usdCap = dependencies.usdCapOverride ?? evalUsdCapFor(model);
  const budget = usdCap === null ? null : createEvalRunBudget(model, usdCap);
  if (usdCap === null || budget === null) {
    return {
      message: `Refusing to record: ${model} has no dated price, so there is no cost bound to stop at.`,
      outcome: "aborted",
      scratchPath: null,
    };
  }

  const recordedAt = dependencies.now().toISOString();
  const scratchPath =
    args.comparison?.outPath ??
    path.join(
      dependencies.scratchDirectory,
      `record-${recordedAt.replaceAll(/[:.]/gu, "-")}.json`,
    );
  const keys = await dependencies.credentials();
  // One Exa ledger for the whole session, however many cases it runs.
  const ledger = createExaSpendLedger(
    args.exaCapMicroUsd ?? defaultExaSessionCapMicroUsd,
  );

  const allLiveCases = fixture.cases.filter((entry) => entry.source === "live");
  const requestedCases = args.comparison?.cases ?? null;
  const unknownCases =
    requestedCases?.filter(
      (id) => !allLiveCases.some((entry) => entry.id === id),
    ) ?? [];
  if (unknownCases.length > 0) {
    return {
      message: `Refusing to run: ${unknownCases.join(", ")} ${unknownCases.length === 1 ? "is" : "are"} not a live case of the fixture. Nothing was called.`,
      outcome: "aborted",
      scratchPath: null,
    };
  }
  const liveCases =
    requestedCases === null
      ? allLiveCases
      : allLiveCases.filter((entry) => requestedCases.includes(entry.id));
  const recorded = new Map<string, RecordedCase>();
  const results: EvalRunCaseResult[] = [];
  const retried: EvalRunCaseResult[] = [];

  const reportOf = (status: EvalRunReport["status"]): EvalRunReport => {
    const scores = results.map((result) => ({
      caseId: result.caseId,
      ...scoreEvalCase(result),
    }));
    return {
      cases: scores,
      commit,
      exaUsdCap: ledger.capMicroUsd / 1_000_000,
      model,
      promptVersion: prompt.version,
      reasoningEffort: effort,
      recordedAt,
      retried,
      results,
      status,
      summary: summarizeEvalRun(model, results),
      templateHash: prompt.templateHash,
      usdCap,
    };
  };
  // A named-case run on the prompt row's own model is a rehearsal of the
  // recording, so it keeps what the model answered; a run on another model or
  // effort is measurement only.
  const keepsCaptured =
    args.comparison === null ||
    (args.comparison.cases !== null &&
      args.comparison.model === null &&
      args.comparison.effort === null);
  const writeScratch = (status: EvalRunReport["status"]): void => {
    dependencies.writeScratch(
      scratchPath,
      `${JSON.stringify(
        {
          ...reportOf(status),
          // A recording keeps the captured outputs beside the metadata so a
          // run that stops part-way does not lose what it already paid for. A
          // comparison on another model or effort never does: it is
          // measurement, not content.
          ...(keepsCaptured
            ? {
                captured: [...recorded.values()].map((entry) => ({
                  caseId: entry.caseId,
                  output: entry.output,
                  rounds: entry.rounds,
                })),
              }
            : {}),
        },
        null,
        2,
      )}\n`,
    );
  };

  for (const testCase of liveCases) {
    if (!budget.canStartAnotherTurn()) {
      writeScratch("aborted");
      return {
        message: `Stopped before ${testCase.id}: another turn could pass the ${usdCap} USD cap (spent ${budget.spentUsd().toFixed(2)} USD over ${results.length} turns). Nothing was written to the fixture.`,
        outcome: "aborted",
        scratchPath,
      };
    }
    dependencies.log(`Recording ${testCase.id}...`);
    const caseOptions = {
      apiKeys: { exa: keys.exaApiKey, openAi: keys.openAiApiKey },
      effort,
      ledger,
      model,
      prompt,
      providers: dependencies.providers,
    };
    let entry = await recordOneCase(testCase, caseOptions);
    budget.recordTurn(
      evalTurnUsd(model, entry.result.usage, entry.result.usage.webSearches),
    );
    logFailureDetail(dependencies.log, entry.result);
    logUnfinishedSearch(dependencies.log, entry.result);
    // A provider-side failure says nothing about the answer, and one refused
    // answer is not yet a finding. A recording tries the turn once more on the
    // same ledger and cache; a comparison or named-case run never does, because
    // a failed turn is the finding it measures.
    if (
      args.comparison === null &&
      entry.errorCategory !== null &&
      retriedErrorCategories.has(entry.errorCategory) &&
      budget.canStartAnotherTurn()
    ) {
      retried.push(entry.result);
      dependencies.log(
        `Retrying ${testCase.id} once after ${entry.errorCategory}.`,
      );
      entry = await recordOneCase(testCase, caseOptions);
      budget.recordTurn(
        evalTurnUsd(model, entry.result.usage, entry.result.usage.webSearches),
      );
      logFailureDetail(dependencies.log, entry.result);
      logUnfinishedSearch(dependencies.log, entry.result);
    }
    results.push(entry.result);
    recorded.set(testCase.id, entry);
    writeScratch("aborted");
    if (entry.exaBudgetExhausted) {
      dependencies.log(
        `Failure detail: reason=${exaBudgetExhaustedCode} spent=${formatExaUsd(ledger.spentMicroUsd())} cap=${formatExaUsd(ledger.capMicroUsd)}`,
      );
      return {
        message: `Stopped at ${testCase.id}: the Exa session cap of ${formatExaUsd(ledger.capMicroUsd)} was reached (${exaBudgetExhaustedCode}) after ${formatExaUsd(ledger.spentMicroUsd())}, so no further call was made. Nothing was written to the fixture.`,
        outcome: "aborted" as const,
        scratchPath,
      };
    }

    // A recording fails closed: one turn that did not complete would leave a
    // fixture half live and half hand-authored. A comparison keeps going,
    // because a failed turn is exactly the finding it is measuring.
    if (args.comparison === null && entry.errorCategory !== null) {
      return {
        message: `Case "${testCase.id}" failed as ${entry.errorCategory}; aborting the recording without writing a partial fixture.`,
        outcome: "aborted",
        scratchPath,
      };
    }
    if (args.comparison === null && entry.output === null) {
      return {
        message: `Case "${testCase.id}" completed but its raw model output could not be read back; aborting without writing a partial fixture.`,
        outcome: "aborted",
        scratchPath,
      };
    }
  }

  writeScratch("completed");
  const report = reportOf("completed");
  let fixtureWritten = false;
  if (args.comparison === null) {
    dependencies.writeFixture(
      recordedFixtureFrom(fixture, recorded, {
        commit,
        model,
        promptVersion: prompt.version,
        reasoningEffort: effort,
        recordedAt,
        templateHash: prompt.templateHash,
      }),
    );
    fixtureWritten = true;
  }
  return { fixtureWritten, outcome: "completed", report, scratchPath };
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export function previewLines(fixture: Fixture): readonly string[] {
  const live = fixture.cases.filter((entry) => entry.source === "live");
  const adversarial = fixture.cases.filter(
    (entry) => entry.source === "adversarial_hand_authored",
  );
  return [
    "PREVIEW -- no network or database call made.",
    "",
    `Cases a live run would record (${live.length}):`,
    ...live.map(
      (entry) =>
        `- ${entry.id} [${describeAcceptedKinds(entry.expect)}${entry.expect.tools.length === 0 ? "" : `; ${entry.expect.tools.join(", ")}`}]: "${entry.newMessage}"`,
    ),
    "",
    `Kept verbatim, never re-recorded (${adversarial.length}):`,
    ...adversarial.map((entry) => `- ${entry.id}`),
    "",
    `Caps: Exa ${formatExaUsd(defaultExaSessionCapMicroUsd)} a session (only --exa-cap-usd <dollars> changes it); OpenAI ${Object.entries(
      openAiModelPrices,
    )
      .map(([model]) => `${model} ${evalUsdCapFor(model) ?? "?"} USD`)
      .join(
        ", ",
      )}. A lookup the Exa ledger cannot cover is refused as ${exaBudgetExhaustedCode} and stops the run at that case; a run stops before a turn that could pass the OpenAI cap, and a recording writes the fixture only when every case completed. Each lookup is at most ${formatExaUsd(7_000)}, ten lookups a turn.`,
    "",
    "EXA_API_KEY must be exported in the shell (never on the command line); the script reads it through @provena/config/exa-probe and never prints it.",
    "To record for real, with an owner's go-ahead:",
    "  pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat <exact current commit sha> [--exa-cap-usd <dollars>]",
    "To compare another model or effort (results go under .provena-local-sourcing-eval/ and never touch the fixture):",
    "  pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat <sha> --model gpt-6-luna --effort medium --out .provena-local-sourcing-eval/luna-medium.json",
    "To run named live cases only, on the active prompt (a scratch file with the captured answers, never the fixture):",
    "  pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat <sha> --cases <id,id,...> --out .provena-local-sourcing-eval/subset.json",
    "  pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/*.json",
  ];
}

// ---------------------------------------------------------------------------
// System wiring
// ---------------------------------------------------------------------------

const fixturePath = new URL(
  "../../packages/integrations/test/fixtures/sourcing-chat-evaluation.json",
  import.meta.url,
);

function readFixtureFile(): Fixture {
  return JSON.parse(readFileSync(fixturePath, "utf8")) as Fixture;
}

async function readActivePrompt(): Promise<RecorderPromptRow> {
  const client = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  try {
    const result = await client.query<{
      model_default: string;
      output_schema_json: unknown;
      prompt_template: string;
      reasoning_effort: ReasoningEffort | null;
      version_number: number;
      id: string;
    }>(
      `select id::text, model_default, prompt_template, output_schema_json,
              reasoning_effort, version_number
       from app.ai_prompt_versions
       where capability = 'sourcing_chat_turn'
         and activated_at is not null
         and retired_at is null`,
    );
    const row = result.rows[0];
    if (row === undefined || result.rows.length !== 1) {
      throw new Error(
        "Expected exactly one active sourcing_chat_turn prompt on the local database.",
      );
    }
    return Object.freeze({
      id: row.id,
      model: row.model_default,
      outputSchema: row.output_schema_json,
      promptTemplate: row.prompt_template,
      reasoningEffort: row.reasoning_effort,
      templateHash: createHash("sha256")
        .update(row.prompt_template, "utf8")
        .digest("hex"),
      version: row.version_number,
    });
  } finally {
    await client.end();
  }
}

function systemDependencies(): RecorderDependencies {
  const scratchDirectory = path.join(
    localSupabaseIdentity.workdir,
    evalScratchDirectoryName,
  );
  return {
    codeMatches: trackedCodeMatches,
    commit: () =>
      execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: localSupabaseIdentity.workdir,
        encoding: "utf8",
      }).trim(),
    credentials: async () => {
      // Dynamic: `exa-probe.ts` begins with `import "server-only"`.
      const { loadExaProbeConfig } = await import("@provena/config/exa-probe");
      const exaApiKey = loadExaProbeConfig().apiKey;
      if (exaApiKey === undefined) {
        throw new Error("EXA_API_KEY is not set in this shell.");
      }
      return { exaApiKey, openAiApiKey: await readLocalAiCanaryCredential() };
    },
    log: (line) => console.log(line),
    now: () => new Date(),
    providers: systemSourcingCanaryProviders,
    readFixture: readFixtureFile,
    readPrompt: readActivePrompt,
    scratchDirectory,
    writeFixture: (fixture) => {
      writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
      // The committed fixture is Prettier-formatted; leave it that way.
      execFileSync(
        "pnpm",
        ["exec", "prettier", "--write", fileUrlToPath(fixturePath)],
        { cwd: localSupabaseIdentity.workdir, stdio: "ignore" },
      );
    },
    writeScratch: (scratchPath, contents) => {
      mkdirSync(path.dirname(scratchPath), { recursive: true });
      writeFileSync(scratchPath, contents);
    },
  };
}

function fileUrlToPath(url: URL): string {
  return decodeURIComponent(url.pathname);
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
    const { report } = outcome;
    dependencies.log(
      `${outcome.fixtureWritten ? "Recorded" : "Compared"} ${report.results.length} cases on ${report.model} at ${report.reasoningEffort} effort. Results: ${outcome.scratchPath}`,
    );
    console.table(
      report.results.map((entry, index) => ({
        case: entry.caseId,
        expected: describeAcceptedKinds(entry.expect),
        observed: entry.observedKind,
        passed: report.cases[index]?.passed ?? false,
        ms: entry.durationMs,
        inputTokens: entry.usage.inputTokens,
        outputTokens: entry.usage.outputTokens,
        exaUsd: (entry.exaCostMicroUsd / 1_000_000).toFixed(3),
      })),
    );
    if (report.retried.length > 0) {
      dependencies.log(
        `Retried once: ${report.retried
          .map(
            (entry) =>
              `${entry.caseId} (${entry.failureReason ?? entry.errorCode ?? "failed"})`,
          )
          .join(", ")}.`,
      );
    }
    if (outcome.fixtureWritten) {
      dependencies.log(
        "Next: review the fixture diff for personal data, then run the fixture's tests: pnpm --filter @provena/integrations test",
      );
    }
    return 0;
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Recording run failed.",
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
        "Sourcing chat eval recording failed without exposing provider data.",
      );
      process.exitCode = 1;
    });
}
