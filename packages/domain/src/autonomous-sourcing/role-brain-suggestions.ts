import type {
  AutonomousSourcingReading,
  AutonomousSourcingVerdict,
} from "./verdict.ts";
import type {
  autonomousSourcingRejectReasonCodes,
  AutonomousSourcingReviewDecision,
} from "./review-reason.ts";

type AutonomousSourcingRejectReasonCode =
  (typeof autonomousSourcingRejectReasonCodes)[number];

/**
 * When the Members keep disagreeing with the judge in the same way, the Role
 * Brain may be wrong, and the engine says so. It never edits the Role Brain: a
 * suggestion is a note for a Member, who changes the Role Brain on the Overview
 * through the doors that already exist and approves the change like any other.
 *
 * Two kinds of disagreement are counted, one per subject:
 *
 * - `approved_missing_must_have`: a Member approved a person the judge read as
 *   `not_met` on a must-have. The subject is that must-have's stable key. Such a
 *   person is hidden from the queue, so only the reject sample, which shows a
 *   Member a few of them, can produce one.
 * - `rejected_meeting_all`: a Member rejected a person the judge called strong or
 *   maybe with every must-have `met`, and gave a quick pick. The subject is the
 *   pick; `other` means nothing without its note and is never a subject.
 *
 * A decision counts when it is current (a later decision did not supersede it),
 * the judgement it was made on is pinned to the Role's approved Role Brain version
 * (so a Member's edit is never second-guessed by evidence gathered under the old
 * one), and no earlier suggestion on the same subject has cited it. Dismissing a
 * suggestion therefore never lets the same decisions raise it again. A suggestion
 * opens when its subject has `minDisagreements` such decisions; while one is open,
 * later decisions on its subject join its evidence instead.
 *
 * `private.autonomous_sourcing_role_brain_disagreements` and
 * `private.raise_autonomous_sourcing_role_brain_suggestions` run the same rule in
 * SQL, and `role-brain-suggestions.vectors.json` is executed by both.
 * `scripts/database/autonomous-sourcing-role-brain-suggestion-catalogue.test.ts`
 * fails when a literal differs from the values here.
 */

export const autonomousSourcingRoleBrainSuggestionKinds = [
  "approved_missing_must_have",
  "rejected_meeting_all",
] as const;
export type AutonomousSourcingRoleBrainSuggestionKind =
  (typeof autonomousSourcingRoleBrainSuggestionKinds)[number];

export const autonomousSourcingRoleBrainSuggestionStatuses = [
  "open",
  "dismissed",
  "done",
  "out_of_date",
] as const;
export type AutonomousSourcingRoleBrainSuggestionStatus =
  (typeof autonomousSourcingRoleBrainSuggestionStatuses)[number];

/** What a Member can do with an open suggestion. */
export const autonomousSourcingRoleBrainSuggestionResolutions = [
  "dismissed",
  "done",
] as const satisfies readonly AutonomousSourcingRoleBrainSuggestionStatus[];
export type AutonomousSourcingRoleBrainSuggestionResolution =
  (typeof autonomousSourcingRoleBrainSuggestionResolutions)[number];

/**
 * The reject quick picks that can be a subject, `other` left out. So is
 * `company_too_strong`: the Role Brain cannot change how strong the client is, and
 * a company the Members keep rejecting as too strong leaves the Role's list through
 * the company cluster in `reason-clusters.ts` instead.
 */
export const autonomousSourcingRoleBrainSuggestionRejectPicks = [
  "wrong_level",
  "wrong_background",
  "wrong_company_type",
  "job_hopper",
  "location",
] as const satisfies readonly AutonomousSourcingRejectReasonCode[];
export type AutonomousSourcingRoleBrainSuggestionRejectPick =
  (typeof autonomousSourcingRoleBrainSuggestionRejectPicks)[number];

/** What the policy says when no later version changed it. */
export const autonomousSourcingRoleBrainSuggestionDefaults = {
  minDisagreements: 5,
} as const;

/** The range the policy column's CHECK allows, both ends included. */
export const autonomousSourcingRoleBrainSuggestionRanges = {
  minDisagreements: [2, 100],
} as const;

/** One review decision as the rule reads it. */
export type AutonomousSourcingRoleBrainDecision = Readonly<{
  decisionId: string;
  decision: AutonomousSourcingReviewDecision;
  quickPicks: readonly string[];
  /** The final verdict of the judgement the Member saw. */
  judgeVerdict: AutonomousSourcingVerdict;
  /** The code-kept reading of each must-have, never its evidence. */
  readings: readonly Readonly<{
    stableKey: string;
    reading: AutonomousSourcingReading;
  }>[];
  /** A later decision of the same result replaced this one. */
  superseded: boolean;
  /** The judgement is pinned to the Role's approved Role Brain version. */
  onApprovedVersion: boolean;
}>;

/** A suggestion already raised on a subject, whatever became of it. */
export type AutonomousSourcingRoleBrainSuggestionCitation = Readonly<{
  kind: AutonomousSourcingRoleBrainSuggestionKind;
  subjectKey: string;
  status: AutonomousSourcingRoleBrainSuggestionStatus;
  decisionIds: readonly string[];
}>;

