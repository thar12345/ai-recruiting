import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type {
  CompleteSourcingChatTurnCommand,
  SourcingChatTurnClaim,
} from "@provena/application";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import { readLocalAiCanaryCredential } from "./ai-account-canary-system.js";
import {
  openAiModelPrices,
  type PricedOpenAiModel,
} from "./openai-model-prices.js";
import {
  createSourcingCanaryCreditLedger,
  sourcingChatTurnSchemaVersion,
} from "./sourcing-canary-core.js";
import { trackedCodeMatches } from "./sourcing-canary-system.js";
import {
  systemSourcingCanaryProviders,
  type SourcingCanaryProviders,
} from "./sourcing-canary.js";
import {
  anonymizeProviderProfile,
  recordedToolRoundsFromWire,
  toolsUsedByRounds,
  webSearchCallStatuses,
  type CapturedToolRound,
} from "./sourcing-chat-eval-capture.js";
import {
  createEvalRunBudget,
  evalRunCrustCreditsCap,
  evalTurnUsd,
  evalUsdCapFor,
  observedKindOf,
  scoreEvalCase,
  summarizeEvalRun,
  describeAcceptedKinds,
  type EvalExpect,
  type EvalRunCaseResult,
  type EvalRunSummary,
} from "./sourcing-chat-eval-core.js";
import {
  composeLocalCompanyFacts,
  createInMemoryCompanyFactsStore,
  systemCompanyFactsClock,
  type InMemoryCompanyFactsStore,
} from "./sourcing-local-company-facts.js";
import {
  runInstrumentedTurn,
  type SourcingChatWireExchange,
} from "./sourcing-turn-harness.js";

/**
 * PRO-254, extended by S7 (PRO-306). A guarded, preview-by-default recorder
 * for the sourcing chat evaluation fixture. Live, it runs every `live` case of
 * `sourcing-chat-evaluation.json` once through the real production path --
 * the real OpenAI adapter, the real Crust tools including `estimate_checklist`,
 * the active prompt row and `runSourcingChatTurn` itself -- and writes back
 * each case's actual model output, the tool rounds it made and what each
 * answered, its duration and its usage, plus the provenance of the run: the
 * model and reasoning effort, the prompt version and template hash and the
 * exact commit. A case labelled `adversarial_hand_authored` is one no live run
 * can be made to meet (a refusal path, a hostile page, a pipe-named company)
 * and is kept verbatim.
 *
 * Preview mode (the default, `pnpm local:ai:sourcing-chat:record`) makes no
 * network or database call: it only prints the cases and their expectations.
 * Live mode requires the exact current commit as an explicit
 * `--confirm-record-sourcing-chat <commit>` token on a tree whose tracked code
 * matches it, so a stale or dirty checkout is refused rather than silently
 * recorded, and reads the OpenAI key only from `readLocalAiCanaryCredential`
 * -- never an ambient environment variable. This script is never invoked by CI.
 *
 * A comparison run adds `--model <id> --effort <level> --out <path>`: the same
 * turns on another model or effort, written only to a gitignored scratch path
 * and never to the fixture. Both modes hold a Crust credit ledger and a USD
 * tally. A paid tool call the ledger cannot cover is refused and its turn goes
 * on without it; the run stops before a turn that could pass the USD cap; a
 * recording writes the fixture only when every live case completed. A
 * recording tries a turn once more when it failed on the provider's side or its
 * answer was refused as invalid output; a stopped run cannot be resumed. A comparison run may add
 * `--cases <id,id,...>` to run only the named live cases, in fixture order, so
 * a few new cases can be tried on their own ledger before a full recording.
 * That subset run, on the prompt row's own model and effort, keeps the captured
 * answers in its scratch file; a run on another model or effort never does.
 */

// ---------------------------------------------------------------------------
// Fixture shape (the parts the recorder reads and writes)
// ---------------------------------------------------------------------------

type SourceLine = Readonly<{ ordinal: number; section: string; text: string }>;

export interface FixtureCase {
  readonly companyBrainItems: readonly SourceLine[];
  readonly companyName: string;
  readonly currentSpec: unknown;
  readonly expect: EvalExpect;
  readonly id: string;
  readonly newMessage: string;
  readonly recentTurns: readonly Readonly<{
    agentReply: string;
    memberMessage: string;
  }>[];
  readonly recordedOutput: Readonly<{
    assumptions: readonly string[];
    questions?: readonly unknown[];
    reply: string;
    spec: unknown;
  }>;
  readonly recordedToolRounds?: readonly unknown[];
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
      mode: "record";
    }>
  | Readonly<{ message: string; mode: "usage" }>;

