/**
 * The candidate pipeline is the one contract both delivery tracks share, so
 * its legal graph lives here in framework-free code and is mirrored by
 * `private.transition_candidate` in SQL. Both enforce the same edges: the
 * database stays authoritative when a caller reaches it directly, and callers
 * still get a typed rejection before spending a round trip.
 *
 * Side conditions the wireframes describe as pipeline "side states" —
 * LinkedIn-only, bounce-paused, sequence-completed-no-response — are not
 * pipeline states here because the checked schema models them on the campaign
 * membership and sequence enrollment instead. A candidate keeps its pipeline
 * state while those flags change.
 */

export type CandidatePipelineState =
  | "client_approved"
  | "client_passed"
  | "cpl_approved"
  | "cpl_rejected"
  | "hired"
  | "in_sequence"
  | "interviewing"
  | "introduced"
  | "offer"
  | "offer_declined"
  | "published"
  | "rejected_by_client"
  | "replied"
  | "scheduled"
  | "submitted"
  | "surfaced";

export type CandidateActorKind =
  "external_user" | "member" | "person" | "provider" | "system";

export type CandidateTransitionActor =
  | Readonly<{ externalActorId: string; kind: "external_user" }>
  | Readonly<{ kind: "member"; memberId: string }>
  | Readonly<{ kind: "person"; personId: string }>
  | Readonly<{ kind: "provider"; providerConnectionId: string }>
  | Readonly<{ kind: "system" }>;

export type CandidateTransitionIntent = Readonly<{
  actor: CandidateTransitionActor;
  from: CandidatePipelineState;
  reason: string | null;
  sourceId: string | null;
  sourceType: string;
  to: CandidatePipelineState;
}>;

export type NormalizedCandidateTransition = Readonly<{
  actor: CandidateTransitionActor;
  from: CandidatePipelineState;
  reason: string | null;
  sourceId: string | null;
  sourceType: string;
  to: CandidatePipelineState;
}>;

export type CandidateTransitionError = Readonly<{
  code:
    | "candidate_transition_reason_required"
    | "candidate_transition_source_required"
    | "illegal_candidate_transition";
  kind: "validation";
}>;

export type CandidateTransitionResult =
  | Readonly<{ ok: true; value: NormalizedCandidateTransition }>
  | Readonly<{ error: CandidateTransitionError; ok: false }>;

export type CandidateHistoryEvent = Readonly<{
  from: CandidatePipelineState | null;
  sequenceNumber: number;
  to: CandidatePipelineState;
}>;

export type CandidateHistoryError = Readonly<{
  code:
    | "candidate_history_broken_chain"
    | "candidate_history_illegal_transition"
    | "candidate_history_invalid_origin"
    | "candidate_history_out_of_sequence";
  kind: "validation";
}>;

export type CandidateHistoryResult =
  | Readonly<{
      ok: true;
      value: Readonly<{
        sequenceNumber: number;
        state: CandidatePipelineState;
      }>;
    }>
  | Readonly<{ error: CandidateHistoryError; ok: false }>;

const boundaryWhitespacePattern =
  /^[\u0009-\u000d\u0020]+|[\u0009-\u000d\u0020]+$/gu;

/**
 * Every candidacy begins here, written as sequence number 1 when the sourcing
 * run surfaces the person.
 */
export const initialCandidatePipelineState = "surfaced" as const;

