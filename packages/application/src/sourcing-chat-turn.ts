/**
 * A Role's sourcing chat turn: send a message, and run one attempt to answer
 * it with a canned or (later) real agent.
 *
 * Modelled directly on `campaign-copy-draft.ts`. The run function is the
 * whole sensitive operation, so its caller keeps it inside a single
 * `step.run` and its result carries identifiers and counts only -- never a
 * fragment of the message or the spec, because Inngest persists step outputs.
 *
 * The agent's returned spec is parsed against the same closed
 * `sourcingSearchSpecSchema` a human edit writes through; there is one
 * definition of a legal strategy and the agent is not a privileged writer, so
 * output the schema refuses is `sourcing_chat_output_invalid` and no version
 * is persisted.
 */

import {
  sourcingSearchSpecSchema,
  type SourcingSearchSpec,
} from "@provena/contracts";

import {
  createSourcingChatToolExecutor,
  type SourcingChatToolSet,
} from "./sourcing-chat-tools.ts";
import {
  compileSourcingSearch,
  diffSourcingSearchSpecs,
} from "./sourcing-search-compiler.ts";
import {
  unavailableSourcingResolve,
  type SourcingResolvePort,
} from "./sourcing-resolve-port.ts";
import { renderSourcingStrategyText } from "./sourcing-workspace.ts";

export type SourcingChatTurnActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

/**
 * Every code a turn row may carry, and the same set the column constraint and
 * the `fail_sourcing_chat_turn` guard hold. Adding one needs a migration
 * replacing the shipped function, so this list and the SQL move together or
 * not at all.
 */
export const sourcingChatTurnErrorCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "sourcing_chat_output_invalid",
  "sourcing_chat_base_stale",
  "workflow_retries_exhausted",
] as const;

export type SourcingChatTurnErrorCode =
  (typeof sourcingChatTurnErrorCodes)[number];

/**
 * The stale-base and retry-budget codes are written by `complete` and
 * `dead_letter` respectively, never by an attempt itself, so both are
 * excluded here.
 */
export type SourcingChatTurnFailureCode = Exclude<
  SourcingChatTurnErrorCode,
  "sourcing_chat_base_stale" | "workflow_retries_exhausted"
>;

export const sourcingChatTurnStatuses = [
  "pending",
  "processing",
  "succeeded",
  "failed",
  "dead_lettered",
] as const;

export type SourcingChatTurnStatus = (typeof sourcingChatTurnStatuses)[number];

export const sourcingChatTurnProgressLabels = [
  "queued",
  "drafting_filters",
  "looking_up",
] as const;

export type SourcingChatTurnProgressLabel =
  (typeof sourcingChatTurnProgressLabels)[number];

export type RequestSourcingChatTurnCommand = SourcingChatTurnActor &
  Readonly<{
    correlationId: string;
    idempotencyKey: string;
    /** What the Member typed, reloaded in the claim rather than carried in the event. */
    message: string;
    roleId: string;
  }>;

export type RequestedSourcingChatTurn = Readonly<{
  aiRunId: string;
  companyId: string;
  jobId: string;
  outboxEventId: string;
  roleId: string;
  /** Null until a strategy root exists for this Role. */
  strategyId: string | null;
  turnId: string;
  wasReplayed: boolean;
}>;

export type RequestSourcingChatTurnPortResult =
  | (RequestedSourcingChatTurn & Readonly<{ outcome: "created" | "replayed" }>)
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "idempotency_conflict"
        | "invalid_request"
        | "prompt_unavailable"
        | "role_brain_not_approved"
        | "role_locked"
        | "role_not_found"
        | "turn_in_flight";
    }>;

/** One line of Brain source material the claim reloaded, already labelled. */
export type SourcingChatTurnSourceLine = Readonly<{
  kind: "company_brain" | "role_brain";
  ordinal: number;
  section: string;
  text: string;
}>;

/** One earlier succeeded turn on the same Role, oldest first. */
export type SourcingChatRecentTurn = Readonly<{
  agentReply: string;
  memberMessage: string;
}>;

