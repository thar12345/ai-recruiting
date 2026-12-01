/**
 * The outcome record: one event for every decision or result of every search, in one shape.
 *
 * The mapping from the source tables to events runs in SQL, so no person's data crosses to the worker. This
 * module is the reviewed statement of that mapping: the vocabularies, which stage and outcome each source can
 * produce, which list of reason codes each one copies from, and how a pipeline state maps to a stage.
 * scripts/database/talent-intelligence-outcome-events-catalogue.test.ts holds every list here equal to the
 * literals of the migration.
 *
 * A reason code is copied word for word from the field its source keeps codes in and is kept only when it
 * has the shape of a code, which no sentence has. Free text is never read: notes, reply bodies, labels, model
 * reasons, correction notes and state-event reasons are not copied.
 *
 * Contacted is the pipeline states `published` and `in_sequence`. A person reached only through LinkedIn has
 * the `published` event and no `in_sequence` one, because no state records a LinkedIn send; that is a known
 * gap, not a missing event.
 */

/** The rule that maps a source row to an event. A change to it is a new version and the events are rebuilt. */
export const outcomeProjectionRuleVersion = 1;

export const outcomeEventSourceKinds = [
  "autonomous_judgement",
  "chat_run_result",
  "autonomous_review_decision",
  "chat_review_action",
  "candidate_state_event",
  "reply_label_event",
  "triage_close_feedback",
  "submission_decision",
  "submission_decision_correction",
] as const;
export type OutcomeEventSourceKind = (typeof outcomeEventSourceKinds)[number];

/** The walks that restamp an event after it was projected. */
export const outcomeRestampKinds = [
  "employer_restamp",
  "training_use_restamp",
] as const;
export type OutcomeRestampKind = (typeof outcomeRestampKinds)[number];

/** One cursor row per walk: the nine sources, then the two restamps. */
export const outcomeProjectionCursorKinds = [
  ...outcomeEventSourceKinds,
  ...outcomeRestampKinds,
] as const;
export type OutcomeProjectionCursorKind =
  (typeof outcomeProjectionCursorKinds)[number];

export const outcomeEventStages = [
  "judged",
  "cpl_reviewed",
  "contacted",
  "replied",
  "triage_closed",
  "submitted",
  "client_decided",
  "introduced",
  "scheduled",
  "interviewing",
  "offer",
  "hired",
  "offer_declined",
  "rejected_by_client",
] as const;
export type OutcomeEventStage = (typeof outcomeEventStages)[number];

/**
 * The lists of reason codes. Each is the name of the field a source keeps its codes in, so a count over one
 * list never mixes the vocabularies of two sources.
 */
export const outcomeReasonLists = [
  "autonomous_review_quick_picks",
  "candidate_review_approval",
  "candidate_review_rejection",
  "triage_decline_chips",
  "triage_not_interested_chips",
  "slack_client_pass_reasons",
] as const;
export type OutcomeReasonList = (typeof outcomeReasonLists)[number];

/** A code is letters, digits and `_:.-`, so a role brain item id (`brain:<uuid>`) and a bare uuid both pass. */
export const outcomeReasonCodePattern = /^[A-Za-z0-9_:.-]{1,100}$/u;
export const outcomeReasonCodesMaximum = 50;

export function isOutcomeReasonCode(value: string): boolean {
  return outcomeReasonCodePattern.test(value);
}

/**
 * The codes an event keeps from the ones a source holds, in the source's order, and how many were dropped:
 * a value that is not a string, one that is not a code, and every code past the maximum.
 */
export function selectOutcomeReasonCodes(raw: readonly (string | null)[]): {
  readonly codes: readonly string[];
  readonly dropped: number;
} {
  const codes: string[] = [];
  for (const value of raw) {
    if (
      value !== null &&
      isOutcomeReasonCode(value) &&
      codes.length < outcomeReasonCodesMaximum
    ) {
      codes.push(value);
    }
  }
  return Object.freeze({
    codes: Object.freeze(codes),
    dropped: raw.length - codes.length,
  });
}

