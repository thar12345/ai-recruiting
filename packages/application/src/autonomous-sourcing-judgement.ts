/**
 * PRO-635. The judge stage of an autonomous sourcing cycle: each stored profile
 * is read against the cycle's pinned Role Brain by a model that returns a reading
 * for every must-have, the anti-patterns it found, a verdict and one sentence of
 * reason. The model call is the one paid side effect, so the order around it is
 * fixed: persist the intent (the stage claim saves each batch of profiles before
 * any call, and the begin door writes the AI run and claims the batch), call,
 * then persist what it cost and returned (the settle door). A crash between the
 * two leaves the batch claimed, and the next claim settles it as interrupted and
 * charged instead of sending it again as the same attempt.
 *
 * Code decides what an answer is worth: output that does not match the contract,
 * leaves a profile or a must-have unanswered, names an unknown anti-pattern or
 * writes a reason that mentions age or gender is invalid, and the rest goes
 * through `boundAutonomousVerdict`. The judge never sees a name, a link, a photo,
 * a school date or any identifier: it is given the identity-stripped profile
 * projection under short refs, and the ids it answers with are mapped back here.
 *
 * PRO-671. The judge also reads where each person sits against the seniority band of
 * the Role Brain version the cycle pinned, and a person below or above it is `no`: the
 * band can only lower a verdict. The level comes from the title of the role the person
 * holds now, and when that title states none, from the months of professional experience
 * the work dates give. Neither reaches the model, and the months are never shown. A
 * version with no band leaves every verdict as the other rules made it.
 *
 * A step carries counts and codes only: no reason, evidence or profile leaves it.
 */