export type SourcingChatTurnClaim = Readonly<{
  aiRunId: string;
  /** Null for the Role's first turn, when no strategy root exists yet. */
  baseSpec: unknown;
  baseVersionId: string | null;
  claimToken: string;
  companyId: string;
  companyName: string;
  jobId: string;
  memberMessage: string;
  model: string;
  outputSchema: unknown;
  promptTemplate: string;
  promptVersionId: string;
  /** Up to ten succeeded turns before this one, oldest first. */
  recentTurns: readonly SourcingChatRecentTurn[];
  roleId: string;
  roleTitle: string;
  schemaVersion: number;
  sources: readonly SourcingChatTurnSourceLine[];
  strategyId: string | null;
  turnId: string;
}>;

export type ClaimSourcingChatTurnPortResult =
  | Readonly<{ outcome: "already_completed" | "not_found" | "stale" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ claim: SourcingChatTurnClaim; outcome: "claimed" }>;

export type CompleteSourcingChatTurnCommand = Readonly<{
  agentReply: string;
  aiRunId: string;
  /** At most eight, as the agent stated them and the column bounds them. */
  assumptions: readonly string[];
  claimToken: string;
  costMinor: number;
  /** Null exactly when `spec` is null: a clarifying question changes nothing. */
  criteriaDisplayText: string | null;
  filtersDisplayText: string | null;
  inputTokenCount: number;
  jobId: string;
  output: unknown;
  outputTokenCount: number;
  /** Null for a first-turn clarifying question that changes nothing. */
  spec: SourcingSearchSpec | null;
}>;

export type CompleteSourcingChatTurnPortResult = Readonly<{
  outcome:
    | "completed"
    | "not_found"
    | "recoverable"
    | "replayed"
    | "stale"
    | "unchanged";
  resultVersionId?: string | null;
  strategyId?: string | null;
  turnId?: string;
  versionNumber?: number | null;
}>;

/** F8. Worker-only: fences the exact claim token and a live lease before
 * admitting one resolve-tool call through the shared account-wide Crust
 * pacing gate. `not_found` covers both a missing job and a claim token that
 * no longer matches. */
export type AdmitSourcingChatLookupCommand = Readonly<{
  claimToken: string;
  endpoint: "autocomplete" | "identify";
  jobId: string;
}>;

export type AdmitSourcingChatLookupPortResult = Readonly<{
  outcome: "admitted" | "not_found" | "stale" | "waiting";
}>;

/** F8. Worker-only: records the tool loop's current progress -- `looking_up`
 * plus a bounded, sanitized detail string, or `drafting_filters` with none --
 * and monotonically advances the turn's `tool_call_count`. */
export type RecordSourcingChatTurnProgressCommand = Readonly<{
  claimToken: string;
  jobId: string;
  progressDetail: string | null;
  progressLabel: Extract<
    SourcingChatTurnProgressLabel,
    "drafting_filters" | "looking_up"
  >;
  toolCallCount: number;
}>;

export type RecordSourcingChatTurnProgressPortResult = Readonly<{
  outcome: "not_found" | "recorded" | "stale";
}>;