/**
 * The complete legal graph. It is forward-only on purpose: a mistaken move is
 * corrected by a new, explicitly modelled edge rather than by silently walking
 * the pipeline backwards, which would make the event log stop explaining what
 * happened. Two corrections are modelled. A marked client correction adds the
 * explicit `client_passed -> client_approved` and `client_approved ->
 * client_passed` edges before an introduction. A Member's own review decision
 * can be changed while the Candidacy has not been published, through the
 * explicit `cpl_approved -> cpl_rejected` and `cpl_rejected -> cpl_approved`
 * edges, each recorded by a review action that supersedes the earlier one;
 * nothing leaves `published` or later for `cpl_rejected`. The original decision
 * remains in history in every case. Two other edges look like shortcuts and are
 * not:
 *
 * - `published -> replied` carries LinkedIn-only candidates, who are published
 *   and worked in HeyReach but never enter an email sequence.
 * - `submitted -> introduced` carries roles with client review switched off
 *   (V1-CLI-11), where the Submission is recorded as bypassed and no client
 *   decision is ever taken.
 *
 * After the introduction the client's answer is the outcome. `hired`,
 * `offer_declined` and `rejected_by_client` are terminal: a hire, a declined
 * offer and a client rejection are each final, so a mistaken one is a new
 * modelled edge, not a walk backwards. `rejected_by_client` is
 * reachable from `introduced` as well, because a Role with client review
 * switched off reaches `introduced` without any earlier client decision and the
 * introduction is then the client's first look.
 */
const legalTransitions = Object.freeze({
  client_approved: Object.freeze(["client_passed", "introduced"] as const),
  client_passed: Object.freeze(["client_approved"] as const),
  cpl_approved: Object.freeze(["published", "cpl_rejected"] as const),
  cpl_rejected: Object.freeze(["cpl_approved"] as const),
  hired: Object.freeze([] as const),
  in_sequence: Object.freeze(["replied"] as const),
  interviewing: Object.freeze(["offer", "rejected_by_client"] as const),
  introduced: Object.freeze(["scheduled", "rejected_by_client"] as const),
  offer: Object.freeze([
    "hired",
    "offer_declined",
    "rejected_by_client",
  ] as const),
  offer_declined: Object.freeze([] as const),
  published: Object.freeze(["in_sequence", "replied"] as const),
  rejected_by_client: Object.freeze([] as const),
  replied: Object.freeze(["submitted"] as const),
  scheduled: Object.freeze(["interviewing", "rejected_by_client"] as const),
  submitted: Object.freeze([
    "client_approved",
    "client_passed",
    "introduced",
  ] as const),
  surfaced: Object.freeze(["cpl_approved", "cpl_rejected"] as const),
} as const satisfies Record<
  CandidatePipelineState,
  readonly CandidatePipelineState[]
>);

/**
 * States that record a negative judgement. The reason is what makes the
 * feedback loop work, so it is required here and by the matching database
 * check constraint rather than being enforced only in a form.
 */
const reasonRequiredStates = Object.freeze(
  new Set<CandidatePipelineState>(["client_passed", "cpl_rejected"]),
);

export const candidatePipelineStates: readonly CandidatePipelineState[] =
  Object.freeze(
    Object.keys(legalTransitions).sort() as CandidatePipelineState[],
  );

const illegalCandidateTransition = Object.freeze({
  code: "illegal_candidate_transition",
  kind: "validation",
} as const satisfies CandidateTransitionError);

const reasonRequired = Object.freeze({
  code: "candidate_transition_reason_required",
  kind: "validation",
} as const satisfies CandidateTransitionError);

const sourceRequired = Object.freeze({
  code: "candidate_transition_source_required",
  kind: "validation",
} as const satisfies CandidateTransitionError);

function trim(value: string): string {
  return value.replace(boundaryWhitespacePattern, "");
}

/**
 * The two edges that change a Member's review decision. Like publication they
 * carry a source the database checks: the review action that records the new
 * decision and supersedes the earlier one.
 */
function isDecisionSwitch(
  from: CandidatePipelineState,
  to: CandidatePipelineState,
): boolean {
  return (
    (from === "cpl_approved" && to === "cpl_rejected") ||
    (from === "cpl_rejected" && to === "cpl_approved")
  );
}

/** Report whether one edge of the pipeline graph is legal. */
export function isLegalCandidateTransition(
  from: CandidatePipelineState,
  to: CandidatePipelineState,
): boolean {
  const allowed: readonly CandidatePipelineState[] = legalTransitions[from];
  return allowed.includes(to);
}