const usageText =
  "Usage: pnpm local:ai:sourcing-chat:record [-- preview | --confirm-record-sourcing-chat <exact current commit sha> [--model <id> --effort <level> --cases <id,id,...> --out <path under .provena-local-sourcing-eval>]]";

export function parseRecorderArguments(
  argv: readonly string[],
  scratchRoot: string,
): RecorderArguments {
  const arguments_ = argv[0] === "--" ? argv.slice(1) : argv;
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
      ? { commit, comparison: null, mode: "record" }
      : {
          message:
            "Refusing --model/--effort/--cases without --out: a run on another model or effort, or on a subset of cases, must never overwrite the fixture.",
          mode: "usage",
        };
  }
  return {
    commit,
    comparison: { cases, effort, model, outPath },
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
  return Object.freeze({
    aiRunId: randomUUID(),
    answers: null,
    baseEstimate: null,
    baseSpec: testCase.currentSpec,
    baseVersionEstimated: false,
    baseVersionId: testCase.currentSpec === null ? null : randomUUID(),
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
      testCase.recentTurns.map((turn) =>
        Object.freeze({
          ...turn,
          answers: null,
          kind: "message" as const,
          questions: null,
        }),
      ),
    ),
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
    strategyId: testCase.currentSpec === null ? null : randomUUID(),
    turnId: randomUUID(),
  });
}

/** The model's own final envelope, read from the last exchange's text: what
 * the replay sender must send back, not the post-processed saved spec. A turn
 * that spent its repair round ends on the repair's answer -- the one the
 * application accepted -- so the replay sends it as the final answer and needs
 * no repair of its own. */
function finalEnvelope(
  exchanges: readonly SourcingChatWireExchange[],
): FixtureCase["recordedOutput"] | null {
  const last = exchanges.at(-1)?.response;
  if (typeof last !== "object" || last === null) return null;
  const text = (last as Record<string, unknown>)["output_text"];
  if (typeof text !== "string") return null;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (
      typeof parsed["reply"] !== "string" ||
      !Array.isArray(parsed["assumptions"])
    ) {
      return null;
    }
    return {
      assumptions: parsed["assumptions"].filter(
        (item): item is string => typeof item === "string",
      ),
      ...(Array.isArray(parsed["questions"]) && parsed["questions"].length > 0
        ? { questions: parsed["questions"] as readonly unknown[] }
        : {}),
      reply: parsed["reply"],
      spec: parsed["spec"] ?? null,
    };
  } catch {
    return null;
  }
}

export interface RecordedCase {
  readonly caseId: string;
  /** The completed turn's own command, undefined when it did not complete. */
  readonly completion: CompleteSourcingChatTurnCommand | undefined;
  readonly errorCategory: string | null;
  readonly output: FixtureCase["recordedOutput"] | null;
  readonly result: EvalRunCaseResult;
  readonly rounds: readonly CapturedToolRound[];
}