export interface SourcingChatTurnPort {
  readonly admitSourcingChatLookup: (
    command: AdmitSourcingChatLookupCommand,
  ) => Promise<AdmitSourcingChatLookupPortResult>;
  readonly claimSourcingChatTurn: (
    jobId: string,
  ) => Promise<ClaimSourcingChatTurnPortResult>;
  readonly completeSourcingChatTurn: (
    command: CompleteSourcingChatTurnCommand,
  ) => Promise<CompleteSourcingChatTurnPortResult>;
  readonly deadLetterSourcingChatTurn: (
    jobId: string,
  ) => Promise<
    | Readonly<{ outcome: "busy"; retryAt: string }>
    | Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  readonly failSourcingChatTurn: (
    command: Readonly<{
      aiRunId: string;
      claimToken: string;
      errorCode: SourcingChatTurnFailureCode;
      jobId: string;
      retryable: boolean;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "failed" | "not_found" | "recoverable" | "replayed" | "stale";
    }>
  >;
  readonly recordSourcingChatTurnProgress: (
    command: RecordSourcingChatTurnProgressCommand,
  ) => Promise<RecordSourcingChatTurnProgressPortResult>;
  readonly requestSourcingChatTurn: (
    command: RequestSourcingChatTurnCommand,
  ) => Promise<RequestSourcingChatTurnPortResult>;
}

/** One stored turn, as the Sourcing tab's chat transcript needs it. */
export type SourcingChatTurnSnapshot = Readonly<{
  agentReply: string | null;
  /** At most eight; empty on a turn the agent never answered. */
  assumptions: readonly string[];
  baseVersionId: string | null;
  completedAt: Date | null;
  createdAt: Date;
  errorCode: string | null;
  id: string;
  memberMessage: string;
  progressLabel: string;
  /** The looking_up label's bounded, sanitized query-name detail; null except
   * while `progressLabel` is `looking_up`. */
  progressDetail: string | null;
  resultVersionId: string | null;
  status: SourcingChatTurnStatus;
}>;

export type RequestSourcingChatTurnResult =
  | Readonly<{ ok: true; turn: RequestedSourcingChatTurn }>
  | Readonly<{
      error: Readonly<{
        code:
          | "sourcing_chat_turn_conflict"
          | "sourcing_chat_turn_forbidden"
          | "sourcing_chat_turn_role_not_found"
          | "sourcing_chat_turn_unavailable"
          | "role_brain_not_approved"
          | "role_locked";
        kind: "conflict" | "forbidden" | "not_found" | "unavailable";
      }>;
      ok: false;
    }>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maximumMessageLength = 4000;

const requestErrors = {
  actor_forbidden: {
    code: "sourcing_chat_turn_forbidden",
    kind: "forbidden",
  },
  idempotency_conflict: {
    code: "sourcing_chat_turn_conflict",
    kind: "conflict",
  },
  invalid_request: { code: "sourcing_chat_turn_conflict", kind: "conflict" },
  prompt_unavailable: {
    code: "sourcing_chat_turn_unavailable",
    kind: "unavailable",
  },
  role_brain_not_approved: {
    code: "role_brain_not_approved",
    kind: "forbidden",
  },
  role_locked: { code: "role_locked", kind: "conflict" },
  role_not_found: {
    code: "sourcing_chat_turn_role_not_found",
    kind: "not_found",
  },
  turn_in_flight: {
    code: "sourcing_chat_turn_conflict",
    kind: "conflict",
  },
} as const;

function validRequest(command: RequestSourcingChatTurnCommand): boolean {
  const identifiers = [
    command.actorAuthUserId,
    command.actorMemberId,
    command.correlationId,
    command.idempotencyKey,
    command.roleId,
  ];
  return (
    identifiers.every((value) => uuidPattern.test(value)) &&
    command.message.trim().length > 0 &&
    command.message.length <= maximumMessageLength
  );
}

/** PRO-253. Send a message; the command writes durable intent and no more. */
export async function requestSourcingChatTurn(
  port: SourcingChatTurnPort,
  command: RequestSourcingChatTurnCommand,
): Promise<RequestSourcingChatTurnResult> {
  if (!validRequest(command)) {
    return Object.freeze({
      error: Object.freeze({
        code: "sourcing_chat_turn_conflict" as const,
        kind: "conflict" as const,
      }),
      ok: false,
    });
  }

  const result = await port.requestSourcingChatTurn(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      ok: true,
      turn: Object.freeze({
        aiRunId: result.aiRunId,
        companyId: result.companyId,
        jobId: result.jobId,
        outboxEventId: result.outboxEventId,
        roleId: result.roleId,
        strategyId: result.strategyId,
        turnId: result.turnId,
        wasReplayed: result.wasReplayed,
      }),
    });
  }

  return Object.freeze({
    error: Object.freeze(requestErrors[result.outcome]),
    ok: false,
  });
}

export type SourcingChatAgentOutcome =
  | Readonly<{
      /** At most eight, as the agent stated them. */
      assumptions: readonly string[];
      costMinor: number;
      inputTokenCount: number;
      outcome: "drafted";
      outputTokenCount: number;
      reply: string;
      /** Null for a first-turn clarifying question that changes nothing. */
      spec: unknown;
    }>
  | Readonly<{
      errorCode: SourcingChatTurnFailureCode;
      outcome: "failed";
      retryable: boolean;
    }>;

/**
 * What the agent adapter is asked for. Every value is already loaded, so a
 * fake needs no HTTP layer and F4's real one reads nothing itself.
 */
export type SourcingChatAgentRequest = Readonly<{
  baseSpec: unknown;
  companyName: string;
  memberMessage: string;
  model: string;
  outputSchema: unknown;
  promptTemplate: string;
  recentTurns: readonly SourcingChatRecentTurn[];
  roleTitle: string;
  schemaVersion: number;
  sources: readonly SourcingChatTurnSourceLine[];
  /** Null exactly when the resolve port is unavailable -- the tool-free path,
   * byte-identical to F4's request body. */
  tools: SourcingChatToolSet | null;
}>;

