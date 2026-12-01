/**
 * PRO-793. Willingness to move: a second model step after the fit verdict, for the Client Placement
 * Lead alone. For each result that goes to the review queue (strong, maybe and the rejections the
 * reject sample draws) it reads a closed list of facts with short ids and answers a score, the
 * factors that explain it and a summary. It is an extra signal: it never changes a verdict, hides or
 * drops anyone, and nothing in outreach, submission or any client-facing read reads it.
 *
 * The facts are worked out here and in the domain from three places and nothing else: the tenure the
 * person's own profile states (never a name, link, photo, school, age proxy or total career length),
 * a vesting estimate labelled as an estimate, and the current employer's market facts from the
 * `AutonomousSourcingMoveSignalSource` port, whose default adapter reads today's market tables and
 * answers nothing for an employer the market does not track. Talent Intelligence plugs in through
 * the same port's `talent` part. The fit judge never sees any of it, and this step never sees the
 * verdict, the readings or the brief.
 *
 * The model call is the one paid side effect, so the order around it is fixed: persist the intent
 * (the begin door writes the AI run and the row and checks both caps), call, then persist what it cost
 * and returned (the settle door). A crash between the two leaves the row open, and the next claim's
 * begin settles it as interrupted and charged instead of sending it again. A result with nothing
 * beyond tenure to go on is answered without a call. A step carries counts and codes only: no fact,
 * factor, summary, profile or employer leaves it.
 */

import {
  resolveAutonomousSourcingMoveReadOutput,
  type AutonomousSourcingMoveReadResolution,
} from "@provena/contracts";
import {
  buildAutonomousSourcingMoveFacts,
  autonomousSourcingMoveReadMaximumAttempts,
  type AiRunCost,
  type AutonomousSourcingMoveBand,
  type AutonomousSourcingMoveCompanyInput,
  type AutonomousSourcingMoveDirection,
  type AutonomousSourcingMoveFact,
  type AutonomousSourcingMoveReadInvalidReason,
  type AutonomousSourcingMoveReadSkipReason,
  type AutonomousSourcingMoveTalentInput,
  type ModelUsage,
  type PartialCalendarDate,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "../ai-run-cost.ts";
import type { AutonomousSourcingActor } from "../autonomous-sourcing.ts";
import type { AutonomousSourcingCycleWorkerPort } from "../autonomous-sourcing-cycle.ts";
import {
  buildEmployerStints,
  currentEmployerEntry,
  monthsBetween,
  readProfile,
  selectCurrentRoleEntry,
} from "../sourcing-profile-facts.ts";
import type { AutonomousSourcingPersonaCycleWorkerPort } from "./persona-cycle.ts";

// ---------------------------------------------------------------------------
// The market and Talent Intelligence seam
// ---------------------------------------------------------------------------

export type AutonomousSourcingMoveSignalRequest = Readonly<{
  cycleId: string;
  resultId: string;
  personId: string;
  /** The Exa company id of the person's current employer, when the profile carries one. */
  employerExaCompanyId: string | null;
  currentTitle: string | null;
  /** The UTC day the step reads for. */
  asOf: string;
}>;

/**
 * What is known about the person's current employer and, when Talent Intelligence is plugged in, the
 * person's readiness. `company` is null for an employer nobody tracks. The answer holds figures and
 * days, never a name, a domain, an id or a source link.
 */
export type AutonomousSourcingMoveSignals = Readonly<{
  asOf: string;
  company: AutonomousSourcingMoveCompanyInput | null;
  talent: AutonomousSourcingMoveTalentInput | null;
}>;

export interface AutonomousSourcingMoveSignalSource {
  readonly readAutonomousSourcingMoveSignals: (
    request: AutonomousSourcingMoveSignalRequest,
  ) => Promise<AutonomousSourcingMoveSignals>;
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

/** Exactly what the model is given: the facts, and nothing of the person or the Role. */
export type AutonomousSourcingMoveReadInput = Readonly<{
  facts: readonly AutonomousSourcingMoveFact[];
}>;

export type AutonomousSourcingMoveReadRequest = Readonly<{
  input: AutonomousSourcingMoveReadInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  /** The stored prompt's effort; the adapter falls back to medium when it is null. */
  reasoningEffort: string | null;
}>;

/**
 * Every code a read call may fail with. The provider codes are the other judges' taxonomy, so one
 * OpenAI failure mapping serves every adapter. The SQL doors hold the same closed list less the
 * output-invalid code, which the step reports as an invalid read.
 */
export const autonomousSourcingMoveReadFailureCodes = Object.freeze([
  "autonomous_sourcing_move_read_output_invalid",
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
] as const);

export type AutonomousSourcingMoveReadFailureCode =
  (typeof autonomousSourcingMoveReadFailureCodes)[number];

type DoorFailureCode = Exclude<
  AutonomousSourcingMoveReadFailureCode,
  "autonomous_sourcing_move_read_output_invalid"
>;

const readerUnavailableCodes: ReadonlySet<AutonomousSourcingMoveReadFailureCode> =
  new Set([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ]);

/** True for a code that says the reader itself cannot be asked, so no later call can succeed. */
export function isAutonomousSourcingMoveReaderUnavailableCode(
  code: AutonomousSourcingMoveReadFailureCode,
): boolean {
  return readerUnavailableCodes.has(code);
}

/**
 * `output` is unknown because the adapter is not trusted to have validated it: the step resolves it
 * with the contracts schema and checks, and output that does not match is stored invalid.
 */
export type AutonomousSourcingMoveReadOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the step prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: AutonomousSourcingMoveReadFailureCode;
      outcome: "failed";
      retryable: boolean;
      /** Present when the call was paid for, as for a truncated or malformed answer. */
      inputTokenCount?: number;
      outputTokenCount?: number;
      usage?: ModelUsage | null;
    }>;

export interface AutonomousSourcingMoveReaderPort {
  readonly read: (
    request: AutonomousSourcingMoveReadRequest,
  ) => Promise<AutonomousSourcingMoveReadOutcome>;
}

// ---------------------------------------------------------------------------
// The worker's doors
// ---------------------------------------------------------------------------

/** One result still to read, with the employment its tenure is worked out from and nothing else. */
export type AutonomousSourcingMovePendingResult = Readonly<{
  resultId: string;
  personId: string;
  profile: Readonly<{
    schemaVersion: number | null;
    currentEmployment: readonly Readonly<Record<string, unknown>>[];
    pastEmployment: readonly Readonly<Record<string, unknown>>[];
  }>;
}>;

export type LoadAutonomousSourcingMoveReadStagePortResult =
  | Readonly<{
      outcome: "loaded";
      promptVersionId: string;
      pending: readonly AutonomousSourcingMovePendingResult[];
      /** Every result still to read, which may be more than the pending list holds. */
      remaining: number;
    }>
  | Readonly<{ outcome: "disabled" }>
  | Readonly<{
      outcome: "prompt_unavailable" | "stale" | "not_found" | "invalid_request";
    }>;

export type BeginAutonomousSourcingMoveReadCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  resultId: string;
  facts: readonly AutonomousSourcingMoveFact[];
  /** The UTC day the employer's facts were read. */
  signalsAsOf: string;
}>;