export type AutonomousSourcingRoleBrainDisagreementRule = Readonly<{
  /** The fewest decisions on one subject before a suggestion opens. */
  minDisagreements: number;
  /** The stable keys of the approved version's must-have items. */
  mustHaveKeys: readonly string[];
}>;

/** One decision's disagreement with the judge on one subject. */
export type AutonomousSourcingRoleBrainDisagreement = Readonly<{
  kind: AutonomousSourcingRoleBrainSuggestionKind;
  subjectKey: string;
  decisionId: string;
}>;

export type AutonomousSourcingRoleBrainSuggestionPlan = Readonly<{
  kind: AutonomousSourcingRoleBrainSuggestionKind;
  subjectKey: string;
  /** The decisions to cite, each once, in id order. */
  decisionIds: readonly string[];
  /** `raise` opens a suggestion; `add` joins the one already open. */
  action: "raise" | "add";
}>;

const rejectPickSet: ReadonlySet<string> = new Set(
  autonomousSourcingRoleBrainSuggestionRejectPicks,
);

function compareCodes(left: string, right: string): number {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

/**
 * Every disagreement the decisions hold that no suggestion has cited yet, one per
 * decision and subject, ordered by kind, subject and decision id. The threshold
 * is not applied here. A decision with several `not_met` must-haves or several
 * picks is one disagreement on each.
 */
export function listAutonomousSourcingRoleBrainDisagreements(
  decisions: readonly AutonomousSourcingRoleBrainDecision[],
  rule: Pick<AutonomousSourcingRoleBrainDisagreementRule, "mustHaveKeys">,
  suggestions: readonly AutonomousSourcingRoleBrainSuggestionCitation[],
): readonly AutonomousSourcingRoleBrainDisagreement[] {
  const cited = new Set(
    suggestions.flatMap((suggestion) =>
      suggestion.decisionIds.map(
        (decisionId) =>
          `${suggestion.kind}\u0000${suggestion.subjectKey}\u0000${decisionId}`,
      ),
    ),
  );
  const mustHaveKeys = new Set(rule.mustHaveKeys);
  const found = new Map<string, AutonomousSourcingRoleBrainDisagreement>();
  const add = (
    kind: AutonomousSourcingRoleBrainSuggestionKind,
    subjectKey: string,
    decisionId: string,
  ): void => {
    const key = `${kind}\u0000${subjectKey}\u0000${decisionId}`;
    if (!cited.has(key)) found.set(key, { decisionId, kind, subjectKey });
  };

  for (const decision of decisions) {
    if (decision.superseded || !decision.onApprovedVersion) continue;
    if (decision.decision === "approved") {
      for (const reading of decision.readings) {
        if (
          reading.reading === "not_met" &&
          mustHaveKeys.has(reading.stableKey)
        ) {
          add(
            "approved_missing_must_have",
            reading.stableKey,
            decision.decisionId,
          );
        }
      }
    } else if (
      decision.judgeVerdict !== "no" &&
      decision.readings.every((reading) => reading.reading === "met")
    ) {
      for (const pick of decision.quickPicks) {
        if (rejectPickSet.has(pick)) {
          add("rejected_meeting_all", pick, decision.decisionId);
        }
      }
    }
  }

  return [...found.values()].sort(
    (left, right) =>
      compareCodes(left.kind, right.kind) ||
      compareCodes(left.subjectKey, right.subjectKey) ||
      compareCodes(left.decisionId, right.decisionId),
  );
}

/**
 * What one sweep of a Role does: for each subject, the decisions to cite and
 * whether that opens a suggestion or joins the open one. A subject with no open
 * suggestion needs `minDisagreements` uncited decisions; a subject with one takes
 * every uncited decision, however few.
 */
export function findAutonomousSourcingRoleBrainDisagreements(
  decisions: readonly AutonomousSourcingRoleBrainDecision[],
  rule: AutonomousSourcingRoleBrainDisagreementRule,
  suggestions: readonly AutonomousSourcingRoleBrainSuggestionCitation[],
): readonly AutonomousSourcingRoleBrainSuggestionPlan[] {
  const open = new Set(
    suggestions
      .filter((suggestion) => suggestion.status === "open")
      .map((suggestion) => `${suggestion.kind}\u0000${suggestion.subjectKey}`),
  );
  const groups = new Map<
    string,
    {
      kind: AutonomousSourcingRoleBrainSuggestionKind;
      subjectKey: string;
      decisionIds: string[];
    }
  >();
  for (const disagreement of listAutonomousSourcingRoleBrainDisagreements(
    decisions,
    rule,
    suggestions,
  )) {
    const key = `${disagreement.kind}\u0000${disagreement.subjectKey}`;
    const group = groups.get(key) ?? {
      decisionIds: [],
      kind: disagreement.kind,
      subjectKey: disagreement.subjectKey,
    };
    group.decisionIds.push(disagreement.decisionId);
    groups.set(key, group);
  }

  const plans: AutonomousSourcingRoleBrainSuggestionPlan[] = [];
  for (const [key, group] of groups) {
    const hasOpen = open.has(key);
    if (hasOpen || group.decisionIds.length >= rule.minDisagreements) {
      plans.push({ ...group, action: hasOpen ? "add" : "raise" });
    }
  }
  return plans;
}
