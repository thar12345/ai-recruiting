/**
 * PRO-585. The search brief of a Role in an agent chat: the answers a search
 * can use before the agent proposes one. PRO-604: no item is required. Code,
 * never the model, decides whether the brief is ready, which items are still
 * open, how many questions are left and how far along the questions are. This
 * module holds only those pure rules; the stored shape and its limits live in
 * `@provena/contracts`.
 */

import {
  projectSourcingUnlock,
  sourcingLockReasons,
  type RoleBrainApprovalState,
} from "./role-readiness.ts";
import type { RoleBrainSection } from "./role-brain-generation.ts";

/** Every item of the brief, in the order the questions are asked. */
export const sourcingBriefItemKeys = Object.freeze([
  "target_companies",
  "company_type",
  "excluded_companies",
  "location",
  "seniority",
  "education",
  "compensation",
  "must_haves",
] as const);
export type SourcingBriefItemKey = (typeof sourcingBriefItemKeys)[number];

/**
 * The items of a schemaVersion 1 brief. The rules, the tools and the card still
 * ask about these only: `company_type` is stored but never asked, counted or
 * required until the brief rules adopt it.
 */
export const sourcingBriefV1ItemKeys = Object.freeze([
  "target_companies",
  "excluded_companies",
  "location",
  "seniority",
  "education",
  "compensation",
  "must_haves",
] as const);
export type SourcingBriefV1ItemKey = (typeof sourcingBriefV1ItemKeys)[number];

export const sourcingBriefItemStatuses = Object.freeze([
  "open",
  "answered",
  "skipped",
] as const);
export type SourcingBriefItemStatus =
  (typeof sourcingBriefItemStatuses)[number];

/** Why an item was skipped: the Member has no preference, or does not know. */
export const sourcingBriefSkipReasons = Object.freeze([
  "no_preference",
  "unknown",
] as const);
export type SourcingBriefSkipReason = (typeof sourcingBriefSkipReasons)[number];

/** Where a recommended answer came from. */
export const sourcingBriefRecommendationSources = Object.freeze([
  "role_brain",
  "company_brain",
  "job_description",
  "agent",
] as const);
export type SourcingBriefRecommendationSource =
  (typeof sourcingBriefRecommendationSources)[number];

/** How a Member answers one question of a question card. */
export const sourcingBriefAnswerModes = Object.freeze([
  "any",
  "skip",
  "unknown",
  "companies",
  "recommended",
  "option",
] as const);
export type SourcingBriefAnswerMode = (typeof sourcingBriefAnswerModes)[number];

/** Who an answer came from: the Member, the agent on their say-so, or a Brain. */
export const sourcingBriefSources = Object.freeze([
  "member",
  "agent",
  "role_brain",
  "company_brain",
] as const);
export type SourcingBriefSource = (typeof sourcingBriefSources)[number];

/** The most question cards the agent asks for one brief. */
export const sourcingBriefMaximumAskedQuestions = 6;

/** What stops a brief from being searched: the Role Brain gate, or a card the Member has not answered. */
export const sourcingBriefReadinessBlockers = Object.freeze([
  ...sourcingLockReasons,
  "question_waiting",
] as const);
export type SourcingBriefReadinessBlocker =
  (typeof sourcingBriefReadinessBlockers)[number];

/** The shape the rules read: each item's status, and why education is required. */
export type SourcingBriefRuleInput = Readonly<{
  askedQuestionCount: number;
  items: Readonly<
    Record<
      Exclude<SourcingBriefItemKey, "education">,
      Readonly<{
        status: SourcingBriefItemStatus;
        source: SourcingBriefSource | null;
      }>
    > & {
      education: Readonly<{
        /**
         * Null while education is a preference; set when a Role Brain item or
         * the Member makes it a requirement. It never blocks readiness or a skip.
         */
        requiredBecause: unknown;
        source: SourcingBriefSource | null;
        status: SourcingBriefItemStatus;
      }>;
    }
  >;
  /**
   * Null when no question waits. Otherwise the stored `item` form or `card`
   * form; the rules read only the items it asks about.
   */
  pendingQuestion: unknown;
}>;

/**
 * The items the brief asks about, in the order they are asked. Education is
 * asked only when something makes it matter: a requirement for it, or an
 * answer already given.
 */
export function sourcingBriefInPlayItems(
  brief: SourcingBriefRuleInput,
): readonly SourcingBriefItemKey[] {
  const { education } = brief.items;
  return sourcingBriefItemKeys.filter(
    (key) =>
      key !== "education" ||
      education.requiredBecause !== null ||
      education.status !== "open",
  );
}