/** Outcomes that end the round's willingness stage with a skip reason. */
export type AutonomousSourcingMoveReadStopOutcome =
  | "role_inactive"
  | "prompt_unavailable"
  | "cycle_cap_reached"
  | "monthly_cap_reached";

export type BeginAutonomousSourcingMoveReadPortResult =
  | Readonly<{
      outcome: "admitted";
      moveReadId: string;
      aiRunId: string;
      attemptNumber: number;
      promptVersionId: string;
      model: string;
      promptTemplate: string;
      jsonSchema: unknown;
      reasoningEffort: string | null;
      /** The facts the row holds, which the model reads. */
      facts: readonly AutonomousSourcingMoveFact[];
    }>
  | Readonly<{ outcome: "not_enough_data"; moveReadId: string }>
  | Readonly<{
      outcome:
        | "already_read"
        | "ineligible"
        | "busy"
        | "attempts_exhausted"
        | "disabled"
        | "invalid_request"
        | "stale"
        | "not_found"
        | AutonomousSourcingMoveReadStopOutcome;
    }>;

/** One answered read as the settle door stores it. */
export type AutonomousSourcingMoveReadAnswer =
  | Readonly<{
      status: "scored";
      score: number;
      band: AutonomousSourcingMoveBand;
      factors: readonly Readonly<{
        factId: string;
        direction: AutonomousSourcingMoveDirection;
        note: string;
      }>[];
      summary: string;
    }>
  | Readonly<{
      status: "invalid";
      invalidReason: AutonomousSourcingMoveReadInvalidReason;
    }>;

