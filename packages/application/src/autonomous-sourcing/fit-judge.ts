/**
 * PRO-792. The fit judge: one profile per model call, read against the whole picture of the Role. The
 * batch judge reads up to eight profiles a call and never sees the Company Brain or the persona that
 * found a person; this judge reads one profile, the brief snapshot the round pinned, the persona that
 * found the person as its objective fields and the Role's lessons, and answers every must-have and
 * nice-to-have with quotes. Code decides what the answer is worth (`@provena/contracts` holds the
 * rules): a rejected quote or a missing inference costs the model one repair turn, and after that
 * the code's reading stands.
 *
 * The model call is the one paid side effect, so the order around it is fixed: persist the intent
 * (the plan saves a batch for each profile before any call, and the begin door writes the AI run and
 * claims the batch), call, then persist what it cost and returned (the settle door). A crash between
 * the two leaves the batch claimed, and the next claim settles it as interrupted and charged instead
 * of sending it again. A profile gets two attempts of at most two calls, and both turns of an attempt
 * run in one step from memory: the first answer, which quotes the profile, is never stored, only what
 * code rejected, by code and id.
 *
 * The judge never sees a name, a link, a photo, a company id, an employer's description, a school
 * date or any signal about the company or the person's willingness to move. A step carries counts and
 * codes only: no reason, quote, inference, profile, persona or brief text leaves it.
 */