export interface SourcingChatAgentPort {
  readonly respond: (
    request: SourcingChatAgentRequest,
  ) => Promise<SourcingChatAgentOutcome>;
}

export type RunSourcingChatTurnResult = Readonly<{
  jobId: string;
  outcome:
    | "already_completed"
    | "completed"
    | "failed"
    | "not_found"
    | "retryable_failure"
    | "stale"
    | "unchanged";
  resultVersionId: string | null;
  retryAt: string | null;
  strategyId: string | null;
  /** Safe to cross the step: a count, never a query name or a result. */
  toolCallCount: number;
  turnId: string | null;
  versionNumber: number | null;
}>;

function safeRunResult(
  jobId: string,
  outcome: RunSourcingChatTurnResult["outcome"],
  details: Readonly<{
    resultVersionId?: string | null;
    retryAt?: string;
    strategyId?: string | null;
    toolCallCount?: number;
    turnId?: string;
    versionNumber?: number | null;
  }> = {},
): RunSourcingChatTurnResult {
  return Object.freeze({
    jobId,
    outcome,
    resultVersionId: details.resultVersionId ?? null,
    retryAt: details.retryAt ?? null,
    strategyId: details.strategyId ?? null,
    toolCallCount: details.toolCallCount ?? 0,
    turnId: details.turnId ?? null,
    versionNumber: details.versionNumber ?? null,
  });
}

function completedRunResult(
  completed: CompleteSourcingChatTurnPortResult,
  jobId: string,
  turnId: string,
  toolCallCount: number,
): RunSourcingChatTurnResult {
  if (
    completed.outcome === "completed" ||
    completed.outcome === "replayed" ||
    completed.outcome === "unchanged"
  ) {
    return safeRunResult(
      jobId,
      completed.outcome === "replayed" ? "completed" : completed.outcome,
      {
        resultVersionId: completed.resultVersionId ?? null,
        strategyId: completed.strategyId ?? null,
        toolCallCount,
        turnId,
        versionNumber: completed.versionNumber ?? null,
      },
    );
  }

  if (completed.outcome === "stale") {
    return safeRunResult(jobId, "stale", {
      strategyId: completed.strategyId ?? null,
      toolCallCount,
      turnId,
    });
  }

  return safeRunResult(
    jobId,
    completed.outcome === "recoverable" || completed.outcome === "not_found"
      ? "retryable_failure"
      : completed.outcome,
    { toolCallCount, turnId },
  );
}

/**
 * The base spec if it parses, or null. The claim's `baseSpec` is either a
 * previously stored, previously validated spec or null for a first turn, so
 * a parse failure is treated exactly like "no base" rather than thrown.
 */
function parsedBaseSpec(baseSpec: unknown): SourcingSearchSpec | null {
  const parsed = sourcingSearchSpecSchema.safeParse(baseSpec);
  return parsed.success ? parsed.data : null;
}

/** Every non-null `companyIds` entry across a spec's filters. */
function knownCompanyIds(spec: SourcingSearchSpec | null): ReadonlySet<number> {
  const ids = new Set<number>();
  if (spec === null) return ids;
  for (const filter of spec.filters) {
    if (filter.companyIds === null) continue;
    for (const id of filter.companyIds) ids.add(id);
  }
  return ids;
}

/**
 * Every company id the new spec carries must already exist in the base
 * spec's own company ids, or among the ids this turn's `resolve` tool calls
 * actually returned (F8, PRO-258): a named company the agent could not
 * ground either way becomes a judgement criterion and an assumption instead,
 * never a fabricated id. With no resolve port configured, `known` is exactly
 * the base spec's own ids, so the tool-free behaviour is unchanged.
 *
 * F7 (PRO-257) gave a `company_set` ranking criterion its own `companyIds`
 * slot; the same guard covers it, because a named company the agent could
 * not ground is exactly as fabricated in a ranking criterion as in a filter.
 */
function everyCompanyIdKnown(
  spec: SourcingSearchSpec,
  known: ReadonlySet<number>,
): boolean {
  const filtersKnown = spec.filters.every(
    (filter) =>
      filter.companyIds === null ||
      filter.companyIds.every((id) => known.has(id)),
  );
  if (!filtersKnown) return false;
  return spec.ranking.every(
    (criterion) =>
      criterion.companyIds === null ||
      criterion.companyIds.every((id) => known.has(id)),
  );
}