export type SettleAutonomousSourcingMoveReadCommand = Readonly<{
  moveReadId: string;
  claimToken: string;
  aiRunId: string;
  kind: "answered" | "provider_failed" | "reader_unavailable";
  /** Set for `answered` only. */
  answer: AutonomousSourcingMoveReadAnswer | null;
  /** Set for `provider_failed` and `reader_unavailable` only. */
  errorCode: DoorFailureCode | null;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type SettleAutonomousSourcingMoveReadPortResult =
  | Readonly<{
      outcome: "settled" | "replayed";
      status: "reading" | "scored" | "invalid" | "skipped" | "not_enough_data";
    }>
  | Readonly<{ outcome: "stale" | "invalid_request" | "not_found" }>;

export type CloseAutonomousSourcingMoveReadStagePortResult =
  | Readonly<{ outcome: "closed" | "replayed"; skippedCount: number }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

/** The worker's doors of the willingness stage. */
export interface AutonomousSourcingMoveReadWorkerPort {
  loadAutonomousSourcingMoveReadStage: (
    command: Readonly<{ cycleId: string; claimToken: string; limit: number }>,
  ) => Promise<LoadAutonomousSourcingMoveReadStagePortResult>;
  beginAutonomousSourcingMoveRead: (
    command: BeginAutonomousSourcingMoveReadCommand,
  ) => Promise<BeginAutonomousSourcingMoveReadPortResult>;
  /** Not fenced by the round's claim: the provider was paid either way. */
  settleAutonomousSourcingMoveRead: (
    command: SettleAutonomousSourcingMoveReadCommand,
  ) => Promise<SettleAutonomousSourcingMoveReadPortResult>;
  closeAutonomousSourcingMoveReadStage: (
    command: Readonly<{
      cycleId: string;
      claimToken: string;
      skipReason: AutonomousSourcingMoveReadSkipReason | null;
    }>,
  ) => Promise<CloseAutonomousSourcingMoveReadStagePortResult>;
}

type ClaimDoor = Pick<
  AutonomousSourcingPersonaCycleWorkerPort,
  "claimAutonomousSourcingPersonaCycle"
>;
type ReleaseDoor = Pick<
  AutonomousSourcingCycleWorkerPort,
  "releaseAutonomousSourcingCycle"
>;

const moveReadErrors = Object.freeze({
  closeRefused: "autonomous_sourcing_move_read_close_refused",
  loadRefused: "autonomous_sourcing_move_read_load_refused",
  settleRefused: "autonomous_sourcing_move_read_settle_refused",
});

// ---------------------------------------------------------------------------
// Tenure
// ---------------------------------------------------------------------------

/** What the person's own profile states about how long they have held jobs, and the employer's id. */
export type AutonomousSourcingMoveProfileTenure = Readonly<{
  employerTenureMonths: number | null;
  roleTenureMonths: number | null;
  /** The earlier employers' stints, most recent first, at most three; months only. */
  pastJobMonths: readonly number[];
  /** The Exa company id of the current employer: only a profile Exa found carries one. */
  employerExaCompanyId: string | null;
  currentTitle: string | null;
}>;

const exaProfileSchemaVersion = 5;

function latestEndOrder(
  left: PartialCalendarDate | null,
  right: PartialCalendarDate | null,
): number {
  return (right?.value ?? "").localeCompare(left?.value ?? "");
}

/**
 * The tenure facts of a profile, as of a UTC day. The employer's tenure is the whole stint at the
 * company of the current job, role tenure counts from the current job's start, and past jobs are the
 * other employers' stints, newest first. Never reads a name, a school, a location, text or the
 * career span: the sum of the past jobs is not sent beyond the three newest.
 */
export function toAutonomousSourcingMoveProfileTenure(
  profile: AutonomousSourcingMovePendingResult["profile"],
  asOf: string,
): AutonomousSourcingMoveProfileTenure {
  const read = readProfile({
    currentEmployment: profile.currentEmployment,
    pastEmployment: profile.pastEmployment,
    schemaVersion: profile.schemaVersion,
  });
  const asOfDate: PartialCalendarDate = Object.freeze({
    precision: "day",
    value: asOf,
  });
  const current = currentEmployerEntry(read);
  if (current === null) {
    return Object.freeze({
      currentTitle: null,
      employerExaCompanyId: null,
      employerTenureMonths: null,
      pastJobMonths: Object.freeze([]),
      roleTenureMonths: null,
    });
  }
  const stints = buildEmployerStints(read, asOfDate);
  const currentStint =
    current.providerCompanyId === null
      ? undefined
      : stints.find(
          (stint) =>
            stint.isCurrent &&
            stint.providerCompanyId === current.providerCompanyId,
        );
  const roleStart = selectCurrentRoleEntry(read)?.startDate ?? null;
  const pastJobMonths = stints
    .filter((stint) => !stint.isCurrent && stint.knownSpanMonths !== null)
    .sort((left, right) => latestEndOrder(left.latestEnd, right.latestEnd))
    .slice(0, 3)
    .map((stint) => stint.knownSpanMonths as number);
  return Object.freeze({
    currentTitle: current.title,
    employerExaCompanyId:
      read.schemaVersion === exaProfileSchemaVersion
        ? current.providerCompanyId
        : null,
    employerTenureMonths: currentStint?.knownSpanMonths ?? null,
    pastJobMonths: Object.freeze(pastJobMonths),
    roleTenureMonths:
      roleStart === null ? null : monthsBetween(roleStart, asOfDate),
  });
}

// ---------------------------------------------------------------------------
// The step
// ---------------------------------------------------------------------------

export type AutonomousSourcingMoveReadStepDependencies = Readonly<{
  doors: AutonomousSourcingMoveReadWorkerPort & ClaimDoor & ReleaseDoor;
  reader: AutonomousSourcingMoveReaderPort;
  signals: AutonomousSourcingMoveSignalSource;
  clock?: AiRunClock;
  now?: () => Date;
  /** How long one step may spend before it yields. Defaults to 450 seconds. */
  budgetMilliseconds?: number;
  /** How many results run at once. Defaults to eight. */
  waveSize?: number;
}>;

export type AutonomousSourcingMoveReadStopReason =
  AutonomousSourcingMoveReadStopOutcome | "disabled" | "reader_unavailable";

export type AutonomousSourcingMoveReadStepResult = Readonly<{
  /**
   * `moves_done`: every result was handled, or a stop reason ended the stage. `moves_yielded`: the
   * step ran out of time with results left, so a later step continues. `moves_backoff`: the provider
   * rate-limited the reader, so the next step waits until `retryAt`.
   */
  outcome:
    | "moves_done"
    | "moves_yielded"
    | "moves_backoff"
    | "busy"
    | "stale"
    | "not_found";
  stopReason: AutonomousSourcingMoveReadStopReason | null;
  /** Results that reached a final answer this step, by kind. */
  scored: number;
  notEnoughData: number;
  invalid: number;
  /** Results a call that could not be asked or failed twice ended skipped this step. */
  skipped: number;
  /** Model calls this step made. */
  calls: number;
  /** Results this step left for a later step or the close. */
  remaining: number;
  /** When a busy lease ends, or when a rate-limited reader may be asked again. */
  retryAt: string | null;
}>;

/** A result starts only when its two calls (90 seconds each) and the settling still fit. */
const resultMarginMilliseconds = 120_000;
const defaultBudgetMilliseconds = 450_000;
const defaultWaveSize = 8;
const rateLimitBackoffMilliseconds = 30_000;
const stageLimit = 50;

function stepResult(
  outcome: AutonomousSourcingMoveReadStepResult["outcome"],
  fields: Partial<Omit<AutonomousSourcingMoveReadStepResult, "outcome">> = {},
): AutonomousSourcingMoveReadStepResult {
  return Object.freeze({
    calls: 0,
    invalid: 0,
    notEnoughData: 0,
    remaining: 0,
    retryAt: null,
    scored: 0,
    skipped: 0,
    stopReason: null,
    ...fields,
    outcome,
  });
}

/** The first that applies wins when two results of one wave stop for different reasons. */
const stopPrecedence: readonly AutonomousSourcingMoveReadStopReason[] = [
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "prompt_unavailable",
  "reader_unavailable",
];

const stopOutcomes: ReadonlySet<string> = new Set([
  "role_inactive",
  "prompt_unavailable",
  "cycle_cap_reached",
  "monthly_cap_reached",
]);

type Admitted = Extract<
  BeginAutonomousSourcingMoveReadPortResult,
  { outcome: "admitted" }
>;

type ResultRun = Readonly<{
  scored: number;
  notEnoughData: number;
  invalid: number;
  skipped: number;
  calls: number;
  stopReason: AutonomousSourcingMoveReadStopReason | null;
  /** The attempt that was rate-limited, when one was. */
  rateLimitedAttempt: number | null;
  /** True once the result needs nothing more this step. */
  finished: boolean;
  stale: boolean;
}>;

function toAnswer(
  resolution: AutonomousSourcingMoveReadResolution,
): AutonomousSourcingMoveReadAnswer {
  if (resolution.status === "invalid") {
    return Object.freeze({
      invalidReason: resolution.invalidReason,
      status: "invalid",
    });
  }
  return Object.freeze({
    band: resolution.band,
    factors: resolution.factors,
    score: resolution.score,
    status: "scored",
    summary: resolution.summary,
  });
}

/**
 * Reads one result: its tenure from the profile, the employer's facts from the port, the begin door,
 * the model and the settle door. A provider failure on the first attempt is tried once more when the
 * budget allows. A throw from the settle door propagates: the row stays open, and the next claim
 * settles it as interrupted instead of sending it again.
 */
async function runResult(
  dependencies: AutonomousSourcingMoveReadStepDependencies,
  claim: Readonly<{ claimToken: string }>,
  cycleId: string,
  pending: AutonomousSourcingMovePendingResult,
  asOf: string,
  hasBudgetForAnAttempt: () => boolean,
): Promise<ResultRun> {
  const clock = dependencies.clock ?? systemAiRunClock;
  const { doors } = dependencies;
  let scored = 0;
  let notEnoughData = 0;
  let invalid = 0;
  let skipped = 0;
  let calls = 0;
  const run = (fields: Partial<ResultRun>): ResultRun =>
    Object.freeze({
      calls,
      finished: false,
      invalid,
      notEnoughData,
      rateLimitedAttempt: null,
      scored,
      skipped,
      stale: false,
      stopReason: null,
      ...fields,
    });

  const tenure = toAutonomousSourcingMoveProfileTenure(pending.profile, asOf);
  const signals = await dependencies.signals.readAutonomousSourcingMoveSignals({
    asOf,
    currentTitle: tenure.currentTitle,
    cycleId,
    employerExaCompanyId: tenure.employerExaCompanyId,
    personId: pending.personId,
    resultId: pending.resultId,
  });
  const facts = buildAutonomousSourcingMoveFacts({
    asOf: signals.asOf,
    company: signals.company,
    employerTenureMonths: tenure.employerTenureMonths,
    pastJobMonths: tenure.pastJobMonths,
    roleTenureMonths: tenure.roleTenureMonths,
    talent: signals.talent,
  });

  const callReader = async (
    admitted: Admitted,
  ): Promise<AutonomousSourcingMoveReadOutcome> => {
    try {
      return await dependencies.reader.read({
        input: Object.freeze({ facts: admitted.facts }),
        jsonSchema: admitted.jsonSchema,
        model: admitted.model,
        promptTemplate: admitted.promptTemplate,
        reasoningEffort: admitted.reasoningEffort,
      });
    } catch {
      return {
        errorCode: "provider_unknown_failure",
        outcome: "failed",
        retryable: false,
      };
    }
  };

  /** Settles one call; a refusal throws after the call is paid. */
  const settle = async (
    admitted: Admitted,
    outcome: AutonomousSourcingMoveReadOutcome,
    fields: Pick<
      SettleAutonomousSourcingMoveReadCommand,
      "answer" | "errorCode" | "kind"
    >,
  ): Promise<
    | Extract<
        SettleAutonomousSourcingMoveReadPortResult,
        { outcome: "settled" | "replayed" }
      >
    | Readonly<{ outcome: "stale" }>
  > => {
    const settled = await doors.settleAutonomousSourcingMoveRead({
      ...fields,
      aiRunId: admitted.aiRunId,
      claimToken: claim.claimToken,
      cost: priceOpenAiRun(admitted.model, outcome.usage ?? null, clock),
      inputTokenCount: outcome.inputTokenCount ?? 0,
      moveReadId: admitted.moveReadId,
      outputTokenCount: outcome.outputTokenCount ?? 0,
    });
    if (settled.outcome === "stale") return Object.freeze({ outcome: "stale" });
    if (settled.outcome !== "settled" && settled.outcome !== "replayed") {
      // The call was paid and the answer cannot be kept, so retrying the step must not send the
      // result again as the same attempt: it stays open until the next claim interrupts it.
      throw new Error(moveReadErrors.settleRefused);
    }
    if (settled.outcome === "settled") {
      if (settled.status === "scored") scored += 1;
      else if (settled.status === "invalid") invalid += 1;
      else if (settled.status === "skipped") skipped += 1;
    }
    return settled;
  };

  let attempts = 0;
  while (attempts < autonomousSourcingMoveReadMaximumAttempts) {
    if (attempts > 0 && !hasBudgetForAnAttempt()) return run({});
    attempts += 1;
    const begun = await doors.beginAutonomousSourcingMoveRead({
      claimToken: claim.claimToken,
      cycleId,
      facts,
      resultId: pending.resultId,
      signalsAsOf: signals.asOf,
    });
    if (begun.outcome === "not_enough_data") {
      notEnoughData += 1;
      return run({ finished: true });
    }
    if (
      begun.outcome === "already_read" ||
      begun.outcome === "ineligible" ||
      begun.outcome === "attempts_exhausted"
    ) {
      return run({ finished: true });
    }
    if (begun.outcome === "disabled") {
      return run({ finished: true, stopReason: "disabled" });
    }
    if (stopOutcomes.has(begun.outcome)) {
      return run({
        stopReason: begun.outcome as AutonomousSourcingMoveReadStopOutcome,
      });
    }
    if (begun.outcome !== "admitted") return run({ stale: true });

    const outcome = await callReader(begun);
    calls += 1;
    if (outcome.outcome === "succeeded") {
      const settled = await settle(begun, outcome, {
        answer: toAnswer(
          resolveAutonomousSourcingMoveReadOutput(outcome.output, begun.facts),
        ),
        errorCode: null,
        kind: "answered",
      });
      return settled.outcome === "stale"
        ? run({ stale: true })
        : run({ finished: true });
    }
    if (outcome.errorCode === "autonomous_sourcing_move_read_output_invalid") {
      const settled = await settle(begun, outcome, {
        answer: Object.freeze({
          invalidReason: "output_invalid",
          status: "invalid",
        }),
        errorCode: null,
        kind: "answered",
      });
      return settled.outcome === "stale"
        ? run({ stale: true })
        : run({ finished: true });
    }
    if (readerUnavailableCodes.has(outcome.errorCode)) {
      const settled = await settle(begun, outcome, {
        answer: null,
        errorCode: outcome.errorCode as DoorFailureCode,
        kind: "reader_unavailable",
      });
      return settled.outcome === "stale"
        ? run({ stale: true })
        : run({ finished: true, stopReason: "reader_unavailable" });
    }
    const settled = await settle(begun, outcome, {
      answer: null,
      errorCode: outcome.errorCode as DoorFailureCode,
      kind: "provider_failed",
    });
    if (settled.outcome === "stale") return run({ stale: true });
    if (settled.status !== "reading") return run({ finished: true });
    if (outcome.errorCode === "provider_rate_limited") {
      return run({ rateLimitedAttempt: begun.attemptNumber });
    }
  }
  return run({});
}

/**
 * Reads the results of a round under its claim and releases the claim, so the next step claims
 * cleanly. It asks the stage for the results still to read (strong first), reads them eight at a
 * time while the budget holds, and never finalizes the round. The claim token stays inside this step.
 *
 * A stop outcome (Role inactive, a cap, the prompt retired) or a reader that is not configured or
 * not allowed ends the stage and leaves the rest for the close door. A rate limit ends the step with a
 * time to come back. Whether the policy switched the read off, and which results qualify, are the
 * database's answers, not this step's.
 */
export async function runAutonomousSourcingMoveReadStep(
  dependencies: AutonomousSourcingMoveReadStepDependencies,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingMoveReadStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const waveSize = Math.max(1, dependencies.waveSize ?? defaultWaveSize);
  const startedAt = now().getTime();
  const { doors } = dependencies;
  const { cycleId } = command;
  const hasBudgetForAResult = () =>
    now().getTime() - startedAt + resultMarginMilliseconds <= budget;

  const claim = await doors.claimAutonomousSourcingPersonaCycle(cycleId, {
    refreshTargets: false,
  });
  if (claim.outcome === "busy") {
    return stepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return stepResult(claim.outcome);

  const leave = async (
    outcome: AutonomousSourcingMoveReadStepResult["outcome"],
    fields: Partial<Omit<AutonomousSourcingMoveReadStepResult, "outcome">> = {},
  ) => {
    const released = await doors.releaseAutonomousSourcingCycle({
      claimToken: claim.claimToken,
      cycleId,
    });
    return released.outcome === "released"
      ? stepResult(outcome, fields)
      : stepResult("stale");
  };
  const asOf = now().toISOString().slice(0, 10);

  let scored = 0;
  let notEnoughData = 0;
  let invalid = 0;
  let skipped = 0;
  let calls = 0;
  let unfinished = 0;
  let beyondLimit = 0;
  let stopReason: AutonomousSourcingMoveReadStopReason | null = null;
  let backoffAttempt: number | null = null;
  let remaining = 0;

  // Each pass reads the stage once and works through what it lists; a pass that finished nothing
  // ends the step, so a result no door will take cannot keep it loading the same list.
  for (;;) {
    const loaded = await doors.loadAutonomousSourcingMoveReadStage({
      claimToken: claim.claimToken,
      cycleId,
      limit: stageLimit,
    });
    if (loaded.outcome === "disabled") {
      return leave("moves_done", { stopReason: "disabled" });
    }
    if (loaded.outcome === "prompt_unavailable") {
      return leave("moves_done", { stopReason: "prompt_unavailable" });
    }
    if (loaded.outcome !== "loaded") {
      await doors.releaseAutonomousSourcingCycle({
        claimToken: claim.claimToken,
        cycleId,
      });
      if (loaded.outcome === "stale" || loaded.outcome === "not_found") {
        return stepResult(loaded.outcome);
      }
      throw new Error(moveReadErrors.loadRefused);
    }

    const queue = [...loaded.pending];
    beyondLimit = Math.max(0, loaded.remaining - loaded.pending.length);
    unfinished = 0;
    let finishedInPass = 0;
    while (queue.length > 0 && stopReason === null && backoffAttempt === null) {
      if (!hasBudgetForAResult()) break;
      const wave = queue.splice(0, waveSize);
      const settled = await Promise.allSettled(
        wave.map((entry) =>
          runResult(
            dependencies,
            claim,
            cycleId,
            entry,
            asOf,
            hasBudgetForAResult,
          ),
        ),
      );
      // Every result of the wave settles before a failure is raised, so none is left running
      // without its outcome being read.
      const rejected = settled.find(
        (entry): entry is PromiseRejectedResult => entry.status === "rejected",
      );
      if (rejected !== undefined) throw rejected.reason;
      for (const entry of settled) {
        if (entry.status !== "fulfilled") continue;
        const result = entry.value;
        if (result.stale) return stepResult("stale");
        scored += result.scored;
        notEnoughData += result.notEnoughData;
        invalid += result.invalid;
        skipped += result.skipped;
        calls += result.calls;
        if (result.finished) finishedInPass += 1;
        else unfinished += 1;
        if (result.stopReason !== null) {
          if (
            stopReason === null ||
            stopPrecedence.indexOf(result.stopReason) <
              stopPrecedence.indexOf(stopReason)
          ) {
            stopReason = result.stopReason;
          }
        }
        if (result.rateLimitedAttempt !== null) {
          backoffAttempt = Math.max(
            backoffAttempt ?? 0,
            result.rateLimitedAttempt,
          );
        }
      }
    }
    remaining = queue.length + unfinished + beyondLimit;
    const moreToLoad =
      queue.length === 0 &&
      beyondLimit > 0 &&
      stopReason === null &&
      backoffAttempt === null &&
      finishedInPass > 0 &&
      hasBudgetForAResult();
    if (!moreToLoad) break;
  }

  const totals = {
    calls,
    invalid,
    notEnoughData,
    remaining,
    scored,
    skipped,
  };
  if (backoffAttempt !== null) {
    return leave("moves_backoff", {
      ...totals,
      retryAt: new Date(
        now().getTime() + rateLimitBackoffMilliseconds * backoffAttempt,
      ).toISOString(),
      stopReason,
    });
  }
  return leave(
    remaining > 0 && stopReason === null ? "moves_yielded" : "moves_done",
    { ...totals, stopReason },
  );
}

// ---------------------------------------------------------------------------
// Closing the stage
// ---------------------------------------------------------------------------

export type AutonomousSourcingMoveReadCloseStepResult =
  | Readonly<{ outcome: "closed" | "replayed"; skippedCount: number }>
  | Readonly<{ outcome: "busy"; retryAt: string | null }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/**
 * Ends the willingness stage of the round: claim, close, release inside one step so the claim token
 * never leaves it. The claim settles what a dead holder left in the air first, and the close door
 * interrupts any call still open and writes a skipped row, with the reason the stage stopped for, for
 * each result no call reached, so the card can say the score is not available. A refusal is a
 * defect that throws.
 */
export async function closeAutonomousSourcingMoveReadStageStep(
  doors: Pick<
    AutonomousSourcingMoveReadWorkerPort,
    "closeAutonomousSourcingMoveReadStage"
  > &
    ClaimDoor &
    ReleaseDoor,
  command: Readonly<{
    cycleId: string;
    skipReason: AutonomousSourcingMoveReadSkipReason | null;
  }>,
): Promise<AutonomousSourcingMoveReadCloseStepResult> {
  const claim = await doors.claimAutonomousSourcingPersonaCycle(
    command.cycleId,
    { refreshTargets: false },
  );
  if (claim.outcome === "busy") {
    return Object.freeze({ outcome: "busy" as const, retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") {
    return Object.freeze({ outcome: claim.outcome });
  }
  const closed = await doors.closeAutonomousSourcingMoveReadStage({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
    skipReason: command.skipReason,
  });
  if (closed.outcome === "invalid_request") {
    await doors.releaseAutonomousSourcingCycle({
      claimToken: claim.claimToken,
      cycleId: command.cycleId,
    });
    throw new Error(moveReadErrors.closeRefused);
  }
  const released = await doors.releaseAutonomousSourcingCycle({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
  });
  if (!("skippedCount" in closed)) {
    return Object.freeze({ outcome: closed.outcome });
  }
  if (released.outcome !== "released") {
    return Object.freeze({ outcome: "stale" as const });
  }
  return Object.freeze({
    outcome: closed.outcome,
    skippedCount: closed.skippedCount,
  });
}

// ---------------------------------------------------------------------------
// The Member's read
// ---------------------------------------------------------------------------

/** Why a result has no score to show. */
export type AutonomousSourcingMoveNotAvailableReason =
  | "not_enough_data"
  | "invalid"
  | "redacted"
  | AutonomousSourcingMoveReadSkipReason;

export type AutonomousSourcingMoveReadView = Readonly<{
  resultId: string;
  status: "scored" | "not_enough_data" | "invalid" | "skipped";
  score: number | null;
  band: AutonomousSourcingMoveBand | null;
  /** Each factor with the fact it cites, and no fact it does not. */
  factors: readonly Readonly<{
    factId: string;
    direction: AutonomousSourcingMoveDirection;
    note: string;
    fact: AutonomousSourcingMoveFact;
  }>[];
  summary: string | null;
  /** The UTC day the employer's facts were read. */
  signalsAsOf: string | null;
  notAvailableReason: AutonomousSourcingMoveNotAvailableReason | null;
}>;

export type LoadAutonomousSourcingMoveReadsPortResult =
  | Readonly<{
      outcome: "loaded";
      /** False when the current policy switched the read off: the section is hidden. */
      enabled: boolean;
      reads: readonly AutonomousSourcingMoveReadView[];
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "role_not_found" | "invalid_request";
    }>;

export interface AutonomousSourcingMoveReadQueryPort {
  loadAutonomousSourcingMoveReads: (
    actor: AutonomousSourcingActor,
    roleId: string,
    resultIds: readonly string[],
  ) => Promise<LoadAutonomousSourcingMoveReadsPortResult>;
}

/** The most results one read may ask about. */
export const autonomousSourcingMoveReadsMaximumResults = 200;

/**
 * The willingness reads of the results a Member is looking at, for the Client Placement Lead's card.
 * A result with no read, or one the card should not show, simply has no entry. The ids are checked
 * and de-duplicated before the database is asked.
 */
export async function loadAutonomousSourcingMoveReads(
  port: AutonomousSourcingMoveReadQueryPort,
  actor: AutonomousSourcingActor,
  roleId: string,
  resultIds: readonly string[],
): Promise<LoadAutonomousSourcingMoveReadsPortResult> {
  if (!isUuid(actor.actorMemberId) || !isUuid(actor.actorAuthUserId)) {
    return Object.freeze({ outcome: "actor_forbidden" });
  }
  const unique = [...new Set(resultIds)];
  if (
    !isUuid(roleId) ||
    unique.length > autonomousSourcingMoveReadsMaximumResults ||
    !unique.every((id) => isUuid(id))
  ) {
    return Object.freeze({ outcome: "invalid_request" });
  }
  return Object.freeze(
    await port.loadAutonomousSourcingMoveReads(actor, roleId, unique),
  );
}