/** Every in-play item still unresolved, in the order asked. */
export function sourcingBriefOpenItems(
  brief: SourcingBriefRuleInput,
): readonly SourcingBriefItemKey[] {
  return Object.freeze(
    sourcingBriefInPlayItems(brief).filter(
      (key) => brief.items[key].status === "open",
    ),
  );
}

function pendingQuestionItems(pending: unknown): readonly string[] {
  if (typeof pending !== "object" || pending === null) return [];
  if ("itemKey" in pending && typeof pending.itemKey === "string") {
    return [pending.itemKey];
  }
  if ("questions" in pending && Array.isArray(pending.questions)) {
    return pending.questions.flatMap((question: unknown) =>
      typeof question === "object" &&
      question !== null &&
      "itemKey" in question &&
      typeof question.itemKey === "string"
        ? [question.itemKey]
        : [],
    );
  }
  return [];
}

/**
 * True while a question the brief asked still has an open item to answer: the
 * Member can still answer it, so a search waits. A question whose items are all
 * answered or skipped waits for nothing, which is when it is cleared.
 */
export function sourcingBriefQuestionWaiting(
  brief: Pick<SourcingBriefRuleInput, "items" | "pendingQuestion">,
): boolean {
  return pendingQuestionItems(brief.pendingQuestion).some(
    (key) =>
      (sourcingBriefItemKeys as readonly string[]).includes(key) &&
      brief.items[key as SourcingBriefItemKey].status === "open",
  );
}

export type SourcingBriefReadiness = Readonly<{
  blockers: readonly SourcingBriefReadinessBlocker[];
  openItems: readonly SourcingBriefItemKey[];
  ready: boolean;
}>;

/**
 * No item is required. A brief is ready when the Role Brain is approved and no
 * question card waits for the Member (one with an open item left to answer); items still open or skipped are left to
 * the Role Brain and to the Member's check of the search prompt.
 */
export function sourcingBriefReadiness(
  brief: SourcingBriefRuleInput,
  roleBrainState: RoleBrainApprovalState,
): SourcingBriefReadiness {
  const unlock = projectSourcingUnlock(roleBrainState);
  const blockers: SourcingBriefReadinessBlocker[] = [
    ...(unlock.state === "locked" ? [unlock.missing] : []),
    ...(sourcingBriefQuestionWaiting(brief)
      ? ["question_waiting" as const]
      : []),
  ];
  return Object.freeze({
    blockers: Object.freeze(blockers),
    openItems: sourcingBriefOpenItems(brief),
    ready: blockers.length === 0,
  });
}

/** How many more question cards the agent may ask for this brief. */
export function sourcingBriefQuestionsLeft(
  brief: Pick<SourcingBriefRuleInput, "askedQuestionCount">,
): number {
  return Math.max(
    0,
    sourcingBriefMaximumAskedQuestions - brief.askedQuestionCount,
  );
}

/**
 * The Role Brain sections an answer to each item may be read from. A citation
 * outside them does not support the answer.
 */
export const sourcingBriefRoleBrainSectionsByItem = Object.freeze({
  compensation: ["salary_band"],
  company_type: ["target_company", "target_background"],
  education: ["must_have", "nice_to_have", "target_background"],
  excluded_companies: ["anti_pattern"],
  location: ["location_rule"],
  must_haves: ["must_have", "anti_pattern"],
  seniority: ["seniority", "must_have", "target_background"],
  target_companies: ["target_company", "target_background"],
} as const satisfies Record<SourcingBriefItemKey, readonly RoleBrainSection[]>);

export type SourcingBriefProgress = Readonly<{
  /** "about" because an answer can bring education into play and add a question. */
  aboutTotal: number;
  /** One-based; never above `aboutTotal`, and 0 only when there is nothing to ask. */
  questionNumber: number;
}>;

/**
 * Where the Member is in the questions. An item a Brain already answered was
 * never a question, so it counts toward neither number, and the total never
 * passes the cap on asked questions.
 */
export function sourcingBriefProgress(
  brief: SourcingBriefRuleInput,
): SourcingBriefProgress {
  const asked = sourcingBriefInPlayItems(brief).filter((key) => {
    const { source, status } = brief.items[key];
    return !(
      status === "answered" &&
      (source === "role_brain" || source === "company_brain")
    );
  });
  const resolved = asked.filter(
    (key) => brief.items[key].status !== "open",
  ).length;
  const aboutTotal = Math.min(asked.length, sourcingBriefMaximumAskedQuestions);
  return Object.freeze({
    aboutTotal,
    questionNumber: Math.min(resolved + 1, aboutTotal),
  });
}