/**
 * The pipeline states that become an event, with the stage and outcome each gives. The six states left out
 * have a better source: `surfaced` is the result itself, `cpl_approved` and `cpl_rejected` are the review
 * decisions, `replied` is the label event and `client_approved` and `client_passed` are the client's decision.
 */
export const outcomePipelineStateMapping = Object.freeze({
  published: { outcome: "published", stage: "contacted" },
  in_sequence: { outcome: "in_sequence", stage: "contacted" },
  submitted: { outcome: "submitted", stage: "submitted" },
  introduced: { outcome: "introduced", stage: "introduced" },
  scheduled: { outcome: "scheduled", stage: "scheduled" },
  interviewing: { outcome: "interviewing", stage: "interviewing" },
  offer: { outcome: "offer", stage: "offer" },
  hired: { outcome: "hired", stage: "hired" },
  offer_declined: { outcome: "offer_declined", stage: "offer_declined" },
  rejected_by_client: {
    outcome: "rejected_by_client",
    stage: "rejected_by_client",
  },
} as const satisfies Readonly<
  Record<
    string,
    { readonly stage: OutcomeEventStage; readonly outcome: string }
  >
>);
export type OutcomePipelineState = keyof typeof outcomePipelineStateMapping;
export const outcomePipelineStates = Object.freeze(
  Object.keys(outcomePipelineStateMapping) as OutcomePipelineState[],
);
export const outcomeSkippedPipelineStates = [
  "surfaced",
  "cpl_approved",
  "cpl_rejected",
  "replied",
  "client_approved",
  "client_passed",
] as const;

export interface OutcomeEventShape {
  readonly sourceKind: OutcomeEventSourceKind;
  readonly stage: OutcomeEventStage;
  readonly outcome: string;
  /** The lists the event may carry; `null` is an event with no list, and no codes. */
  readonly reasonLists: readonly (OutcomeReasonList | null)[];
}

function shapes(
  sourceKind: OutcomeEventSourceKind,
  stage: OutcomeEventStage,
  outcomes: readonly string[],
  reasonLists: readonly (OutcomeReasonList | null)[],
): readonly OutcomeEventShape[] {
  return outcomes.map((outcome) =>
    Object.freeze({
      outcome,
      reasonLists: Object.freeze([...reasonLists]),
      sourceKind,
      stage,
    }),
  );
}

/**
 * Every (source, stage, outcome) an event can have with the lists it may carry. A review has the same two
 * outcomes in either path. An autonomous review always has its picks list, empty when no pick was made; a
 * chat review has a list only when the review wrote a feedback event with codes.
 */
export const outcomeEventShapes: readonly OutcomeEventShape[] = Object.freeze([
  ...shapes(
    "autonomous_judgement",
    "judged",
    ["strong", "maybe", "no"],
    [null],
  ),
  ...shapes(
    "chat_run_result",
    "judged",
    ["match", "near_miss", "hidden"],
    [null],
  ),
  ...shapes(
    "autonomous_review_decision",
    "cpl_reviewed",
    ["approved", "rejected"],
    ["autonomous_review_quick_picks"],
  ),
  ...shapes(
    "chat_review_action",
    "cpl_reviewed",
    ["approved"],
    [null, "candidate_review_approval"],
  ),
  ...shapes(
    "chat_review_action",
    "cpl_reviewed",
    ["rejected"],
    [null, "candidate_review_rejection"],
  ),
  ...outcomePipelineStates.flatMap((state) =>
    shapes(
      "candidate_state_event",
      outcomePipelineStateMapping[state].stage,
      [outcomePipelineStateMapping[state].outcome],
      [null],
    ),
  ),
  ...shapes(
    "reply_label_event",
    "replied",
    ["interested", "not_interested", "other"],
    [null],
  ),
  ...shapes(
    "triage_close_feedback",
    "triage_closed",
    ["declined"],
    ["triage_decline_chips"],
  ),
  ...shapes(
    "triage_close_feedback",
    "triage_closed",
    ["not_interested"],
    ["triage_not_interested_chips"],
  ),
  ...shapes("submission_decision", "client_decided", ["approved"], [null]),
  ...shapes(
    "submission_decision",
    "client_decided",
    ["passed"],
    [null, "slack_client_pass_reasons"],
  ),
  ...shapes(
    "submission_decision_correction",
    "client_decided",
    ["approved", "passed"],
    [null],
  ),
]);