/**
 * A tool-grounded company id's `values[i]` is overwritten with the resolve
 * tool's canonical name -- the model's own guess at the display string is
 * discarded -- because a company exclude compiles to `company_name not_in`
 * on this parallel literal (`sourcing-field-catalog.ts`'s `providerPath`
 * comment), so the exact literal matters. An id that was already known from
 * the base spec (not freshly grounded this turn) keeps whatever value the
 * model carried over unchanged.
 */
function withGroundedNames(
  spec: SourcingSearchSpec,
  grounded: ReadonlyMap<number, string>,
): SourcingSearchSpec {
  if (grounded.size === 0) return spec;
  const rewrite = (
    companyIds: readonly number[] | null,
    values: readonly string[] | null,
  ): string[] | null => {
    if (companyIds === null || values === null)
      return values === null ? null : [...values];
    return values.map((value, index) => {
      const id = companyIds[index];
      return id !== undefined && grounded.has(id) ? grounded.get(id)! : value;
    });
  };
  return {
    ...spec,
    filters: spec.filters.map((filter) =>
      filter.companyIds === null
        ? filter
        : { ...filter, values: rewrite(filter.companyIds, filter.values) },
    ),
    ranking: spec.ranking.map((criterion) =>
      criterion.companyIds === null
        ? criterion
        : {
            ...criterion,
            values: rewrite(criterion.companyIds, criterion.values),
          },
    ),
  };
}

/**
 * Run one attempt to answer a chat turn.
 *
 * Every exit records its reason on the turn row before returning, so a
 * Member is shown a named state rather than a thinking bubble that never
 * stops. A retryable failure returns `retryable_failure` and the caller
 * throws to let the worker's own failure handler dead-letter it -- this
 * worker carries no Inngest retry budget of its own.
 */
