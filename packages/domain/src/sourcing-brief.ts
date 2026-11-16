/**
 * PRO-585. The search brief of a Role in an agent chat: the handful of answers a
 * search needs before the agent may propose one. Code, never the model, decides
 * which items are required, whether an item may be skipped, whether the brief is
 * ready and how far along the questions are. This module holds only those pure
 * rules; the stored shape and its limits live in `@provena/contracts`.
 */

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

/** Items every search needs an answer to, "any" included, in the order asked. */
export const sourcingBriefAlwaysRequiredItemKeys = Object.freeze([
  "target_companies",
  "excluded_companies",
  "location",
  "seniority",
] as const satisfies readonly SourcingBriefItemKey[]);

/** The shape the rules read: each item's status, and why education is required. */
export type SourcingBriefRuleInput = Readonly<{
  items: Readonly<
    Record<
      Exclude<SourcingBriefItemKey, "education">,
      Readonly<{
        status: SourcingBriefItemStatus;
        source: SourcingBriefSource | null;
      }>
    > & {
      education: Readonly<{
        /** Null while education is optional; set when a Role Brain item or the Member requires it. */
        requiredBecause: unknown;
        source: SourcingBriefSource | null;
        status: SourcingBriefItemStatus;
      }>;
    }
  >;
}>;

/** True when the brief cannot be ready while `key` is open. */
export function sourcingBriefItemRequired(
  brief: SourcingBriefRuleInput,
  key: SourcingBriefItemKey,
): boolean {
  if (key === "education")
    return brief.items.education.requiredBecause !== null;
  return (sourcingBriefAlwaysRequiredItemKeys as readonly string[]).includes(
    key,
  );
}

/** The items the brief asks about, in the order they are asked. */
function inPlayItemKeys(
  brief: SourcingBriefRuleInput,
): readonly SourcingBriefV1ItemKey[] {
  return sourcingBriefV1ItemKeys.filter(
    (key) => key !== "education" || sourcingBriefItemRequired(brief, key),
  );
}

export type SourcingBriefReadiness = Readonly<{
  openRequiredItems: readonly SourcingBriefV1ItemKey[];
  ready: boolean;
}>;

/**
 * Ready only when every required item is answered. "Any" is an answer. A
 * required item that somehow holds `skipped` is still open: a skip never
 * satisfies it.
 */
export function sourcingBriefReadiness(
  brief: SourcingBriefRuleInput,
): SourcingBriefReadiness {
  const openRequiredItems = sourcingBriefV1ItemKeys.filter(
    (key) =>
      sourcingBriefItemRequired(brief, key) &&
      brief.items[key].status !== "answered",
  );
  return Object.freeze({
    openRequiredItems: Object.freeze(openRequiredItems),
    ready: openRequiredItems.length === 0,
  });
}

/** Every item still unresolved, required ones first, in the order asked. */
export function sourcingBriefOpenItems(
  brief: SourcingBriefRuleInput,
): readonly SourcingBriefV1ItemKey[] {
  const open = inPlayItemKeys(brief).filter(
    (key) => brief.items[key].status === "open",
  );
  return Object.freeze([
    ...open.filter((key) => sourcingBriefItemRequired(brief, key)),
    ...open.filter((key) => !sourcingBriefItemRequired(brief, key)),
  ]);
}

export type SourcingBriefSkipRefusal = "required_item_cannot_be_skipped";

/** Why `key` may not be skipped, or null when it may. */
export function sourcingBriefSkipRefusal(
  brief: SourcingBriefRuleInput,
  key: SourcingBriefItemKey,
): SourcingBriefSkipRefusal | null {
  return sourcingBriefItemRequired(brief, key)
    ? "required_item_cannot_be_skipped"
    : null;
}

export type SourcingBriefProgress = Readonly<{
  /** "about" because an answer can make education required and add a question. */
  aboutTotal: number;
  /** One-based; never above `aboutTotal`, and 0 only when there is nothing to ask. */
  questionNumber: number;
}>;

/**
 * Where the Member is in the questions. An item a Brain already answered was
 * never a question, so it counts toward neither number.
 */
export function sourcingBriefProgress(
  brief: SourcingBriefRuleInput,
): SourcingBriefProgress {
  const asked = inPlayItemKeys(brief).filter((key) => {
    const { source, status } = brief.items[key];
    return !(
      status === "answered" &&
      (source === "role_brain" || source === "company_brain")
    );
  });
  const resolved = asked.filter(
    (key) => brief.items[key].status !== "open",
  ).length;
  return Object.freeze({
    aboutTotal: asked.length,
    questionNumber: Math.min(resolved + 1, asked.length),
  });
}