import {
  autonomousSourcingJudgeOutputSchema,
  autonomousSourcingJudgementProtectedAttributeFindings,
  autonomousSourcingJudgementLimits,
  autonomousSourcingTextMentionsProtectedAttribute,
  textMentionsProtectedAttribute,
  type AutonomousSourcingJudgementInvalidReason,
} from "@provena/contracts";
import {
  autonomousProfileTexts,
  autonomousSourcingLearningExamplesCeiling,
  autonomousSourcingLearningLinesCeiling,
  boundAutonomousVerdict,
  readAutonomousSourcingSeniority,
  redactPersonalData,
  type AiRunCost,
  type AutonomousSourcingLearningExampleKind,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewReasonCode,
  type AutonomousSourcingSeniorityReading,
  type AutonomousSourcingStoredAntiPatternHit,
  type AutonomousSourcingStoredReading,
  type AutonomousSourcingVerdict,
  type ModelUsage,
  type PartialCalendarDate,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import type {
  AutonomousSourcingCycleWorkerPort,
  AutonomousSourcingStopReason,
} from "./autonomous-sourcing-cycle.ts";
import { currentEmployerEntry, readProfile } from "./sourcing-profile-facts.ts";
import { toJudgeProfile } from "./sourcing-profile-projection.ts";
import { professionalExperienceMonths } from "./sourcing-professional-experience.ts";

// ---------------------------------------------------------------------------
// The judge
// ---------------------------------------------------------------------------

/** A Role Brain item the judge may read, under the short id it answers with. */
export type AutonomousSourcingJudgeBrainItem = Readonly<{
  /** `m1`, `m2` for a must-have and `a1`, `a2` for an anti-pattern. */
  id: string;
  text: string;
}>;

/**
 * A decision a Member made that the Role's learnings keep as an example: what
 * was decided, what the judge had said and the Member's quick picks. It carries
 * no note, no profile and no name, so the judge learns from the pattern and not
 * from a person.
 */
export type AutonomousSourcingJudgeExample = Readonly<{
  kind: AutonomousSourcingLearningExampleKind;
  outcome: AutonomousSourcingReviewDecision;
  judgeVerdict: AutonomousSourcingVerdict | null;
  quickPicks: readonly AutonomousSourcingReviewReasonCode[];
}>;

/**
 * What the judge is given. Nothing else, so the adapter cannot leak what it was
 * never given: no salary, selling point, target company, person, result or Role
 * Brain identifier. The learnings are the lines of the learnings version the
 * cycle pinned, each screened for protected attributes and masked for personal
 * data, and the examples are decisions without a note or a profile; both are
 * empty for a Role that has no learnings.
 */
export type AutonomousSourcingJudgeInput = Readonly<{
  roleBrain: Readonly<{
    mustHaves: readonly AutonomousSourcingJudgeBrainItem[];
    antiPatterns: readonly AutonomousSourcingJudgeBrainItem[];
    niceToHaves: readonly string[];
    targetBackgrounds: readonly string[];
    seniority: readonly string[];
    locationRule: readonly string[];
  }>;
  learnings: readonly string[];
  examples: readonly AutonomousSourcingJudgeExample[];
  profiles: readonly Readonly<{
    /** `p1`, `p2` and so on within the batch. */
    ref: string;
    profile: unknown;
  }>[];
}>;

export type AutonomousSourcingProfileJudgeRequest = Readonly<{
  input: AutonomousSourcingJudgeInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  /** The stored prompt's effort; the adapter falls back to medium when it is null. */
  reasoningEffort: string | null;
}>;

/**
 * Every code a judge attempt may fail with. The provider codes are the triage
 * classifier's taxonomy, so one OpenAI failure mapping serves every adapter. The
 * SQL doors hold the same closed list less the output-invalid code, which the
 * code reports as invalid rows.
 */
export const autonomousSourcingJudgementFailureCodes = Object.freeze([
  "autonomous_sourcing_judgement_output_invalid",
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

export type AutonomousSourcingJudgementFailureCode =
  (typeof autonomousSourcingJudgementFailureCodes)[number];

type DoorFailureCode = Exclude<
  AutonomousSourcingJudgementFailureCode,
  "autonomous_sourcing_judgement_output_invalid"
>;

/**
 * `output` is unknown because the adapter is not trusted to have validated it:
 * the stage parses it with the contracts schema, and a rejection is invalid
 * output, never repaired.
 */
export type AutonomousSourcingProfileJudgeOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the stage prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: AutonomousSourcingJudgementFailureCode;
      outcome: "failed";
      retryable: boolean;
      /** Present when the call was paid for, as for a truncated or malformed answer. */
      inputTokenCount?: number;
      outputTokenCount?: number;
      usage?: ModelUsage | null;
    }>;

export interface AutonomousSourcingProfileJudgePort {
  readonly judge: (
    request: AutonomousSourcingProfileJudgeRequest,
  ) => Promise<AutonomousSourcingProfileJudgeOutcome>;
}

// ---------------------------------------------------------------------------
// Worker doors
// ---------------------------------------------------------------------------

export type PinAutonomousSourcingJudgementPromptPortResult =
  | Readonly<{ outcome: "pinned" | "replayed"; promptVersionId: string }>
  | Readonly<{ outcome: "unavailable" | "stale" | "not_found" }>;

export type AutonomousSourcingPendingJudgementBatch = Readonly<{
  batchId: string;
  batchIndex: number;
  /** Attempts already made this cycle, at most one for a batch still queued. */
  attemptCount: number;
}>;

export type ClaimAutonomousSourcingJudgementStagePortResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      /** The queued batches, in plan order. */
      pending: readonly AutonomousSourcingPendingJudgementBatch[];
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" | "prompt_unavailable" }>;

export type BeginAutonomousSourcingJudgementBatchCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  batchId: string;
}>;

/** The Role Brain sections the judge reads, with the stable key of each item. */
export type AutonomousSourcingJudgementBrain = Readonly<{
  mustHaves: readonly Readonly<{ stableKey: string; text: string }>[];
  antiPatterns: readonly Readonly<{ stableKey: string; text: string }>[];
  niceToHaves: readonly Readonly<{ text: string }>[];
  targetBackgrounds: readonly Readonly<{ text: string }>[];
  seniority: readonly Readonly<{ text: string }>[];
  locationRule: readonly Readonly<{ text: string }>[];
  /** Every must-have of the pinned version: a judgement answers all of them. */
  mustHaveKeys: readonly string[];
}>;

export type AutonomousSourcingJudgementRow = Readonly<{
  resultId: string;
  profileSnapshotId: string;
  profileJson: Readonly<Record<string, unknown>>;
}>;

/** Outcomes that end the cycle's judging with a stop reason. */
export type AutonomousSourcingJudgementStopOutcome =
  | "role_inactive"
  | "prompt_unavailable"
  | "cycle_cap_reached"
  | "monthly_cap_reached";

export type BeginAutonomousSourcingJudgementBatchPortResult =
  | Readonly<{
      outcome: "admitted";
      batchClaimToken: string;
      aiRunId: string;
      attemptNumber: number;
      promptVersionId: string;
      model: string;
      promptTemplate: string;
      jsonSchema: unknown;
      reasoningEffort: string | null;
      projectionVersion: number;
      roleBrain: AutonomousSourcingJudgementBrain;
      /** The learnings version the cycle pinned; null when the Role had none. */
      learningsVersionId: string | null;
      /** That version's lines in order, as stored. */
      learnings: readonly string[];
      /** That version's examples, without a note or a profile. */
      examples: readonly AutonomousSourcingJudgeExample[];
      /**
       * The seniority band of the Role Brain version the cycle pinned, or null
       * when that version has none. It is read here for the code's verdict
       * rules and is not part of what the model is given.
       */
      seniorityBand: RoleBrainSeniorityBand | null;
      rows: readonly AutonomousSourcingJudgementRow[];
    }>
  | Readonly<{
      outcome:
        | "invalid_request"
        | "stale"
        | "not_found"
        | "already_settled"
        | "busy"
        | AutonomousSourcingJudgementStopOutcome;
    }>;

export type AutonomousSourcingJudgementSettleOutcome =
  "answered" | "provider_failed" | "judge_unavailable";

/** One answered profile as the settle door stores it. */
export type AutonomousSourcingJudgementSettleRow =
  | Readonly<{
      status: "judged";
      resultId: string;
      modelVerdict: AutonomousSourcingVerdict;
      verdict: AutonomousSourcingVerdict;
      mustHaveReadings: readonly AutonomousSourcingStoredReading[];
      antiPatternHits: readonly AutonomousSourcingStoredAntiPatternHit[];
      reason: string;
      /** The ladder level the current title states; null when it states none or there is no band. */
      seniorityLevel: AutonomousSourcingSeniorityReading["level"];
      /** Null only when the pinned version has no band. */
      seniorityFit: AutonomousSourcingSeniorityReading["fit"];
    }>
  | Readonly<{
      status: "invalid";
      resultId: string;
      invalidReason: AutonomousSourcingJudgementInvalidReason;
    }>;

export type SettleAutonomousSourcingJudgementBatchCommand = Readonly<{
  batchId: string;
  batchClaimToken: string;
  aiRunId: string;
  outcome: AutonomousSourcingJudgementSettleOutcome;
  /** Set for `answered` only. */
  rows: readonly AutonomousSourcingJudgementSettleRow[] | null;
  /** Set for `provider_failed` and `judge_unavailable` only. */
  errorCode: DoorFailureCode | null;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type AutonomousSourcingJudgementBatchStatus =
  "queued" | "claimed" | "persisted" | "failed";

export type SettleAutonomousSourcingJudgementBatchPortResult =
  | Readonly<{
      outcome: "settled" | "replayed";
      judgedCount: number;
      queuedCount: number;
      hiddenCount: number;
      invalidCount: number;
      notJudgedCount: number;
      batchStatus: AutonomousSourcingJudgementBatchStatus;
    }>
  | Readonly<{ outcome: "stale" | "invalid_request" | "not_found" }>;

export interface AutonomousSourcingJudgementWorkerPort {
  /** Spends nothing: a cycle with no active judge prompt ends before anything is paid. */
  pinAutonomousSourcingJudgementPrompt: (
    cycleId: string,
  ) => Promise<PinAutonomousSourcingJudgementPromptPortResult>;
  claimAutonomousSourcingJudgementStage: (
    cycleId: string,
  ) => Promise<ClaimAutonomousSourcingJudgementStagePortResult>;
  beginAutonomousSourcingJudgementBatch: (
    command: BeginAutonomousSourcingJudgementBatchCommand,
  ) => Promise<BeginAutonomousSourcingJudgementBatchPortResult>;
  /** Not fenced by the cycle claim: the provider was paid either way. */
  settleAutonomousSourcingJudgementBatch: (
    command: SettleAutonomousSourcingJudgementBatchCommand,
  ) => Promise<SettleAutonomousSourcingJudgementBatchPortResult>;
}

// ---------------------------------------------------------------------------
// Worker: the prompt gate
// ---------------------------------------------------------------------------

export type AutonomousSourcingJudgementGateResult =
  "available" | "unavailable" | "stale" | "not_found";

/**
 * Whether the cycle may judge at all, and which prompt version every batch of it
 * will read. `unavailable` ends the cycle as not available before any lookup,
 * persona or search is paid for.
 */
export async function pinAutonomousSourcingJudgementPrompt(
  doors: Pick<
    AutonomousSourcingJudgementWorkerPort,
    "pinAutonomousSourcingJudgementPrompt"
  >,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingJudgementGateResult> {
  const pinned = await doors.pinAutonomousSourcingJudgementPrompt(
    command.cycleId,
  );
  return pinned.outcome === "pinned" || pinned.outcome === "replayed"
    ? "available"
    : pinned.outcome;
}

// ---------------------------------------------------------------------------
// What the judge is given
// ---------------------------------------------------------------------------

/**
 * The profile as the judge reads it: the identity-stripped judge projection
 * without an employer description, and without school dates. A graduation year
 * is a proxy for age, and years of experience come from the work dates, which
 * stay. Any change here bumps `autonomousJudgeProfileProjectionVersion`.
 */
export function toAutonomousJudgeProfile(
  profileJson: Record<string, unknown>,
): unknown {
  const projected = toJudgeProfile(profileJson, {
    currentEmployerDescription: null,
  }) as Record<string, unknown>;
  const schools = Array.isArray(projected.schools)
    ? (projected.schools as readonly Record<string, unknown>[]).map(
        (school) => ({ ...school, endDate: null, startDate: null }),
      )
    : [];
  return { ...projected, schools };
}

/** Role Brain text that mentions age or gender is never sent to the judge. */
function withoutProtectedText<T extends Readonly<{ text: string }>>(
  items: readonly T[],
): readonly T[] {
  return items.filter((item) => !textMentionsProtectedAttribute(item.text));
}

/**
 * Where the person sits against the band, from the title of the role they hold
 * now and from the work dates. `asOf` is the day the months are counted to. A
 * version with no band assesses nothing, so no date is read for it.
 */
function readProfileSeniority(
  profileJson: Readonly<Record<string, unknown>>,
  band: RoleBrainSeniorityBand | null,
  asOf: Date,
): AutonomousSourcingSeniorityReading {
  if (band === null)
    return readAutonomousSourcingSeniority({
      band,
      currentTitle: null,
      experienceMonths: null,
    });
  const profile = readProfile(profileJson);
  const asOfDay: PartialCalendarDate = {
    precision: "day",
    value: asOf.toISOString().slice(0, 10),
  };
  return readAutonomousSourcingSeniority({
    band,
    currentTitle: currentEmployerEntry(profile)?.title ?? null,
    experienceMonths: professionalExperienceMonths(profile, asOfDay),
  });
}

export type AutonomousJudgeMapping = Readonly<{
  /** The stable key each short id stands for. */
  mustHaveKeys: ReadonlyMap<string, string>;
  antiPatternKeys: ReadonlyMap<string, string>;
  /** Every must-have of the pinned version, sent or not. */
  allMustHaveKeys: readonly string[];
  /** Learning lines left out of the request: screened, blank or over the cap. */
  learningsDropped: number;
  profiles: ReadonlyMap<
    string,
    Readonly<{
      resultId: string;
      texts: readonly string[];
      /** Computed once for the batch's pinned band; not sent to the model. */
      seniority: AutonomousSourcingSeniorityReading;
    }>
  >;
}>;

/**
 * What a judge request is built from: the stored prompt and the pinned inputs of one
 * batch. A cycle's begin door and a replay's begin door both return these fields, so
 * both build the request, and read the answer, with the same code.
 */
export type AutonomousJudgeRequestSource = Pick<
  Extract<
    BeginAutonomousSourcingJudgementBatchPortResult,
    { outcome: "admitted" }
  >,
  | "examples"
  | "jsonSchema"
  | "learnings"
  | "model"
  | "promptTemplate"
  | "reasoningEffort"
  | "roleBrain"
  | "rows"
  | "seniorityBand"
>;

/**
 * The request for one attempt and the map back from its short ids. At most twenty
 * items of each list are sent (the door already cuts them), a must-have or
 * anti-pattern that mentions age or gender is left out and so reads `cant_tell`
 * or is never found. A learning line is sent only when it passes the screen a
 * Role's learnings pass, fail closed, after personal data is masked in it, so a
 * line that mentions a protected category never reaches the model even if it was
 * stored before a screen widened.
 *
 * `asOf` is the day the months of experience are counted to, which the caller
 * passes in so the code that decides a verdict never reads the clock.
 */
export function buildAutonomousJudgeRequest(
  begun: AutonomousJudgeRequestSource,
  asOf: Date,
): Readonly<{
  request: AutonomousSourcingProfileJudgeRequest;
  mapping: AutonomousJudgeMapping;
}> {
  const brain = begun.roleBrain;
  const mustHaveKeys = new Map<string, string>();
  const mustHaves = withoutProtectedText(brain.mustHaves)
    .slice(0, autonomousSourcingJudgementLimits.mustHavesMaximum)
    .map((item, index) => {
      const id = `m${String(index + 1)}`;
      mustHaveKeys.set(id, item.stableKey);
      return Object.freeze({ id, text: item.text });
    });
  const antiPatternKeys = new Map<string, string>();
  const antiPatterns = withoutProtectedText(brain.antiPatterns)
    .slice(0, autonomousSourcingJudgementLimits.antiPatternsMaximum)
    .map((item, index) => {
      const id = `a${String(index + 1)}`;
      antiPatternKeys.set(id, item.stableKey);
      return Object.freeze({ id, text: item.text });
    });
  const texts = (items: readonly Readonly<{ text: string }>[]) =>
    withoutProtectedText(items).map((item) => item.text);

  const learnings = begun.learnings
    .filter(
      (line) =>
        line.trim() !== "" &&
        !autonomousSourcingTextMentionsProtectedAttribute(line),
    )
    .slice(0, autonomousSourcingLearningLinesCeiling)
    .map((line) => redactPersonalData(line));
  const examples = begun.examples
    .slice(0, autonomousSourcingLearningExamplesCeiling)
    .map((example) =>
      Object.freeze({
        judgeVerdict: example.judgeVerdict,
        kind: example.kind,
        outcome: example.outcome,
        quickPicks: Object.freeze([...example.quickPicks]),
      }),
    );

  const profiles = new Map<
    string,
    Readonly<{
      resultId: string;
      texts: readonly string[];
      seniority: AutonomousSourcingSeniorityReading;
    }>
  >();
  const sent = begun.rows.map((row, index) => {
    const ref = `p${String(index + 1)}`;
    const profile = toAutonomousJudgeProfile(row.profileJson);
    profiles.set(
      ref,
      Object.freeze({
        resultId: row.resultId,
        seniority: readProfileSeniority(
          row.profileJson,
          begun.seniorityBand,
          asOf,
        ),
        texts: autonomousProfileTexts(profile),
      }),
    );
    return Object.freeze({ profile, ref });
  });

  return Object.freeze({
    mapping: Object.freeze({
      allMustHaveKeys: Object.freeze([...brain.mustHaveKeys]),
      antiPatternKeys,
      learningsDropped: begun.learnings.length - learnings.length,
      mustHaveKeys,
      profiles,
    }),
    request: Object.freeze({
      input: Object.freeze({
        examples: Object.freeze(examples),
        learnings: Object.freeze(learnings),
        profiles: Object.freeze(sent),
        roleBrain: Object.freeze({
          antiPatterns: Object.freeze(antiPatterns),
          locationRule: Object.freeze(texts(brain.locationRule)),
          mustHaves: Object.freeze(mustHaves),
          niceToHaves: Object.freeze(texts(brain.niceToHaves)),
          seniority: Object.freeze(texts(brain.seniority)),
          targetBackgrounds: Object.freeze(texts(brain.targetBackgrounds)),
        }),
      }),
      jsonSchema: begun.jsonSchema,
      model: begun.model,
      promptTemplate: begun.promptTemplate,
      reasoningEffort: begun.reasoningEffort,
    }),
  });
}

// ---------------------------------------------------------------------------
// What the judge returned
// ---------------------------------------------------------------------------

function invalidRows(
  mapping: AutonomousJudgeMapping,
  reason: AutonomousSourcingJudgementInvalidReason,
): readonly AutonomousSourcingJudgementSettleRow[] {
  return Object.freeze(
    [...mapping.profiles.values()].map((profile) =>
      Object.freeze({
        invalidReason: reason,
        resultId: profile.resultId,
        status: "invalid" as const,
      }),
    ),
  );
}

/**
 * The reason a judgement gets when the seniority band, and nothing else, made it
 * `no`. The model's own sentence argued for a higher verdict, so it is not kept.
 * The sentence says which side of the band and what it was read from, and names
 * no age and no duration.
 */
function seniorityCapReason(
  reading: AutonomousSourcingSeniorityReading,
): string {
  const side = reading.fit === "above" ? "above" : "below";
  return reading.level === null
    ? `The work history places this person ${side} the seniority band of this Role.`
    : `The current title states a level ${side} the seniority band of this Role.`;
}

/**
 * One row for each profile that was sent: a bounded judgement, or an invalid row
 * with its reason. A profile the model left out is `missing_from_answer`, so the
 * next attempt asks only for it. Nothing here throws on model text.
 */
export function resolveAutonomousJudgeAnswer(
  output: unknown,
  mapping: AutonomousJudgeMapping,
): readonly AutonomousSourcingJudgementSettleRow[] {
  const parsed = autonomousSourcingJudgeOutputSchema.safeParse(output);
  if (!parsed.success) return invalidRows(mapping, "output_invalid");

  const byRef = new Map<string, (typeof parsed.data.profiles)[number]>();
  for (const profile of parsed.data.profiles) {
    if (!byRef.has(profile.ref)) byRef.set(profile.ref, profile);
  }

  const rows: AutonomousSourcingJudgementSettleRow[] = [];
  for (const [ref, sent] of mapping.profiles) {
    const answer = byRef.get(ref);
    const invalid = (reason: AutonomousSourcingJudgementInvalidReason) =>
      rows.push(
        Object.freeze({
          invalidReason: reason,
          resultId: sent.resultId,
          status: "invalid" as const,
        }),
      );
    if (answer === undefined) {
      invalid("missing_from_answer");
      continue;
    }

    // Every must-have that was sent is answered exactly once, and no other.
    const answered = new Set(answer.mustHaves.map((entry) => entry.id));
    if (
      answer.mustHaves.length !== mapping.mustHaveKeys.size ||
      answered.size !== answer.mustHaves.length ||
      [...answered].some((id) => !mapping.mustHaveKeys.has(id))
    ) {
      invalid("must_have_coverage");
      continue;
    }
    if (
      answer.antiPatterns.some(
        (entry) => !mapping.antiPatternKeys.has(entry.id),
      )
    ) {
      invalid("unknown_anti_pattern");
      continue;
    }
    if (
      autonomousSourcingJudgementProtectedAttributeFindings(answer.reason)
        .length > 0
    ) {
      invalid("protected_attribute");
      continue;
    }

    const bound = boundAutonomousVerdict({
      antiPatternHits: answer.antiPatterns.map((entry) =>
        Object.freeze({
          evidence: entry.evidence,
          stableKey: mapping.antiPatternKeys.get(entry.id)!,
        }),
      ),
      modelVerdict: answer.verdict,
      mustHaveKeys: mapping.allMustHaveKeys,
      profileTexts: sent.texts,
      readings: answer.mustHaves.map((entry) =>
        Object.freeze({
          evidence: entry.evidence,
          reading: entry.reading,
          stableKey: mapping.mustHaveKeys.get(entry.id)!,
        }),
      ),
      seniorityFit: sent.seniority.fit,
    });
    rows.push(
      Object.freeze({
        antiPatternHits: bound.antiPatternHits,
        modelVerdict: answer.verdict,
        mustHaveReadings: bound.readings,
        reason: bound.seniorityCapped
          ? seniorityCapReason(sent.seniority)
          : answer.reason,
        resultId: sent.resultId,
        seniorityFit: sent.seniority.fit,
        seniorityLevel: sent.seniority.level,
        status: "judged" as const,
        verdict: bound.finalVerdict,
      }),
    );
  }
  return Object.freeze(rows);
}

// ---------------------------------------------------------------------------
// Worker: judge the batches
// ---------------------------------------------------------------------------

export type AutonomousSourcingJudgementStepDependencies = Readonly<{
  doors: AutonomousSourcingJudgementWorkerPort &
    Pick<AutonomousSourcingCycleWorkerPort, "releaseAutonomousSourcingCycle">;
  judge: AutonomousSourcingProfileJudgePort;
  clock?: AiRunClock;
  now?: () => Date;
  /** How long one step may spend before it yields. Defaults to 200 seconds. */
  budgetMilliseconds?: number;
  /** How many batches run at once. Defaults to four. */
  waveSize?: number;
}>;

export type AutonomousSourcingJudgementStepResult = Readonly<{
  /**
   * `judgement_done`: every queued batch was handled, or a stop reason ended the
   * stage. `judgement_yielded`: the step ran out of time with batches left, so a
   * later step continues. `judgement_backoff`: the provider rate-limited the
   * judge, so the next step waits until `retryAt`.
   */
  outcome:
    | "judgement_done"
    | "judgement_yielded"
    | "judgement_backoff"
    | "busy"
    | "stale"
    | "not_found";
  stopReason: AutonomousSourcingStopReason | null;
  /** Results judged strong, maybe or no this step. */
  judged: number;
  /** Of those, the ones that went to the review queue. */
  queued: number;
  hidden: number;
  /** Results left not judged after an invalid answer twice. */
  notJudged: number;
  /** Model calls this step made. */
  calls: number;
  /** Batches this step left for a later step or cycle. */
  pending: number;
  /** When a busy lease ends, or when a rate-limited judge may be asked again. */
  retryAt: string | null;
}>;

const maximumAttempts = 2;
/**
 * A wave starts only when a full model call (150 seconds) and its settlement
 * still fit in the step's budget.
 */
const waveMarginMilliseconds = 165_000;
const defaultBudgetMilliseconds = 200_000;
const defaultWaveSize = 4;
const rateLimitBackoffMilliseconds = 30_000;

function stepResult(
  outcome: AutonomousSourcingJudgementStepResult["outcome"],
  fields: Partial<Omit<AutonomousSourcingJudgementStepResult, "outcome">> = {},
): AutonomousSourcingJudgementStepResult {
  return Object.freeze({
    calls: 0,
    hidden: 0,
    judged: 0,
    notJudged: 0,
    pending: 0,
    queued: 0,
    retryAt: null,
    stopReason: null,
    ...fields,
    outcome,
  });
}

const stopOutcomeReasons: Readonly<
  Record<AutonomousSourcingJudgementStopOutcome, AutonomousSourcingStopReason>
> = Object.freeze({
  cycle_cap_reached: "cycle_cap_reached",
  monthly_cap_reached: "monthly_cap_reached",
  prompt_unavailable: "judge_prompt_unavailable",
  role_inactive: "role_inactive",
});

function isStopOutcome(
  outcome: string,
): outcome is AutonomousSourcingJudgementStopOutcome {
  return Object.hasOwn(stopOutcomeReasons, outcome);
}

/** The first that applies wins when two batches of one wave stop for different reasons. */
const stopPrecedence: readonly AutonomousSourcingStopReason[] = [
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "judge_prompt_unavailable",
  "judge_unavailable",
];

/** Provider refusals of the judge itself: no later batch this cycle can succeed. */
const judgeUnavailableCodes: ReadonlySet<AutonomousSourcingJudgementFailureCode> =
  new Set([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ]);

/** True for a code that says the judge itself cannot be asked, so no later batch can succeed. */
export function isAutonomousJudgeUnavailableCode(
  code: AutonomousSourcingJudgementFailureCode,
): boolean {
  return judgeUnavailableCodes.has(code);
}

type Begun = Extract<
  BeginAutonomousSourcingJudgementBatchPortResult,
  { outcome: "admitted" }
>;

type ResolvedAttempt = Readonly<{
  command: SettleAutonomousSourcingJudgementBatchCommand;
  unavailable: boolean;
  rateLimited: boolean;
}>;

/** The settle command for one attempt, from whatever the judge returned. */
function resolveAttempt(
  begun: Begun,
  batchId: string,
  mapping: AutonomousJudgeMapping,
  judged: AutonomousSourcingProfileJudgeOutcome,
  clock: AiRunClock,
): ResolvedAttempt {
  const base = {
    aiRunId: begun.aiRunId,
    batchClaimToken: begun.batchClaimToken,
    batchId,
    cost: priceOpenAiRun(begun.model, judged.usage ?? null, clock),
    inputTokenCount: judged.inputTokenCount ?? 0,
    outputTokenCount: judged.outputTokenCount ?? 0,
  };
  if (judged.outcome === "succeeded") {
    return {
      command: {
        ...base,
        errorCode: null,
        outcome: "answered",
        rows: resolveAutonomousJudgeAnswer(judged.output, mapping),
      },
      rateLimited: false,
      unavailable: false,
    };
  }
  if (judged.errorCode === "autonomous_sourcing_judgement_output_invalid") {
    return {
      command: {
        ...base,
        errorCode: null,
        outcome: "answered",
        rows: invalidRows(mapping, "output_invalid"),
      },
      rateLimited: false,
      unavailable: false,
    };
  }
  const unavailable = judgeUnavailableCodes.has(judged.errorCode);
  return {
    command: {
      ...base,
      errorCode: judged.errorCode,
      outcome: unavailable ? "judge_unavailable" : "provider_failed",
      rows: null,
    },
    rateLimited: judged.errorCode === "provider_rate_limited",
    unavailable,
  };
}

type BatchRun = Readonly<{
  judged: number;
  queued: number;
  hidden: number;
  notJudged: number;
  calls: number;
  stopReason: AutonomousSourcingStopReason | null;
  /** The attempt number that was rate-limited, when one was. */
  rateLimitedAttempt: number | null;
  /** True once the batch needs nothing more this cycle. */
  finished: boolean;
  stale: boolean;
}>;

/**
 * Runs one batch's attempts, a call at a time: begin, judge, settle. A second
 * attempt in the same step starts only when the budget still allows a full call.
 * A throw from the settle door propagates: the batch stays claimed, and the next
 * claim after the lease settles it as interrupted instead of sending it again.
 */
async function runBatch(
  dependencies: AutonomousSourcingJudgementStepDependencies,
  claim: Extract<
    ClaimAutonomousSourcingJudgementStagePortResult,
    { outcome: "claimed" }
  >,
  cycleId: string,
  batch: AutonomousSourcingPendingJudgementBatch,
  hasBudgetForAnotherCall: () => boolean,
): Promise<BatchRun> {
  const clock = dependencies.clock ?? systemAiRunClock;
  const { doors } = dependencies;
  let judged = 0;
  let queued = 0;
  let hidden = 0;
  let notJudged = 0;
  let calls = 0;
  const run = (fields: Partial<BatchRun>): BatchRun =>
    Object.freeze({
      calls,
      finished: false,
      hidden,
      judged,
      notJudged,
      queued,
      rateLimitedAttempt: null,
      stale: false,
      stopReason: null,
      ...fields,
    });

  let attemptsMade = batch.attemptCount;
  while (attemptsMade < maximumAttempts) {
    if (calls > 0 && !hasBudgetForAnotherCall()) return run({});

    const begun = await doors.beginAutonomousSourcingJudgementBatch({
      batchId: batch.batchId,
      claimToken: claim.claimToken,
      cycleId,
    });
    if (begun.outcome === "already_settled") return run({ finished: true });
    if (isStopOutcome(begun.outcome)) {
      return run({ stopReason: stopOutcomeReasons[begun.outcome] });
    }
    if (begun.outcome !== "admitted") return run({ stale: true });

    const { mapping, request } = buildAutonomousJudgeRequest(
      begun,
      (dependencies.now ?? (() => new Date()))(),
    );
    let outcome: AutonomousSourcingProfileJudgeOutcome;
    try {
      outcome = await dependencies.judge.judge(request);
    } catch {
      outcome = {
        errorCode: "provider_unknown_failure",
        outcome: "failed",
        retryable: false,
      };
    }
    calls += 1;
    attemptsMade = begun.attemptNumber;

    const resolved = resolveAttempt(
      begun,
      batch.batchId,
      mapping,
      outcome,
      clock,
    );
    const settled = await doors.settleAutonomousSourcingJudgementBatch(
      resolved.command,
    );
    if (settled.outcome === "stale") return run({ stale: true });
    if (settled.outcome !== "settled" && settled.outcome !== "replayed") {
      // The call was paid and the answer cannot be kept, so retrying the step
      // must not send the batch again as the same attempt: it stays claimed
      // until its lease lapses.
      throw new Error("autonomous_sourcing_judgement_settle_refused");
    }
    judged += settled.judgedCount;
    queued += settled.queuedCount;
    hidden += settled.hiddenCount;
    notJudged += settled.notJudgedCount;

    if (resolved.unavailable) return run({ stopReason: "judge_unavailable" });
    if (resolved.rateLimited && settled.batchStatus !== "persisted") {
      return run({ rateLimitedAttempt: begun.attemptNumber });
    }
    if (settled.batchStatus === "persisted") return run({ finished: true });
  }
  return run({ finished: true });
}

/**
 * Judges the batches one claim lists, a wave of up to four at a time, and ends
 * with the claim released so the next step claims cleanly. It never finalizes the
 * cycle. The claim token stays inside this step.
 *
 * Each batch gets at most two calls. A stop outcome (Role inactive, a cap, the
 * prompt retired) or a judge that is not configured or not allowed ends the stage
 * and leaves the rest queued. A rate limit ends the step with a time to come back.
 * Nothing here switches on the cycle's enabled flag: a switched-off cycle still
 * judges the profiles it already paid for.
 */
export async function runAutonomousSourcingJudgementStep(
  dependencies: AutonomousSourcingJudgementStepDependencies,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingJudgementStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const waveSize = Math.max(1, dependencies.waveSize ?? defaultWaveSize);
  const startedAt = now().getTime();
  const { doors } = dependencies;
  const { cycleId } = command;
  const hasBudgetForAnotherCall = () =>
    now().getTime() - startedAt + waveMarginMilliseconds <= budget;

  const claim = await doors.claimAutonomousSourcingJudgementStage(cycleId);
  if (claim.outcome === "busy") {
    return stepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome === "prompt_unavailable") {
    return stepResult("judgement_done", {
      stopReason: "judge_prompt_unavailable",
    });
  }
  if (claim.outcome !== "claimed") return stepResult(claim.outcome);

  const queue = [...claim.pending];
  let judged = 0;
  let queued = 0;
  let hidden = 0;
  let notJudged = 0;
  let calls = 0;
  let unfinished = 0;
  let stopReason: AutonomousSourcingStopReason | null = null;
  let backoffAttempt: number | null = null;

  while (queue.length > 0 && stopReason === null && backoffAttempt === null) {
    if (!hasBudgetForAnotherCall()) break;
    const wave = queue.splice(0, waveSize);
    const settled = await Promise.allSettled(
      wave.map((batch) =>
        runBatch(dependencies, claim, cycleId, batch, hasBudgetForAnotherCall),
      ),
    );
    // Every batch of the wave settles before a failure is raised, so none is
    // left running without its result being read.
    const rejected = settled.find(
      (entry): entry is PromiseRejectedResult => entry.status === "rejected",
    );
    if (rejected !== undefined) throw rejected.reason;

    for (const entry of settled) {
      if (entry.status !== "fulfilled") continue;
      const result = entry.value;
      if (result.stale) return stepResult("stale");
      judged += result.judged;
      queued += result.queued;
      hidden += result.hidden;
      notJudged += result.notJudged;
      calls += result.calls;
      if (!result.finished) unfinished += 1;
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

  const released = await doors.releaseAutonomousSourcingCycle({
    claimToken: claim.claimToken,
    cycleId,
  });
  if (released.outcome !== "released") return stepResult("stale");

  const remaining = queue.length + unfinished;
  const totals = {
    calls,
    hidden,
    judged,
    notJudged,
    pending: remaining,
    queued,
  };
  if (backoffAttempt !== null) {
    return stepResult("judgement_backoff", {
      ...totals,
      retryAt: new Date(
        now().getTime() + rateLimitBackoffMilliseconds * backoffAttempt,
      ).toISOString(),
      stopReason,
    });
  }
  return stepResult(
    remaining > 0 && stopReason === null
      ? "judgement_yielded"
      : "judgement_done",
    { ...totals, stopReason },
  );
}