export async function runSourcingChatTurn(
  port: SourcingChatTurnPort,
  agent: SourcingChatAgentPort,
  resolve: SourcingResolvePort,
  jobId: string,
  clock: Readonly<{ now: () => Date }>,
): Promise<RunSourcingChatTurnResult> {
  if (!uuidPattern.test(jobId)) return safeRunResult(jobId, "not_found");
  const claimed = await port.claimSourcingChatTurn(jobId);
  if (claimed.outcome !== "claimed") {
    return safeRunResult(
      jobId,
      claimed.outcome === "busy" ? "retryable_failure" : claimed.outcome,
      claimed.outcome === "busy" ? { retryAt: claimed.retryAt } : {},
    );
  }

  const { claim } = claimed;

  // Null exactly when the resolve port is unavailable (owner decision 4):
  // the tool-free path, byte-identical to F4's request body and behaviour.
  const executor =
    resolve === unavailableSourcingResolve
      ? null
      : createSourcingChatToolExecutor({
          claim: { claimToken: claim.claimToken, jobId: claim.jobId },
          clock,
          port,
          resolve,
        });
  const toolCallCount = (): number => executor?.toolCallCount() ?? 0;

  const terminalFailure = async (
    errorCode: SourcingChatTurnFailureCode,
  ): Promise<RunSourcingChatTurnResult> => {
    const settled = await port.failSourcingChatTurn({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode,
      jobId,
      retryable: false,
    });
    return safeRunResult(
      jobId,
      settled.outcome === "recoverable" || settled.outcome === "not_found"
        ? "retryable_failure"
        : "failed",
      { toolCallCount: toolCallCount(), turnId: claim.turnId },
    );
  };

  let answered: SourcingChatAgentOutcome;
  try {
    answered = await agent.respond({
      baseSpec: claim.baseSpec,
      companyName: claim.companyName,
      memberMessage: claim.memberMessage,
      model: claim.model,
      outputSchema: claim.outputSchema,
      promptTemplate: claim.promptTemplate,
      recentTurns: claim.recentTurns,
      roleTitle: claim.roleTitle,
      schemaVersion: claim.schemaVersion,
      sources: claim.sources,
      tools: executor?.toolSet ?? null,
    });
  } catch {
    // The adapter is never trusted not to throw, and a thrown error is the
    // one failure whose cause is unknown, so it is retryable.
    answered = Object.freeze({
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: true,
    });
  }

  // A stale progress write or gate admission mid-loop means another attempt
  // has already taken over this job: our claim token is no longer authority,
  // so nothing further is written under it -- exactly the same `stale`
  // outcome an already-stale claim produces.
  if (executor?.isStale() === true) {
    return safeRunResult(jobId, "stale", {
      strategyId: claim.strategyId,
      toolCallCount: toolCallCount(),
      turnId: claim.turnId,
    });
  }

  if (answered.outcome === "failed") {
    const settled = await port.failSourcingChatTurn({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode: answered.errorCode,
      jobId,
      retryable: answered.retryable,
    });
    const settlementNeedsRecovery =
      settled.outcome === "recoverable" || settled.outcome === "not_found";
    return safeRunResult(
      jobId,
      settlementNeedsRecovery ||
        (settled.outcome === "failed" && answered.retryable)
        ? "retryable_failure"
        : "failed",
      { toolCallCount: toolCallCount(), turnId: claim.turnId },
    );
  }

  // A first-turn clarifying question is a valid, non-failing answer: nothing
  // was decided, so nothing changes and no version is appended.
  if (answered.spec === null) {
    const completed = await port.completeSourcingChatTurn({
      agentReply: answered.reply,
      aiRunId: claim.aiRunId,
      assumptions: answered.assumptions,
      claimToken: claim.claimToken,
      costMinor: answered.costMinor,
      criteriaDisplayText: null,
      filtersDisplayText: null,
      inputTokenCount: answered.inputTokenCount,
      jobId,
      output: Object.freeze({
        assumptions: answered.assumptions,
        reply: answered.reply,
        spec: null,
      }),
      outputTokenCount: answered.outputTokenCount,
      spec: null,
    });
    return completedRunResult(completed, jobId, claim.turnId, toolCallCount());
  }

  const parsed = sourcingSearchSpecSchema.safeParse(answered.spec);
  if (!parsed.success) {
    return terminalFailure("sourcing_chat_output_invalid");
  }

  const basePreviousSpec = parsedBaseSpec(claim.baseSpec);
  const grounded = executor?.groundedCompanies() ?? new Map<number, string>();
  const known = new Set([
    ...knownCompanyIds(basePreviousSpec),
    ...grounded.keys(),
  ]);

  if (!everyCompanyIdKnown(parsed.data, known)) {
    return terminalFailure("sourcing_chat_output_invalid");
  }

  // Two distinct ids can share one canonical name (the provider answers
  // several companies called "Ramp" at full confidence), so the rewritten
  // spec is re-validated rather than trusted to still hold the uniqueness
  // rules the model's own text satisfied.
  const regrounded = sourcingSearchSpecSchema.safeParse(
    withGroundedNames(parsed.data, grounded),
  );
  if (!regrounded.success) {
    return terminalFailure("sourcing_chat_output_invalid");
  }
  const groundedSpec = regrounded.data;

  // A version that cannot run is never persisted: any compile error,
  // including an all-excluded or otherwise empty filter set, is the same
  // terminal output-invalid code a schema violation would be.
  const compiled = compileSourcingSearch(groundedSpec, {
    asOfDateUtc: clock.now().toISOString().slice(0, 10),
  });
  if (!compiled.ok) {
    return terminalFailure("sourcing_chat_output_invalid");
  }

  const diff = diffSourcingSearchSpecs(basePreviousSpec, groundedSpec);

  const texts = renderSourcingStrategyText(groundedSpec);

  const completed = await port.completeSourcingChatTurn({
    agentReply: answered.reply,
    aiRunId: claim.aiRunId,
    assumptions: answered.assumptions,
    claimToken: claim.claimToken,
    costMinor: answered.costMinor,
    criteriaDisplayText: texts.criteriaDisplayText,
    filtersDisplayText: texts.filtersDisplayText,
    inputTokenCount: answered.inputTokenCount,
    jobId,
    output: Object.freeze({
      assumptions: answered.assumptions,
      diffSummary: Object.freeze({
        filtersAdded: diff.filters.added.length,
        filtersChanged: diff.filters.changed.length,
        filtersRemoved: diff.filters.removed.length,
        rankingAdded: diff.ranking.added.length,
        rankingReparameterized: diff.ranking.reparameterized.length,
        rankingRemoved: diff.ranking.removed.length,
        rankingReweighted: diff.ranking.reweighted.length,
        sortChanged: diff.sortChanged,
      }),
      reply: answered.reply,
      spec: answered.spec,
    }),
    outputTokenCount: answered.outputTokenCount,
    spec: groundedSpec,
  });

  return completedRunResult(completed, jobId, claim.turnId, toolCallCount());
}