async function recordOneCase(
  testCase: FixtureCase,
  options: Readonly<{
    apiKeys: Readonly<{ crust: string; openAi: string }>;
    effort: ReasoningEffort;
    ledger: ReturnType<typeof createSourcingCanaryCreditLedger>;
    model: string;
    prompt: RecorderPromptRow;
    providers: SourcingCanaryProviders;
    store: InMemoryCompanyFactsStore;
  }>,
): Promise<RecordedCase> {
  const exchanges: SourcingChatWireExchange[] = [];
  const previewProfiles: unknown[][] = [];
  const estimates: {
    companyCreditsMilli: number;
    peopleCreditsMilli: number;
    scannedCount: number;
  }[] = [];
  const facts = composeLocalCompanyFacts(
    await options.providers.companyFactsProvider(options.apiKeys.crust),
    options.ledger,
    options.providers.companyFactsClock,
    options.store,
  );
  const companyCreditsBefore = facts.counters.reportedCreditsMilli();

  const startedAt = Date.now();
  const execution = await runInstrumentedTurn({
    claim: claimForCase(
      testCase,
      options.prompt,
      options.model,
      options.effort,
    ),
    companyFacts: facts,
    crustApiKey: options.apiKeys.crust,
    ledger: options.ledger,
    openAiApiKey: options.apiKeys.openAi,
    providers: options.providers,
    taps: {
      onPreview: (_request, outcome, isEstimate) => {
        if (outcome.outcome !== "accepted") return;
        if (isEstimate) {
          estimates.push({
            companyCreditsMilli: 0,
            peopleCreditsMilli: outcome.creditsUsedMilli ?? 3_000,
            scannedCount: outcome.profiles.length,
          });
          return;
        }
        previewProfiles.push(
          outcome.profiles.map((row, index) =>
            anonymizeProviderProfile(row, testCase.id, index),
          ),
        );
      },
      onWire: (exchange) => {
        exchanges.push(exchange);
      },
    },
  });
  const durationMs = Date.now() - startedAt;

  // The estimate's company-facts spend is not in its answer: attribute this
  // turn's whole reported spend to its one estimate (the tool allows one).
  if (estimates.length === 1) {
    estimates[0] = {
      ...estimates[0]!,
      companyCreditsMilli:
        facts.counters.reportedCreditsMilli() - companyCreditsBefore,
    };
  }

  const rounds = recordedToolRoundsFromWire(exchanges, {
    estimates,
    previewProfiles,
  });
  const output = finalEnvelope(exchanges);
  const observedKind = observedKindOf(
    execution.completion,
    execution.errorCategory,
  );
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
    errorCategory: execution.errorCategory,
    output,
    result: Object.freeze({
      caseId: testCase.id,
      crustCreditsMilli: execution.crustCreditsUsedMilli,
      durationMs,
      errorCategory: execution.errorCategory,
      errorCode: execution.errorCode,
      ...(execution.errorCategory === null
        ? {}
        : {
            failureIssues: execution.failureIssues,
            failureReason: execution.failureReason,
            ungroundedCompanyIdCount: execution.ungroundedCompanyIdCount,
            webSearchCallStatuses: searchStatuses,
          }),
      // After PRO-322 a turn goes on past a search the provider did not
      // finish, so a completed turn keeps the statuses only when one did not.
      ...(execution.errorCategory === null &&
      searchStatuses.some((status) => !status.endsWith(":completed"))
        ? { webSearchCallStatuses: searchStatuses }
        : {}),
      expect: testCase.expect,
      observedKind,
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
    Readonly<{ crustApiKey: string; openAiApiKey: string }>
  >;
  readonly log: (line: string) => void;
  readonly now: () => Date;
  readonly providers: SourcingCanaryProviders;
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
    toolsMet: boolean;
  }>[];
  readonly commit: string;
  readonly crustCreditsCap: number;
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
 * rounds replaced, every adversarial case kept, and the run's provenance. */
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
    // A live recording replaces the rounds outright: a case the model now
    // answers with no tool must not keep the hand-authored rounds it used to.
    const withoutRounds = Object.fromEntries(
      Object.entries(testCase).filter(([key]) => key !== "recordedToolRounds"),
    ) as unknown as FixtureCase;
    return {
      ...withoutRounds,
      recordedOutput: replacement.output ?? testCase.recordedOutput,
      ...(replacement.rounds.length === 0
        ? {}
        : { recordedToolRounds: replacement.rounds }),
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
    `Failure detail: reason=${result.failureReason ?? "none"} issues=${issues === "" ? "none" : issues} ungroundedCompanyIds=${result.ungroundedCompanyIdCount ?? 0} webSearchCalls=${(result.webSearchCallStatuses ?? []).join(",") || "none"}`,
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
  const ledger = createSourcingCanaryCreditLedger(evalRunCrustCreditsCap);
  // One cache for the whole run, as the product's own is: an employer one case
  // already looked up costs nothing in the next.
  const store = createInMemoryCompanyFactsStore(
    dependencies.providers.companyFactsClock,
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
      crustCreditsCap: evalRunCrustCreditsCap,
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
      apiKeys: { crust: keys.crustApiKey, openAi: keys.openAiApiKey },
      effort,
      ledger,
      model,
      prompt,
      providers: dependencies.providers,
      store,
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
    `Caps: ${evalRunCrustCreditsCap} Crust credits; ${Object.entries(
      openAiModelPrices,
    )
      .map(([model]) => `${model} ${evalUsdCapFor(model) ?? "?"} USD`)
      .join(
        ", ",
      )}. A paid tool call the Crust ledger cannot cover is refused and its turn goes on without it; a run stops before a turn that could pass the USD cap, and a recording writes the fixture only when every case completed.`,
    "",
    "To record for real, with an owner's go-ahead:",
    "  pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat <exact current commit sha>",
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
      // Dynamic: `crust-probe.ts` begins with `import "server-only"`.
      const { loadCrustProbeConfig } =
        await import("@provena/config/crust-probe");
      const crustApiKey = loadCrustProbeConfig().apiKey;
      if (crustApiKey === undefined) {
        throw new Error("No Crust API key is configured for this checkout.");
      }
      return { crustApiKey, openAiApiKey: await readLocalAiCanaryCredential() };
    },
    log: (line) => console.log(line),
    now: () => new Date(),
    providers: {
      ...systemSourcingCanaryProviders,
      companyFactsClock: systemCompanyFactsClock,
    },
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