/** List the states one state may legally move to, in declaration order. */
export function candidateTransitionsFrom(
  from: CandidatePipelineState,
): readonly CandidatePipelineState[] {
  return legalTransitions[from];
}

/** Report whether a state has no legal successor. */
export function isTerminalCandidatePipelineState(
  state: CandidatePipelineState,
): boolean {
  return legalTransitions[state].length === 0;
}

/** Report whether reaching a state requires a recorded reason. */
export function candidateTransitionRequiresReason(
  to: CandidatePipelineState,
): boolean {
  return reasonRequiredStates.has(to);
}

/**
 * Validate one intended move and normalize the values that are written to the
 * event log. Callers persist the returned transition; they never write a state
 * change any other way.
 */
export function evaluateCandidateTransition(
  intent: CandidateTransitionIntent,
): CandidateTransitionResult {
  if (!isLegalCandidateTransition(intent.from, intent.to)) {
    return Object.freeze({ error: illegalCandidateTransition, ok: false });
  }

  const sourceType = trim(intent.sourceType);
  if (
    sourceType === "" ||
    (intent.to === "published" &&
      (sourceType !== "campaign_membership" ||
        intent.sourceId === null ||
        trim(intent.sourceId) === "")) ||
    (isDecisionSwitch(intent.from, intent.to) &&
      (sourceType !== "review_action" ||
        intent.sourceId === null ||
        trim(intent.sourceId) === ""))
  ) {
    return Object.freeze({ error: sourceRequired, ok: false });
  }

  const trimmedReason =
    intent.reason === null ? null : trim(intent.reason) || null;
  if (candidateTransitionRequiresReason(intent.to) && trimmedReason === null) {
    return Object.freeze({ error: reasonRequired, ok: false });
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({
      actor: intent.actor,
      from: intent.from,
      reason: trimmedReason,
      sourceId: intent.sourceId,
      sourceType,
      to: intent.to,
    }),
  });
}

const brokenChain = Object.freeze({
  code: "candidate_history_broken_chain",
  kind: "validation",
} as const satisfies CandidateHistoryError);

const historyIllegalTransition = Object.freeze({
  code: "candidate_history_illegal_transition",
  kind: "validation",
} as const satisfies CandidateHistoryError);

const invalidOrigin = Object.freeze({
  code: "candidate_history_invalid_origin",
  kind: "validation",
} as const satisfies CandidateHistoryError);

const outOfSequence = Object.freeze({
  code: "candidate_history_out_of_sequence",
  kind: "validation",
} as const satisfies CandidateHistoryError);

/**
 * Rebuild a candidacy's current state from its event log alone. Nothing in the
 * product depends on this at request time; it exists so the log can be proven
 * complete, which is the precondition for V2 analytics being a view over it.
 */
export function replayCandidateHistory(
  events: readonly CandidateHistoryEvent[],
): CandidateHistoryResult {
  const first = events[0];
  if (
    first === undefined ||
    first.sequenceNumber !== 1 ||
    first.from !== null ||
    first.to !== initialCandidatePipelineState
  ) {
    return Object.freeze({ error: invalidOrigin, ok: false });
  }

  let state: CandidatePipelineState = first.to;

  for (let index = 1; index < events.length; index += 1) {
    const event = events[index];
    if (event === undefined || event.sequenceNumber !== index + 1) {
      return Object.freeze({ error: outOfSequence, ok: false });
    }
    if (event.from !== state) {
      return Object.freeze({ error: brokenChain, ok: false });
    }
    if (!isLegalCandidateTransition(event.from, event.to)) {
      return Object.freeze({ error: historyIllegalTransition, ok: false });
    }
    state = event.to;
  }

  return Object.freeze({
    ok: true,
    value: Object.freeze({ sequenceNumber: events.length, state }),
  });
}
