import { autonomousSourcingRejectReasonCodes } from "./review-reason.ts";

type AutonomousSourcingRejectReasonCode =
  (typeof autonomousSourcingRejectReasonCodes)[number];

/**
 * When the rejections of one persona's results agree, the persona is wrong in a
 * way a rewrite can fix. A rejection says why with quick picks; the picks a
 * persona can act on are the clusterable codes, and the rewrite is told which
 * ones repeat, never the Member's note. Notes can name people, so only codes and
 * counts reach an agent.
 *
 * `private.autonomous_sourcing_persona_reject_clusters` runs the same rule in
 * SQL, and `reason-clusters.vectors.json` is executed by both.
 * `scripts/database/autonomous-sourcing-company-approval-catalogue.test.ts`
 * fails when a literal differs from the values here.
 */

/**
 * The quick picks that can start a rewrite, in the order a tie is broken.
 * `wrong_company_type` and `company_too_strong` are about the company, which the
 * approval rate and the company cluster answer, and `other` means nothing without
 * its note.
 */
export const autonomousSourcingPersonaRewriteReasonCodes = Object.freeze([
  "wrong_level",
  "wrong_background",
  "job_hopper",
  "location",
] as const satisfies readonly AutonomousSourcingRejectReasonCode[]);
export type AutonomousSourcingPersonaRewriteReasonCode =
  (typeof autonomousSourcingPersonaRewriteReasonCodes)[number];

/** The parts of a stored persona a rejection can point at. */
export type AutonomousSourcingPersonaField =
  | "titles"
  | "locations"
  | "experienceYears"
  | "minTenureMonths"
  | "employment"
  | "education";

export type AutonomousSourcingRejectReasonPersonaHint = Readonly<{
  /** The way the fields should move when the reason repeats, if it has one. */
  direction: "higher" | "lower" | null;
  fields: readonly AutonomousSourcingPersonaField[];
}>;

/**
 * Where each reason points in the persona. The code only names the fields and
 * the way a value leans; the agent decides how far to move it. No reason says
 * whether a person was too senior or too junior, so `wrong_level` has no
 * direction and the agent reads it from the previous persona and the learnings.
 */
export const autonomousSourcingRejectReasonPersonaHints: Readonly<
  Record<
    AutonomousSourcingRejectReasonCode,
    AutonomousSourcingRejectReasonPersonaHint | null
  >
> = Object.freeze({
  job_hopper: Object.freeze({
    direction: "higher",
    fields: Object.freeze(["minTenureMonths"] as const),
  }),
  location: Object.freeze({
    direction: null,
    fields: Object.freeze(["locations"] as const),
  }),
  other: null,
  wrong_background: Object.freeze({
    direction: null,
    fields: Object.freeze(["titles", "education"] as const),
  }),
  wrong_company_type: null,
  company_too_strong: null,
  wrong_level: Object.freeze({
    direction: null,
    fields: Object.freeze(["experienceYears", "titles"] as const),
  }),
});

export type AutonomousSourcingRejectClusterRule = Readonly<{
  /** The fewest current rejects before any pick can make a cluster. */
  minRejects: number;
  /** A pick makes a cluster when this share of all the rejects carry it. */
  sharePercent: number;
}>;

/** What the policy says when no later version changed it. */
export const autonomousSourcingRejectClusterDefaults = {
  minRejects: 3,
  sharePercent: 50,
} as const satisfies AutonomousSourcingRejectClusterRule;

/** The range each policy column's CHECK allows, both ends included. */
export const autonomousSourcingRejectClusterRanges = {
  minRejects: [1, 1000],
  sharePercent: [1, 100],
} as const;

export type AutonomousSourcingRejectCluster = Readonly<{
  code: AutonomousSourcingPersonaRewriteReasonCode;
  /** Rejects that carry the code. */
  rejects: number;
  /** All the rejects considered, with or without a pick. */
  ofRejects: number;
}>;

/**
 * The rewrite codes that repeat. Each element is the quick picks of one current
 * reject, and a reject with no pick or only unclusterable picks still counts in
 * the total, so a persona whose rejections say nothing in common is never
 * rewritten. A reject that carries a code twice counts once. Clusters come most
 * frequent first, ties in the order of the rewrite codes.
 */
export function findAutonomousSourcingRejectClusters(
  rejectPicks: readonly (readonly string[])[],
  rule: AutonomousSourcingRejectClusterRule,
): readonly AutonomousSourcingRejectCluster[] {
  const total = rejectPicks.length;
  if (total < rule.minRejects) return Object.freeze([]);
  const clusters: AutonomousSourcingRejectCluster[] = [];
  for (const code of autonomousSourcingPersonaRewriteReasonCodes) {
    const rejects = rejectPicks.filter((picks) => picks.includes(code)).length;
    if (rejects > 0 && rejects * 100 >= rule.sharePercent * total) {
      clusters.push(Object.freeze({ code, ofRejects: total, rejects }));
    }
  }
  return Object.freeze(
    clusters.sort((left, right) => right.rejects - left.rejects),
  );
}

/** The quick pick that says a person's company is stronger than the client. */
export const autonomousSourcingCompanyTooStrongReasonCode =
  "company_too_strong" as const satisfies AutonomousSourcingRejectReasonCode;

/**
 * Whether the Members' rejections of one target company's results agree that the
 * company is too strong for the Role. Each element is the quick picks of one
 * current reject of the company, and the caller has already removed the pick from
 * a reject whose person no longer works at the searched company, because that
 * person said nothing about it. The rule is the cluster rule of a persona, with the
 * same minimum and share from the same policy columns: at least `minRejects`
 * rejects, and `company_too_strong` on at least `sharePercent` percent of them. A
 * pinned company never is: a Member who pinned it asked for it to be searched.
 *
 * `private.autonomous_sourcing_company_too_strong_clusters` runs the same rule in
 * SQL, and `reason-clusters.vectors.json` is executed by both.
 */
export function isAutonomousSourcingCompanyTooStrong(
  rejectPicks: readonly (readonly string[])[],
  rule: AutonomousSourcingRejectClusterRule,
  pinned: boolean,
): boolean {
  const total = rejectPicks.length;
  if (pinned || total < rule.minRejects) return false;
  const rejects = rejectPicks.filter((picks) =>
    picks.includes(autonomousSourcingCompanyTooStrongReasonCode),
  ).length;
  return rejects > 0 && rejects * 100 >= rule.sharePercent * total;
}