import {
  autonomousSourcingTextMentionsProtectedAttribute,
  resolveAutonomousSourcingFitJudgeOutput,
} from "@provena/contracts";
import {
  autonomousProfileTexts,
  autonomousSourcingFitJudgeMaximumAttempts,
  autonomousSourcingFitRepairRequest,
  autonomousSourcingLearningLinesCeiling,
  findPersonalDataMatches,
  readAutonomousSourcingSeniority,
  redactPersonalData,
  type AiRunCost,
  type AutonomousSourcingBrief,
  type AutonomousSourcingFitJudgeInvalidReason,
  type AutonomousSourcingFitRejection,
  type AutonomousSourcingFitResolution,
  type AutonomousSourcingFitStoredAntiPatternHit,
  type AutonomousSourcingFitStoredMustHave,
  type AutonomousSourcingFitStoredNiceToHave,
  type AutonomousSourcingFitConfidence,
  type AutonomousSourcingReviewReasonCode,
  type AutonomousSourcingSeniorityReading,
  type AutonomousSourcingVerdict,
  type ModelUsage,
  type PartialCalendarDate,
  type RoleBrainSeniorityBand,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "../ai-run-cost.ts";
import type {
  AutonomousSourcingCycleWorkerPort,
  AutonomousSourcingStopReason,
} from "../autonomous-sourcing-cycle.ts";
import { toAutonomousJudgeProfile } from "../autonomous-sourcing-judgement.ts";
import {
  currentEmployerEntry,
  readProfile,
} from "../sourcing-profile-facts.ts";
import { professionalExperienceMonths } from "../sourcing-professional-experience.ts";
import { titleCloseness } from "../sourcing-title-match.ts";
import type { AutonomousSourcingPersonaCycleWorkerPort } from "./persona-cycle.ts";

// ---------------------------------------------------------------------------
// What the judge is given
// ---------------------------------------------------------------------------

/** A brief item the judge may read, under the short id it answers with. */
export type AutonomousSourcingFitJudgeBriefItem = Readonly<{
  /** `m1` for a must-have, `n1` for a nice-to-have and `a1` for an anti-pattern. */
  id: string;
  text: string;
}>;

/**
 * The persona that found the person, as its objective fields: where the search looked, never what the
 * person must be. It has no label and no rationale, which are the persona writer's own prose.
 */
export type AutonomousSourcingFitJudgePersona = Readonly<{
  titles: readonly string[];
  sourceCompanies: readonly string[];
  employment: string;
  pastEmployers: readonly string[];
  locations: readonly string[];
  experienceYears: Readonly<{ min: number; max: number | null }>;
  minTenureMonths: number;
  educationLevel: string;
}>;

/**
 * A decided profile the judge may learn from, in the same blind form as the profile it judges, with
 * what the Member decided and, for a rejection, the reasons the Member picked. Never a note, a name,
 * a link or a photo.
 */
export type AutonomousSourcingFitJudgeExample = Readonly<{
  outcome: "approved" | "rejected";
  rejectReasons: readonly AutonomousSourcingReviewReasonCode[];
  profile: unknown;
}>;

/**
 * One example as the examples door stores it: the decision and the profile of the snapshot the judge
 * of that decision read, not yet projected to the blind form.
 */
export type AutonomousSourcingFitJudgeExampleRow = Readonly<{
  outcome: "approved" | "rejected";
  rejectReasons: readonly AutonomousSourcingReviewReasonCode[];
  profileJson: Readonly<Record<string, unknown>>;
}>;

/**
 * What the fit judge is given, and nothing else, so the adapter cannot leak what it was never given:
 * there is no field for a person, result or Role Brain identifier, a company's growth, funding or
 * headcount, an employer's stage, the persona's label, or any sign of how likely a person is to move.
 */
export type AutonomousSourcingFitJudgeInput = Readonly<{
  role: Readonly<{ title: string }>;
  brief: Readonly<{
    mustHaves: readonly AutonomousSourcingFitJudgeBriefItem[];
    niceToHaves: readonly AutonomousSourcingFitJudgeBriefItem[];
    antiPatterns: readonly AutonomousSourcingFitJudgeBriefItem[];
    targetBackgrounds: readonly string[];
    seniority: readonly string[];
    locationRule: readonly string[];
    company: Readonly<{
      whatTheyDo: readonly string[];
      sellsTo: readonly string[];
      stageAndFunding: readonly string[];
    }>;
  }>;
  /** Null for a result an earlier engine found, which no persona asked for. */
  persona: AutonomousSourcingFitJudgePersona | null;
  learnings: readonly string[];
  examples: readonly AutonomousSourcingFitJudgeExample[];
  profile: unknown;
}>;

/** The second turn of an attempt: the answer code could not use as it stood, and why. */
export type AutonomousSourcingFitJudgeRepair = Readonly<{
  previousOutput: unknown;
  rejections: readonly AutonomousSourcingFitRejection[];
}>;

export type AutonomousSourcingFitJudgeRequest = Readonly<{
  input: AutonomousSourcingFitJudgeInput;
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  /** The stored prompt's effort; the adapter falls back to high when it is null. */
  reasoningEffort: string | null;
  /** Null for the first turn of an attempt. */
  repair: AutonomousSourcingFitJudgeRepair | null;
}>;

/**
 * Every code a fit judge call may fail with. The provider codes are the batch judge's taxonomy, so one
 * OpenAI failure mapping serves every adapter. The SQL doors hold the same closed list less the
 * output-invalid code, which the step reports as an invalid judgement.
 */
export const autonomousSourcingFitJudgeFailureCodes = Object.freeze([
  "autonomous_sourcing_fit_judge_output_invalid",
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

export type AutonomousSourcingFitJudgeFailureCode =
  (typeof autonomousSourcingFitJudgeFailureCodes)[number];

type DoorFailureCode = Exclude<
  AutonomousSourcingFitJudgeFailureCode,
  "autonomous_sourcing_fit_judge_output_invalid"
>;

/**
 * `output` is unknown because the adapter is not trusted to have validated it: the step parses it
 * with the contracts schema, and output that does not match is invalid and retried from scratch.
 */
export type AutonomousSourcingFitJudgeOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the step prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: AutonomousSourcingFitJudgeFailureCode;
      outcome: "failed";
      retryable: boolean;
      /** Present when the call was paid for, as for a truncated or malformed answer. */
      inputTokenCount?: number;
      outputTokenCount?: number;
      usage?: ModelUsage | null;
    }>;

export interface AutonomousSourcingFitJudgePort {
  readonly judge: (
    request: AutonomousSourcingFitJudgeRequest,
  ) => Promise<AutonomousSourcingFitJudgeOutcome>;
}

/**
 * The profile as the fit judge reads it: the batch judge's projection without an employment entry's
 * company id and without the current employer's description, and with school dates left out as the
 * batch judge leaves them. A graduation year is a proxy for age, and years of experience come from
 * the work dates, which stay. Any change here bumps
 * `autonomousSourcingFitProfileProjectionVersion`.
 */
export function toAutonomousSourcingFitProfile(
  profileJson: Record<string, unknown>,
): unknown {
  const projected = toAutonomousJudgeProfile(profileJson) as Record<
    string,
    unknown
  >;
  const employment = (value: unknown): readonly unknown[] =>
    Array.isArray(value)
      ? (value as readonly Record<string, unknown>[]).map((entry) =>
          Object.freeze({
            employerName: entry.employerName ?? null,
            endDate: entry.endDate ?? null,
            startDate: entry.startDate ?? null,
            title: entry.title ?? null,
          }),
        )
      : [];
  return Object.freeze({
    currentCompanyName: projected.currentCompanyName ?? null,
    currentEmployment: Object.freeze(employment(projected.currentEmployment)),
    currentTitle: projected.currentTitle ?? null,
    headline: projected.headline ?? null,
    location: projected.location ?? null,
    pastEmployment: Object.freeze(employment(projected.pastEmployment)),
    profileText: projected.profileText ?? null,
    schools: projected.schools ?? [],
  });
}

// ---------------------------------------------------------------------------
// Worker doors
// ---------------------------------------------------------------------------

export type PinAutonomousSourcingFitJudgePromptPortResult =
  | Readonly<{ outcome: "pinned" | "replayed"; promptVersionId: string }>
  | Readonly<{ outcome: "unavailable" | "stale" | "not_found" }>;

/** A result the round may judge, with the two things its place in the ranking is read from. */
export type AutonomousSourcingFitJudgeCandidate = Readonly<{
  resultId: string;
  /** The place the door lists it in: this round's finds first, then the oldest. */
  order: number;
  /** The title the person holds now, or null. */
  currentTitle: string | null;
  /** The titles of the persona that found them, or the brief's role title when none did. */
  titles: readonly string[];
}>;

/** A queued batch of one result with an attempt left. */
export type AutonomousSourcingFitJudgePendingBatch = Readonly<{
  batchId: string;
  batchIndex: number;
  /** Attempts already made this round: 0 for a batch no call reached, 1 for one that was retried. */
  attemptCount: number;
  resultId: string;
}>;

export type LoadAutonomousSourcingFitJudgeStagePortResult =
  | Readonly<{
      outcome: "loaded";
      /** True once the round's plan was saved. */
      planned: boolean;
      /** How many profiles the policy lets a round judge. */
      limit: number;
      /** The results the round may judge; empty once planned. */
      candidates: readonly AutonomousSourcingFitJudgeCandidate[];
      /** The batches still queued, in plan order; empty before the plan. */
      pending: readonly AutonomousSourcingFitJudgePendingBatch[];
    }>
  | Readonly<{
      outcome: "prompt_unavailable" | "stale" | "not_found" | "invalid_request";
    }>;

export type PlanAutonomousSourcingFitJudgementsPortResult =
  | Readonly<{
      outcome: "planned" | "replayed";
      plannedCount: number;
      waitingCount: number;
    }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

export type BeginAutonomousSourcingFitJudgementCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  batchId: string;
  /** The AI run of the first turn this call repairs; null for the first turn. */
  repairOfAiRunId: string | null;
}>;

/** Outcomes that end the round's judging with a stop reason. */
export type AutonomousSourcingFitJudgeStopOutcome =
  | "role_inactive"
  | "prompt_unavailable"
  | "cycle_cap_reached"
  | "monthly_cap_reached";

export type BeginAutonomousSourcingFitJudgementPortResult =
  | Readonly<{
      outcome: "admitted";
      batchClaimToken: string;
      aiRunId: string;
      attemptNumber: number;
      /** 1 for the answer, 2 for its repair. */
      turn: 1 | 2;
      promptVersionId: string;
      model: string;
      promptTemplate: string;
      jsonSchema: unknown;
      reasoningEffort: string | null;
      projectionVersion: number;
      briefId: string;
      /** The brief snapshot the round pinned. */
      brief: AutonomousSourcingBrief;
      personaVersionId: string | null;
      persona: AutonomousSourcingFitJudgePersona | null;
      learningsVersionId: string | null;
      /** The lines of the lessons version the round pinned, as stored. */
      learnings: readonly string[];
      /**
       * Empty from the begin door: the examples are read by their own door after the call is
       * admitted, and a caller that judges without examples builds from `[]`.
       */
      examples: readonly AutonomousSourcingFitJudgeExampleRow[];
      /**
       * The seniority band of the Role Brain version the round pinned, or null when it has none. It is
       * read here for the code's verdict rules and is not part of what the model is given.
       */
      seniorityBand: RoleBrainSeniorityBand | null;
      row: Readonly<{
        resultId: string;
        profileSnapshotId: string;
        profileJson: Readonly<Record<string, unknown>>;
      }>;
    }>
  | Readonly<{
      outcome:
        | "invalid_request"
        | "stale"
        | "not_found"
        | "already_settled"
        | "busy"
        | "repair_unavailable"
        | AutonomousSourcingFitJudgeStopOutcome;
    }>;

/** One answered profile as the settle door stores it. */
export type AutonomousSourcingFitJudgementSettleRow =
  | Readonly<{
      status: "judged";
      resultId: string;
      modelVerdict: AutonomousSourcingVerdict;
      verdict: AutonomousSourcingVerdict;
      mustHaves: readonly AutonomousSourcingFitStoredMustHave[];
      niceToHaves: readonly AutonomousSourcingFitStoredNiceToHave[];
      antiPatternHits: readonly AutonomousSourcingFitStoredAntiPatternHit[];
      reason: string;
      stillToCheck: string;
      confidence: AutonomousSourcingFitConfidence;
      fitRank: number;
      /** The ladder level the current title states; null when it states none or there is no band. */
      seniorityLevel: AutonomousSourcingSeniorityReading["level"];
      /** Null only when the pinned version has no band. */
      seniorityFit: AutonomousSourcingSeniorityReading["fit"];
      turns: 1 | 2;
    }>
  | Readonly<{
      status: "invalid";
      resultId: string;
      invalidReason: AutonomousSourcingFitJudgeInvalidReason;
      turns: 1 | 2;
    }>;

export type SettleAutonomousSourcingFitJudgementCommand = Readonly<{
  batchId: string;
  batchClaimToken: string;
  aiRunId: string;
  kind:
    "answered" | "repair_requested" | "provider_failed" | "judge_unavailable";
  /** Set for `answered` only. */
  row: AutonomousSourcingFitJudgementSettleRow | null;
  /** Set for `repair_requested` only: codes and ids, never a quote. */
  repairRejections: readonly AutonomousSourcingFitRejection[] | null;
  /** Set for `provider_failed` and `judge_unavailable` only. */
  errorCode: DoorFailureCode | null;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type SettleAutonomousSourcingFitJudgementPortResult =
  | Readonly<{
      outcome: "settled" | "replayed";
      judgedCount: number;
      queuedCount: number;
      hiddenCount: number;
      invalidCount: number;
      notJudgedCount: number;
      batchStatus: "queued" | "claimed" | "persisted" | "failed";
    }>
  | Readonly<{ outcome: "stale" | "invalid_request" | "not_found" }>;

export type CloseAutonomousSourcingFitJudgeStagePortResult =
  | Readonly<{ outcome: "closed" | "replayed"; notReachedCount: number }>
  | Readonly<{ outcome: "invalid_state" | "stale" | "not_found" }>;

export type LoadAutonomousSourcingFitJudgeExamplesPortResult =
  | Readonly<{
      outcome: "loaded";
      examples: readonly AutonomousSourcingFitJudgeExampleRow[];
    }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

/** The worker's doors of the fit judge stage. */
export interface AutonomousSourcingFitJudgeWorkerPort {
  /** Spends nothing: a round with no active fit prompt ends before anything is paid. */
  pinAutonomousSourcingFitJudgePrompt: (
    cycleId: string,
  ) => Promise<PinAutonomousSourcingFitJudgePromptPortResult>;
  loadAutonomousSourcingFitJudgeStage: (
    command: Readonly<{ cycleId: string; claimToken: string }>,
  ) => Promise<LoadAutonomousSourcingFitJudgeStagePortResult>;
  planAutonomousSourcingFitJudgements: (
    command: Readonly<{
      cycleId: string;
      claimToken: string;
      resultIds: readonly string[];
    }>,
  ) => Promise<PlanAutonomousSourcingFitJudgementsPortResult>;
  beginAutonomousSourcingFitJudgement: (
    command: BeginAutonomousSourcingFitJudgementCommand,
  ) => Promise<BeginAutonomousSourcingFitJudgementPortResult>;
  /**
   * The examples one admitted call reads, from the lessons version the round pinned. Fenced by the
   * batch's own claim and the call's open AI run; the decisions shown are written into the run.
   */
  loadAutonomousSourcingFitJudgeExamples: (
    command: Readonly<{
      batchId: string;
      batchClaimToken: string;
      aiRunId: string;
    }>,
  ) => Promise<LoadAutonomousSourcingFitJudgeExamplesPortResult>;
  /** Not fenced by the round's claim: the provider was paid either way. */
  settleAutonomousSourcingFitJudgement: (
    command: SettleAutonomousSourcingFitJudgementCommand,
  ) => Promise<SettleAutonomousSourcingFitJudgementPortResult>;
  closeAutonomousSourcingFitJudgeStage: (
    command: Readonly<{ cycleId: string; claimToken: string }>,
  ) => Promise<CloseAutonomousSourcingFitJudgeStagePortResult>;
}

const fitJudgeErrors = Object.freeze({
  closeRefused: "autonomous_sourcing_fit_judge_close_refused",
  planInvalid: "autonomous_sourcing_fit_judge_plan_invalid",
  planRefused: "autonomous_sourcing_fit_judge_plan_refused",
  settleRefused: "autonomous_sourcing_fit_judge_settle_refused",
});

type ClaimDoor = Pick<
  AutonomousSourcingPersonaCycleWorkerPort,
  "claimAutonomousSourcingPersonaCycle"
>;
type ReleaseDoor = Pick<
  AutonomousSourcingCycleWorkerPort,
  "releaseAutonomousSourcingCycle"
>;

// ---------------------------------------------------------------------------
// Worker: the prompt gate
// ---------------------------------------------------------------------------

export type AutonomousSourcingFitJudgeGateResult =
  "available" | "unavailable" | "stale" | "not_found";

/**
 * Whether the round may judge at all, and which prompt version every call of it will read.
 * `unavailable` ends the round before any lookup, persona or search is paid for.
 */
export async function pinAutonomousSourcingFitJudgePrompt(
  doors: Pick<
    AutonomousSourcingFitJudgeWorkerPort,
    "pinAutonomousSourcingFitJudgePrompt"
  >,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingFitJudgeGateResult> {
  const pinned = await doors.pinAutonomousSourcingFitJudgePrompt(
    command.cycleId,
  );
  return pinned.outcome === "pinned" || pinned.outcome === "replayed"
    ? "available"
    : pinned.outcome;
}

// ---------------------------------------------------------------------------
// Ranking
// ---------------------------------------------------------------------------

/**
 * The candidates the policy's limit lets a round judge: the closest title match first. A candidate's
 * score is how close the title it holds is to the titles of the persona that found it; ties keep the
 * order the door listed them in, so the same list always ranks the same way.
 */
export function rankAutonomousSourcingFitCandidates(
  candidates: readonly AutonomousSourcingFitJudgeCandidate[],
  limit: number,
): readonly AutonomousSourcingFitJudgeCandidate[] {
  return Object.freeze(
    candidates
      .map((candidate) => ({
        candidate,
        score: titleCloseness(candidate.currentTitle ?? "", candidate.titles),
      }))
      .sort(
        (left, right) =>
          right.score - left.score ||
          left.candidate.order - right.candidate.order,
      )
      .slice(0, Math.max(0, limit))
      .map((ranked) => ranked.candidate),
  );
}

// ---------------------------------------------------------------------------
// What the judge is given, built
// ---------------------------------------------------------------------------

/** The kinds of personal data an example's profile may not hold: a phone shape also matches a date range. */
const exampleBlockedKinds: ReadonlySet<string> = new Set([
  "credential",
  "email_address",
  "url",
]);

/**
 * The examples as the judge reads them: each profile in the same blind projection as the profile it
 * judges, with the outcome and the reject reasons. An example whose projection holds an email
 * address, a link or a credential is dropped whole rather than masked, so the judge never reads a
 * half-masked profile. The database has already left out a redacted profile, a suppressed person and
 * a profile that holds the person's name; this is the second screen, in code.
 */
export function toAutonomousSourcingFitJudgeExamples(
  rows: readonly AutonomousSourcingFitJudgeExampleRow[],
): readonly AutonomousSourcingFitJudgeExample[] {
  return Object.freeze(
    rows.flatMap((row) => {
      const profile = toAutonomousSourcingFitProfile(
        row.profileJson as Record<string, unknown>,
      );
      const blocked = findPersonalDataMatches(JSON.stringify(profile)).some(
        (match) => exampleBlockedKinds.has(match.kind),
      );
      return blocked
        ? []
        : [
            Object.freeze({
              outcome: row.outcome,
              profile,
              rejectReasons: Object.freeze([...row.rejectReasons]),
            }),
          ];
    }),
  );
}

/** What a request is built from: the stored prompt and the pinned inputs of one call. */
export type AutonomousSourcingFitJudgeRequestSource = Pick<
  Extract<
    BeginAutonomousSourcingFitJudgementPortResult,
    { outcome: "admitted" }
  >,
  | "brief"
  | "examples"
  | "jsonSchema"
  | "learnings"
  | "model"
  | "persona"
  | "promptTemplate"
  | "reasoningEffort"
  | "row"
  | "seniorityBand"
>;

/** What reads the answer: the ids the model was shown and the keys they stand for. */
export type AutonomousSourcingFitJudgeContext = Readonly<{
  brief: Readonly<{
    mustHaveIds: readonly string[];
    niceToHaveIds: readonly string[];
    antiPatternIds: readonly string[];
  }>;
  /** The stable key each short id stands for. */
  keys: ReadonlyMap<string, string>;
  resultId: string;
  /** Every text of the profile the model was given. */
  profileTexts: readonly string[];
  /** Computed once for the pinned band; not sent to the model. */
  seniority: AutonomousSourcingSeniorityReading;
}>;

/**
 * Where the person sits against the band, from the title of the role they hold now and from the work
 * dates. `asOf` is the day the months are counted to. A version with no band assesses nothing, so no
 * date is read for it.
 */
function readProfileSeniority(
  profileJson: Readonly<Record<string, unknown>>,
  band: RoleBrainSeniorityBand | null,
  asOf: Date,
): AutonomousSourcingSeniorityReading {
  if (band === null) {
    return readAutonomousSourcingSeniority({
      band,
      currentTitle: null,
      experienceMonths: null,
    });
  }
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

/**
 * The request for one call and the map back from its short ids. The brief is the snapshot the round
 * pinned, already screened when it was built, so every item it holds is sent: a judgement answers all
 * of them. The company section is the texts of what the company does, who it sells to and its stage
 * and funding as written, never its growth or its numbers. A learning line is sent only when it
 * passes the screen a Role's learnings pass, fail closed, after personal data is masked in it, so a
 * line that mentions a protected category never reaches the model even if it was stored before a
 * screen widened. The band stays with the code.
 *
 * `asOf` is the day the months of experience are counted to, which the caller passes in so the code
 * that decides a verdict never reads the clock.
 */
export function buildAutonomousSourcingFitJudgeRequest(
  begun: AutonomousSourcingFitJudgeRequestSource,
  asOf: Date,
): Readonly<{
  request: AutonomousSourcingFitJudgeRequest;
  context: AutonomousSourcingFitJudgeContext;
}> {
  const { brief } = begun;
  const keys = new Map<string, string>();
  const items = (
    list: readonly Readonly<{ id: string; sourceKey: string; text: string }>[],
  ): readonly AutonomousSourcingFitJudgeBriefItem[] =>
    Object.freeze(
      list.map((item) => {
        keys.set(item.id, item.sourceKey);
        return Object.freeze({ id: item.id, text: item.text });
      }),
    );
  const texts = (list: readonly Readonly<{ text: string }>[]) =>
    Object.freeze(list.map((item) => item.text));

  const mustHaves = items(brief.mustHaves);
  const niceToHaves = items(brief.niceToHaves);
  const antiPatterns = items(brief.antiPatterns);

  const learnings = begun.learnings
    .filter(
      (line) =>
        line.trim() !== "" &&
        !autonomousSourcingTextMentionsProtectedAttribute(line),
    )
    .slice(0, autonomousSourcingLearningLinesCeiling)
    .map((line) => redactPersonalData(line));

  const profile = toAutonomousSourcingFitProfile(
    begun.row.profileJson as Record<string, unknown>,
  );
  const persona =
    begun.persona === null
      ? null
      : Object.freeze({
          educationLevel: begun.persona.educationLevel,
          employment: begun.persona.employment,
          experienceYears: Object.freeze({
            max: begun.persona.experienceYears.max,
            min: begun.persona.experienceYears.min,
          }),
          locations: Object.freeze([...begun.persona.locations]),
          minTenureMonths: begun.persona.minTenureMonths,
          pastEmployers: Object.freeze([...begun.persona.pastEmployers]),
          sourceCompanies: Object.freeze([...begun.persona.sourceCompanies]),
          titles: Object.freeze([...begun.persona.titles]),
        });

  return Object.freeze({
    context: Object.freeze({
      brief: Object.freeze({
        antiPatternIds: Object.freeze(antiPatterns.map((item) => item.id)),
        mustHaveIds: Object.freeze(mustHaves.map((item) => item.id)),
        niceToHaveIds: Object.freeze(niceToHaves.map((item) => item.id)),
      }),
      keys,
      profileTexts: autonomousProfileTexts(profile),
      resultId: begun.row.resultId,
      seniority: readProfileSeniority(
        begun.row.profileJson,
        begun.seniorityBand,
        asOf,
      ),
    }),
    request: Object.freeze({
      input: Object.freeze({
        brief: Object.freeze({
          antiPatterns,
          company: Object.freeze({
            sellsTo: texts(brief.company.sellsTo),
            stageAndFunding: texts(brief.company.stageAndFunding),
            whatTheyDo: texts(brief.company.whatTheyDo),
          }),
          locationRule: texts(brief.locationRule),
          mustHaves,
          niceToHaves,
          seniority: texts(brief.seniority.texts),
          targetBackgrounds: texts(brief.targetBackgrounds),
        }),
        examples: toAutonomousSourcingFitJudgeExamples(begun.examples),
        learnings: Object.freeze(learnings),
        persona,
        profile,
        role: Object.freeze({ title: brief.role.title }),
      }),
      jsonSchema: begun.jsonSchema,
      model: begun.model,
      promptTemplate: begun.promptTemplate,
      reasoningEffort: begun.reasoningEffort,
      repair: null,
    }),
  });
}

// ---------------------------------------------------------------------------
// What the judge returned
// ---------------------------------------------------------------------------

/**
 * The reason a judgement gets when the seniority band, and nothing else, made it `no`. The model's
 * own sentence argued for a higher verdict, so it is not kept. The sentence says which side of the
 * band and what it was read from, and names no age and no duration.
 */
function seniorityCapReason(
  reading: AutonomousSourcingSeniorityReading,
): string {
  const side = reading.fit === "above" ? "above" : "below";
  return reading.level === null
    ? `The work history places this person ${side} the seniority band of this Role.`
    : `The current title states a level ${side} the seniority band of this Role.`;
}

/** The most rejections a repair request carries; the table holds no more. */
const maximumRejections = 200;

/** One row for the profile that was sent: a bounded judgement, or an invalid row with its reason. */
export function toAutonomousSourcingFitSettleRow(
  resolution: AutonomousSourcingFitResolution,
  context: AutonomousSourcingFitJudgeContext,
  options: Readonly<{ turns: 1 | 2 }>,
): AutonomousSourcingFitJudgementSettleRow {
  if (resolution.outcome === "invalid") {
    return Object.freeze({
      invalidReason: resolution.invalidReason,
      resultId: context.resultId,
      status: "invalid" as const,
      turns: options.turns,
    });
  }
  const key = (id: string): string => {
    const found = context.keys.get(id);
    if (found === undefined)
      throw new Error("autonomous_sourcing_fit_judge_unknown_id");
    return found;
  };
  return Object.freeze({
    antiPatternHits: Object.freeze(
      resolution.antiPatternHits.map((hit) =>
        Object.freeze({
          key: key(hit.id),
          quotes: Object.freeze([...hit.quotes]),
        }),
      ),
    ),
    confidence: resolution.confidence,
    fitRank: resolution.fitRank,
    modelVerdict: resolution.modelVerdict,
    mustHaves: Object.freeze(
      resolution.mustHaves.map((reading) =>
        Object.freeze({
          basis: reading.basis,
          inference: reading.inference,
          key: key(reading.id),
          modelReading: reading.modelReading,
          quotes: Object.freeze([...reading.quotes]),
          reading: reading.reading,
        }),
      ),
    ),
    niceToHaves: Object.freeze(
      resolution.niceToHaves.map((reading) =>
        Object.freeze({
          key: key(reading.id),
          modelReading: reading.modelReading,
          quotes: Object.freeze([...reading.quotes]),
          reading: reading.reading,
        }),
      ),
    ),
    reason: resolution.seniorityCapped
      ? seniorityCapReason(context.seniority)
      : resolution.reason,
    resultId: context.resultId,
    seniorityFit: context.seniority.fit,
    seniorityLevel: context.seniority.level,
    status: "judged" as const,
    stillToCheck: resolution.stillToCheck,
    turns: options.turns,
    verdict: resolution.finalVerdict,
  });
}

/** Provider refusals of the judge itself: no later call this round can succeed. */
const judgeUnavailableCodes: ReadonlySet<AutonomousSourcingFitJudgeFailureCode> =
  new Set([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ]);

/** True for a code that says the judge itself cannot be asked, so no later call can succeed. */
export function isAutonomousSourcingFitJudgeUnavailableCode(
  code: AutonomousSourcingFitJudgeFailureCode,
): boolean {
  return judgeUnavailableCodes.has(code);
}

// ---------------------------------------------------------------------------
// Worker: judge the profiles
// ---------------------------------------------------------------------------

export type AutonomousSourcingFitJudgeStepDependencies = Readonly<{
  doors: AutonomousSourcingFitJudgeWorkerPort & ClaimDoor & ReleaseDoor;
  judge: AutonomousSourcingFitJudgePort;
  clock?: AiRunClock;
  now?: () => Date;
  /** How long one step may spend before it yields. Defaults to 450 seconds. */
  budgetMilliseconds?: number;
  /** How many profiles run at once. Defaults to six. */
  waveSize?: number;
}>;

export type AutonomousSourcingFitJudgeStepResult = Readonly<{
  /**
   * `fit_done`: every queued batch was handled, or a stop reason ended the stage. `fit_yielded`: the
   * step ran out of time with profiles left, so a later step continues. `fit_backoff`: the provider
   * rate-limited the judge, so the next step waits until `retryAt`.
   */
  outcome:
    "fit_done" | "fit_yielded" | "fit_backoff" | "busy" | "stale" | "not_found";
  stopReason: AutonomousSourcingStopReason | null;
  /** Profiles planned in this step, which only the step that finds the round unplanned does. */
  planned: number;
  /** Results judged strong, maybe or no this step. */
  judged: number;
  /** Of those, the ones that went to the review queue. */
  queued: number;
  hidden: number;
  /** Judgements stored as invalid this step. */
  invalid: number;
  /** Results left not judged after two failed attempts. */
  notJudged: number;
  /** Model calls this step made. */
  calls: number;
  /** Of those, the second turns that repaired an answer. */
  repairTurns: number;
  /** Examples the calls of this step carried, counted per call, after the code screen. */
  examplesSent: number;
  /** Calls the examples door could not answer for, so the judge was asked with none. */
  examplesUnavailable: number;
  /** Profiles this step left for a later step or round. */
  pending: number;
  /** When a busy lease ends, or when a rate-limited judge may be asked again. */
  retryAt: string | null;
}>;

/**
 * A profile starts only when its two calls (150 seconds each, and the margin to settle them) still
 * fit in the step's budget, so a step stays inside the route's limit and the lease.
 */
const profileMarginMilliseconds = 330_000;
const defaultBudgetMilliseconds = 450_000;
const defaultWaveSize = 6;
const rateLimitBackoffMilliseconds = 30_000;

function stepResult(
  outcome: AutonomousSourcingFitJudgeStepResult["outcome"],
  fields: Partial<Omit<AutonomousSourcingFitJudgeStepResult, "outcome">> = {},
): AutonomousSourcingFitJudgeStepResult {
  return Object.freeze({
    calls: 0,
    examplesSent: 0,
    examplesUnavailable: 0,
    hidden: 0,
    invalid: 0,
    judged: 0,
    notJudged: 0,
    pending: 0,
    planned: 0,
    queued: 0,
    repairTurns: 0,
    retryAt: null,
    stopReason: null,
    ...fields,
    outcome,
  });
}

const stopOutcomeReasons: Readonly<
  Record<AutonomousSourcingFitJudgeStopOutcome, AutonomousSourcingStopReason>
> = Object.freeze({
  cycle_cap_reached: "cycle_cap_reached",
  monthly_cap_reached: "monthly_cap_reached",
  prompt_unavailable: "judge_prompt_unavailable",
  role_inactive: "role_inactive",
});

function isStopOutcome(
  outcome: string,
): outcome is AutonomousSourcingFitJudgeStopOutcome {
  return Object.hasOwn(stopOutcomeReasons, outcome);
}

/** The first that applies wins when two profiles of one wave stop for different reasons. */
const stopPrecedence: readonly AutonomousSourcingStopReason[] = [
  "role_inactive",
  "cycle_cap_reached",
  "monthly_cap_reached",
  "judge_prompt_unavailable",
  "judge_unavailable",
];

type Begun = Extract<
  BeginAutonomousSourcingFitJudgementPortResult,
  { outcome: "admitted" }
>;

type Measured = Readonly<{
  cost: AiRunCost;
  inputTokenCount: number;
  outputTokenCount: number;
}>;

type ProfileRun = Readonly<{
  examplesSent: number;
  examplesUnavailable: number;
  judged: number;
  queued: number;
  hidden: number;
  invalid: number;
  notJudged: number;
  calls: number;
  repairTurns: number;
  stopReason: AutonomousSourcingStopReason | null;
  /** The attempt number that was rate-limited, when one was. */
  rateLimitedAttempt: number | null;
  /** True once the profile needs nothing more this round. */
  finished: boolean;
  stale: boolean;
}>;

/** What one call left behind, for the settle door. */
type CallEnd = Readonly<{
  attemptNumber: number;
  /** True when the judge cannot be asked at all, so no later call this round can succeed. */
  unavailable: boolean;
  rateLimited: boolean;
  settled: Extract<
    SettleAutonomousSourcingFitJudgementPortResult,
    { outcome: "settled" | "replayed" }
  >;
}>;

/**
 * Runs one profile's attempts, a call at a time: begin, judge, settle. An attempt is the answer and,
 * when code rejected part of it, one repair turn, both in this step. A second attempt in the same
 * step starts only when the budget still allows two calls. A throw from the settle door propagates:
 * the batch stays claimed, and the next claim after the lease settles it as interrupted instead of
 * sending it again.
 */
async function runProfile(
  dependencies: AutonomousSourcingFitJudgeStepDependencies,
  claim: Readonly<{ claimToken: string }>,
  cycleId: string,
  pending: AutonomousSourcingFitJudgePendingBatch,
  hasBudgetForAnAttempt: () => boolean,
): Promise<ProfileRun> {
  const clock = dependencies.clock ?? systemAiRunClock;
  const now = dependencies.now ?? (() => new Date());
  const { doors } = dependencies;
  let judged = 0;
  let queued = 0;
  let hidden = 0;
  let invalid = 0;
  let notJudged = 0;
  let calls = 0;
  let repairTurns = 0;
  let examplesSent = 0;
  let examplesUnavailable = 0;
  const run = (fields: Partial<ProfileRun>): ProfileRun =>
    Object.freeze({
      calls,
      examplesSent,
      examplesUnavailable,
      finished: false,
      hidden,
      invalid,
      judged,
      notJudged,
      queued,
      rateLimitedAttempt: null,
      repairTurns,
      stale: false,
      stopReason: null,
      ...fields,
    });

  const callJudge = async (
    request: AutonomousSourcingFitJudgeRequest,
  ): Promise<AutonomousSourcingFitJudgeOutcome> => {
    try {
      return await dependencies.judge.judge(request);
    } catch {
      return {
        errorCode: "provider_unknown_failure",
        outcome: "failed",
        retryable: false,
      };
    }
  };
  /**
   * The examples of an admitted call, read before the call is made. A door that cannot answer for
   * the call (the claim moved, the run closed) leaves the judge to be asked with none, and says so
   * in the step's counts; a door that throws propagates, like every door between begin and settle,
   * so the batch stays claimed and the next claim settles it as interrupted.
   */
  const loadExamples = async (
    begun: Begun,
  ): Promise<readonly AutonomousSourcingFitJudgeExampleRow[]> => {
    const loaded = await doors.loadAutonomousSourcingFitJudgeExamples({
      aiRunId: begun.aiRunId,
      batchClaimToken: begun.batchClaimToken,
      batchId: pending.batchId,
    });
    if (loaded.outcome !== "loaded") {
      examplesUnavailable += 1;
      return [];
    }
    return loaded.examples;
  };
  const measure = (
    begun: Begun,
    outcome: AutonomousSourcingFitJudgeOutcome,
  ): Measured => ({
    cost: priceOpenAiRun(begun.model, outcome.usage ?? null, clock),
    inputTokenCount: outcome.inputTokenCount ?? 0,
    outputTokenCount: outcome.outputTokenCount ?? 0,
  });
  /** Settles one call and adds what the door says it wrote. A refusal throws, after the call is paid. */
  const settle = async (
    begun: Begun,
    measured: Measured,
    fields: Pick<
      SettleAutonomousSourcingFitJudgementCommand,
      "errorCode" | "kind" | "repairRejections" | "row"
    >,
  ): Promise<CallEnd | "stale"> => {
    const settled = await doors.settleAutonomousSourcingFitJudgement({
      ...fields,
      aiRunId: begun.aiRunId,
      batchClaimToken: begun.batchClaimToken,
      batchId: pending.batchId,
      cost: measured.cost,
      inputTokenCount: measured.inputTokenCount,
      outputTokenCount: measured.outputTokenCount,
    });
    if (settled.outcome === "stale") return "stale";
    if (settled.outcome !== "settled" && settled.outcome !== "replayed") {
      // The call was paid and the answer cannot be kept, so retrying the step must not send the
      // profile again as the same attempt: it stays claimed until its lease lapses.
      throw new Error(fitJudgeErrors.settleRefused);
    }
    judged += settled.judgedCount;
    queued += settled.queuedCount;
    hidden += settled.hiddenCount;
    invalid += settled.invalidCount;
    notJudged += settled.notJudgedCount;
    return {
      attemptNumber: begun.attemptNumber,
      rateLimited: fields.errorCode === "provider_rate_limited",
      settled,
      unavailable: fields.kind === "judge_unavailable",
    };
  };
  /** The settlement of a call that failed: the batch's own answer for each kind of failure. */
  const settleFailure = (
    begun: Begun,
    measured: Measured,
    code: AutonomousSourcingFitJudgeFailureCode,
    turns: 1 | 2,
    context: AutonomousSourcingFitJudgeContext,
  ): Promise<CallEnd | "stale"> => {
    if (code === "autonomous_sourcing_fit_judge_output_invalid") {
      return settle(begun, measured, {
        errorCode: null,
        kind: "answered",
        repairRejections: null,
        row: toAutonomousSourcingFitSettleRow(
          {
            invalidReason: "output_invalid",
            outcome: "invalid",
            rejections: [],
          },
          context,
          { turns },
        ),
      });
    }
    return settle(begun, measured, {
      errorCode: code,
      kind: judgeUnavailableCodes.has(code)
        ? "judge_unavailable"
        : "provider_failed",
      repairRejections: null,
      row: null,
    });
  };

  let attemptsMade = pending.attemptCount;

  /**
   * What an ended call means for the profile: null when it needs another attempt, or its final run
   * state when the profile is done for the round, the judge is unavailable or it was rate-limited.
   */
  const finishAttempt = (ended: CallEnd): ProfileRun | null => {
    if (ended.unavailable) return run({ stopReason: "judge_unavailable" });
    if (ended.settled.batchStatus === "persisted")
      return run({ finished: true });
    if (ended.rateLimited) {
      return run({ rateLimitedAttempt: ended.attemptNumber });
    }
    return null;
  };

  /**
   * One attempt: the answer and, when code rejected part of it, one repair turn. It returns the
   * profile's final state when the profile must stop here, "retry" when the repair cannot be asked
   * for and the next attempt should start from scratch, or how the last call ended.
   */
  const attempt = async (): Promise<ProfileRun | CallEnd | "retry"> => {
    const begun = await doors.beginAutonomousSourcingFitJudgement({
      batchId: pending.batchId,
      claimToken: claim.claimToken,
      cycleId,
      repairOfAiRunId: null,
    });
    if (begun.outcome === "already_settled") return run({ finished: true });
    if (isStopOutcome(begun.outcome)) {
      return run({ stopReason: stopOutcomeReasons[begun.outcome] });
    }
    if (begun.outcome !== "admitted") return run({ stale: true });
    attemptsMade = begun.attemptNumber;

    const built = buildAutonomousSourcingFitJudgeRequest(
      { ...begun, examples: await loadExamples(begun) },
      now(),
    );
    const readingOf = (output: unknown) =>
      resolveAutonomousSourcingFitJudgeOutput(output, {
        brief: built.context.brief,
        profileTexts: built.context.profileTexts,
        seniorityFit: built.context.seniority.fit,
      });
    examplesSent += built.request.input.examples.length;
    const first = await callJudge(built.request);
    calls += 1;
    const firstMeasured = measure(begun, first);
    if (first.outcome === "failed") {
      const ended = await settleFailure(
        begun,
        firstMeasured,
        first.errorCode,
        1,
        built.context,
      );
      return ended === "stale" ? run({ stale: true }) : ended;
    }

    const resolution = readingOf(first.output);
    const repair = autonomousSourcingFitRepairRequest(resolution);
    if (repair === null) {
      const ended = await settle(begun, firstMeasured, {
        errorCode: null,
        kind: "answered",
        repairRejections: null,
        row: toAutonomousSourcingFitSettleRow(resolution, built.context, {
          turns: 1,
        }),
      });
      return ended === "stale" ? run({ stale: true }) : ended;
    }

    // Code could use part of the answer: keep only what it rejected, then ask once more.
    const rejections = repair.rejections.slice(0, maximumRejections);
    const requested = await settle(begun, firstMeasured, {
      errorCode: null,
      kind: "repair_requested",
      repairRejections: rejections,
      row: null,
    });
    if (requested === "stale") return run({ stale: true });
    const second = await doors.beginAutonomousSourcingFitJudgement({
      batchId: pending.batchId,
      claimToken: claim.claimToken,
      cycleId,
      repairOfAiRunId: begun.aiRunId,
    });
    if (second.outcome === "already_settled") return run({ finished: true });
    if (isStopOutcome(second.outcome)) {
      return run({ stopReason: stopOutcomeReasons[second.outcome] });
    }
    if (second.outcome === "repair_unavailable") return "retry";
    if (second.outcome !== "admitted") return run({ stale: true });

    // The second turn's call has its own AI run, so its door read is its own: the same examples,
    // less any that may no longer be shown.
    const repairExamples = toAutonomousSourcingFitJudgeExamples(
      await loadExamples(second),
    );
    examplesSent += repairExamples.length;
    const repaired = await callJudge(
      Object.freeze({
        ...built.request,
        input: Object.freeze({
          ...built.request.input,
          examples: repairExamples,
        }),
        repair: Object.freeze({ previousOutput: first.output, rejections }),
      }),
    );
    calls += 1;
    repairTurns += 1;
    const secondMeasured = measure(second, repaired);
    if (repaired.outcome === "failed") {
      const ended = await settleFailure(
        second,
        secondMeasured,
        repaired.errorCode,
        2,
        built.context,
      );
      return ended === "stale" ? run({ stale: true }) : ended;
    }
    // The second answer is final: the code's reading of it stands, rejections and all.
    const ended = await settle(second, secondMeasured, {
      errorCode: null,
      kind: "answered",
      repairRejections: null,
      row: toAutonomousSourcingFitSettleRow(
        readingOf(repaired.output),
        built.context,
        {
          turns: 2,
        },
      ),
    });
    return ended === "stale" ? run({ stale: true }) : ended;
  };

  let attempts = 0;
  while (attemptsMade < autonomousSourcingFitJudgeMaximumAttempts) {
    if (attempts > 0 && !hasBudgetForAnAttempt()) return run({});
    attempts += 1;
    const result = await attempt();
    if (result === "retry") continue;
    if (!("settled" in result)) return result;
    const finished = finishAttempt(result);
    if (finished !== null) return finished;
  }
  return run({ finished: true });
}

/**
 * Judges the profiles of a round under its claim and releases the claim, so the next step claims
 * cleanly. A round's first step ranks the results the round may judge by how close each person's
 * title is to the persona that found them, saves a batch for each of the best ones up to the
 * policy's limit, and then judges them; a later step judges what is left queued. It never finalizes
 * the round. The claim token stays inside this step.
 *
 * Each profile gets at most two attempts of at most two calls, six profiles at a time. A stop outcome
 * (Role inactive, a cap, the prompt retired) or a judge that is not configured or not allowed ends
 * the stage and leaves the rest queued. A rate limit ends the step with a time to come back. Nothing
 * here switches on the round's enabled flag: a switched-off round still judges the profiles it
 * already paid for.
 */
export async function runAutonomousSourcingFitJudgeStep(
  dependencies: AutonomousSourcingFitJudgeStepDependencies,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingFitJudgeStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const waveSize = Math.max(1, dependencies.waveSize ?? defaultWaveSize);
  const startedAt = now().getTime();
  const { doors } = dependencies;
  const { cycleId } = command;
  const hasBudgetForAProfile = () =>
    now().getTime() - startedAt + profileMarginMilliseconds <= budget;

  const claim = await doors.claimAutonomousSourcingPersonaCycle(cycleId, {
    refreshTargets: false,
  });
  if (claim.outcome === "busy") {
    return stepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return stepResult(claim.outcome);

  const release = async () =>
    doors.releaseAutonomousSourcingCycle({
      claimToken: claim.claimToken,
      cycleId,
    });
  const leave = async (
    outcome: AutonomousSourcingFitJudgeStepResult["outcome"],
    fields: Partial<Omit<AutonomousSourcingFitJudgeStepResult, "outcome">> = {},
  ) => {
    const released = await release();
    return released.outcome === "released"
      ? stepResult(outcome, fields)
      : stepResult("stale");
  };

  const load = () =>
    doors.loadAutonomousSourcingFitJudgeStage({
      claimToken: claim.claimToken,
      cycleId,
    });
  let loaded = await load();
  if (loaded.outcome === "prompt_unavailable") {
    return leave("fit_done", { stopReason: "judge_prompt_unavailable" });
  }
  if (loaded.outcome !== "loaded") {
    await release();
    if (loaded.outcome === "stale" || loaded.outcome === "not_found") {
      return stepResult(loaded.outcome);
    }
    throw new Error(fitJudgeErrors.planInvalid);
  }

  let planned = 0;
  if (!loaded.planned) {
    const ranked = rankAutonomousSourcingFitCandidates(
      loaded.candidates,
      loaded.limit,
    );
    const plan = await doors.planAutonomousSourcingFitJudgements({
      claimToken: claim.claimToken,
      cycleId,
      resultIds: ranked.map((candidate) => candidate.resultId),
    });
    if (plan.outcome === "stale" || plan.outcome === "not_found") {
      await release();
      return stepResult(plan.outcome);
    }
    if (plan.outcome === "invalid_request") {
      // The results the round may judge changed between the read and the plan; a retry reads them
      // again.
      await release();
      throw new Error(fitJudgeErrors.planRefused);
    }
    planned = plan.outcome === "planned" ? plan.plannedCount : 0;
    loaded = await load();
    if (loaded.outcome !== "loaded") {
      await release();
      if (loaded.outcome === "stale" || loaded.outcome === "not_found") {
        return stepResult(loaded.outcome);
      }
      throw new Error(fitJudgeErrors.planInvalid);
    }
  }

  const queue = [...loaded.pending];
  let judged = 0;
  let queued = 0;
  let hidden = 0;
  let invalid = 0;
  let notJudged = 0;
  let calls = 0;
  let repairTurns = 0;
  let examplesSent = 0;
  let examplesUnavailable = 0;
  let unfinished = 0;
  let stopReason: AutonomousSourcingStopReason | null = null;
  let backoffAttempt: number | null = null;

  while (queue.length > 0 && stopReason === null && backoffAttempt === null) {
    if (!hasBudgetForAProfile()) break;
    const wave = queue.splice(0, waveSize);
    const settled = await Promise.allSettled(
      wave.map((batch) =>
        runProfile(dependencies, claim, cycleId, batch, hasBudgetForAProfile),
      ),
    );
    // Every profile of the wave settles before a failure is raised, so none is left running
    // without its result being read.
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
      invalid += result.invalid;
      notJudged += result.notJudged;
      calls += result.calls;
      repairTurns += result.repairTurns;
      examplesSent += result.examplesSent;
      examplesUnavailable += result.examplesUnavailable;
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

  const remaining = queue.length + unfinished;
  const totals = {
    calls,
    examplesSent,
    examplesUnavailable,
    hidden,
    invalid,
    judged,
    notJudged,
    pending: remaining,
    planned,
    queued,
    repairTurns,
  };
  if (backoffAttempt !== null) {
    return leave("fit_backoff", {
      ...totals,
      retryAt: new Date(
        now().getTime() + rateLimitBackoffMilliseconds * backoffAttempt,
      ).toISOString(),
      stopReason,
    });
  }
  return leave(
    remaining > 0 && stopReason === null ? "fit_yielded" : "fit_done",
    { ...totals, stopReason },
  );
}

// ---------------------------------------------------------------------------
// Worker: close the stage
// ---------------------------------------------------------------------------

export type AutonomousSourcingFitJudgeCloseStepResult =
  | Readonly<{ outcome: "closed" | "replayed"; notReachedCount: number }>
  | Readonly<{ outcome: "busy"; retryAt: string | null }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/**
 * Settles the batches the round left queued as not reached, so their results wait for the next
 * round's plan: claim, close, release inside one step so the claim token never leaves it. The claim
 * settles everything a dead holder left in the air first, so no call can be in flight when the door
 * closes the stage, and a refusal is a defect that throws.
 */
export async function closeAutonomousSourcingFitJudgeStageStep(
  doors: Pick<
    AutonomousSourcingFitJudgeWorkerPort,
    "closeAutonomousSourcingFitJudgeStage"
  > &
    ClaimDoor &
    ReleaseDoor,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingFitJudgeCloseStepResult> {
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
  const closed = await doors.closeAutonomousSourcingFitJudgeStage({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
  });
  if (closed.outcome === "invalid_state") {
    throw new Error(fitJudgeErrors.closeRefused);
  }
  const released = await doors.releaseAutonomousSourcingCycle({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
  });
  if (!("notReachedCount" in closed)) {
    return Object.freeze({
      outcome:
        closed.outcome === "not_found"
          ? ("not_found" as const)
          : ("stale" as const),
    });
  }
  if (released.outcome !== "released") {
    return Object.freeze({ outcome: "stale" as const });
  }
  return Object.freeze({
    notReachedCount: closed.notReachedCount,
    outcome: closed.outcome,
  });
}