/** The stage-keyed view of the shapes: the outcomes a stage can have, in first-seen order. */
export const outcomeEventOutcomesByStage: Readonly<
  Record<OutcomeEventStage, readonly string[]>
> = Object.freeze(
  Object.fromEntries(
    outcomeEventStages.map((stage) => [
      stage,
      Object.freeze([
        ...new Set(
          outcomeEventShapes
            .filter((shape) => shape.stage === stage)
            .map((shape) => shape.outcome),
        ),
      ]),
    ]),
  ) as Record<OutcomeEventStage, readonly string[]>,
);

export function isOutcomeEventShape(
  sourceKind: string,
  stage: string,
  outcome: string,
  reasonList: string | null,
): boolean {
  return outcomeEventShapes.some(
    (shape) =>
      shape.sourceKind === sourceKind &&
      shape.stage === stage &&
      shape.outcome === outcome &&
      (shape.reasonLists as readonly (string | null)[]).includes(reasonList),
  );
}

/** Where a person was found. `unknown` is the recorded answer when no link reaches a search. */
export const outcomeFoundPaths = [
  "autonomous_search",
  "chat_search",
  "chat_import",
  "unknown",
] as const;
export type OutcomeFoundPath = (typeof outcomeFoundPaths)[number];

export const outcomeFoundSourceGroups = [
  "mentioned",
  "member",
  "recommended",
  "market",
] as const;
export type OutcomeFoundSourceGroup = (typeof outcomeFoundSourceGroups)[number];

/** The market signal kinds a search carries are a subset of a closed list the search keeps; this is a cap. */
export const outcomeMarketSignalKindsMaximum = 50;

/** How the employer at the time was decided: a covering stint, no such stint, or no career facts yet. */
export const outcomeEmployerStatuses = [
  "known",
  "no_covering_stint",
  "no_career_facts",
] as const;
export type OutcomeEmployerStatus = (typeof outcomeEmployerStatuses)[number];

/** The client's training-use flag in force at the instant of the event. */
export const outcomeTrainingUses = ["allowed", "denied", "unknown"] as const;
export type OutcomeTrainingUse = (typeof outcomeTrainingUses)[number];

export const outcomeProjectOutcomes = [
  "projected",
  "busy",
  "invalid_request",
] as const;
export type OutcomeProjectOutcome = (typeof outcomeProjectOutcomes)[number];

export const outcomeRestampOutcomes = [
  "restamped",
  "busy",
  "invalid_request",
] as const;
export type OutcomeRestampOutcome = (typeof outcomeRestampOutcomes)[number];

/**
 * A walk reads the next rows of one table by primary key, takes the ones that are due and keeps its place in
 * the database. The door takes 1 to the maximum rows; a run takes the default for at most the rounds below
 * for each walk, so one run's work is bounded and the next one resumes where this one stopped.
 */
export const outcomeProjectionScanLimit = 1000;
export const outcomeProjectionScanLimitMaximum = 2000;
export const outcomeProjectionRoundsPerKind = 20;
export const outcomeRestampScanLimit = 2000;
export const outcomeRestampScanLimitMaximum = 5000;
export const outcomeRestampRoundsPerKind = 10;
