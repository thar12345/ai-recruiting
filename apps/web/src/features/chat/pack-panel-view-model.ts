import {
  packPanelTabs,
  type PackPanelRequirement,
  type PackPanelResponse,
  type PackPanelRow,
  type PackPanelTab,
} from "@/features/chat/pack-panel-contract";

export type PackPanelTabModel = Readonly<{
  count: number;
  tab: PackPanelTab;
}>;

/** The four tabs in their order, each with its count as the number the tab's
 * label reads, so a count is text and not a badge colour. */
export function packPanelTabModels(
  counts: PackPanelResponse["counts"],
): readonly PackPanelTabModel[] {
  const countOf: Readonly<Record<PackPanelTab, number>> = {
    above_budget: counts.aboveBudget ?? 0,
    decided: counts.decided,
    matches: counts.matches,
    near_misses: counts.nearMisses,
    previously_seen: counts.previouslySeen,
  };
  return packPanelTabs.map((tab) => ({ count: countOf[tab], tab }));
}

/** What a row may be decided as, or why it may not: `suppressed` wins, because
 * a suppressed person is never offered a decision, and a decided row shows its
 * decision. */
export type PackPanelRowState =
  "decided" | "reviewable" | "suppressed" | "unavailable";

export function packPanelRowState(
  row: PackPanelRow,
  suppressedResultIds: ReadonlySet<string>,
  decidedHere: ReadonlySet<string>,
): PackPanelRowState {
  if (suppressedResultIds.has(row.resultId)) return "suppressed";
  if (row.review?.decision != null || decidedHere.has(row.resultId))
    return "decided";
  const review = row.review;
  return review !== null &&
    review.reviewable &&
    review.candidacyId !== null &&
    review.candidacyLockVersion !== null &&
    (review.reviewDisposition === "pending" ||
      review.reviewDisposition === "skipped")
    ? "reviewable"
    : "unavailable";
}

/** The place a row is decided from: its 1-based place in the tab's list and how
 * many rows that list shows. A row's own band is the band it was found in; a
 * row with none is a legacy row the panel does not decide. */
export function packPanelPosition(
  rows: readonly PackPanelRow[],
  resultId: string,
): Readonly<{ cardOrdinal: number; cardsShown: number }> | null {
  const index = rows.findIndex((row) => row.resultId === resultId);
  return index === -1
    ? null
    : { cardOrdinal: index + 1, cardsShown: rows.length };
}

export type VerdictSummary = Readonly<{
  met: number;
  notConfirmed: number;
  short: number;
  total: number;
}>;

/** "Meets X of Y, Z not confirmed" from a row's verdicts. */
export function verdictSummary(row: PackPanelRow): VerdictSummary {
  const count = (verdict: PackPanelRow["verdicts"][number]["verdict"]) =>
    row.verdicts.filter((entry) => entry.verdict === verdict).length;
  return {
    met: count("met"),
    notConfirmed: count("not_confirmed"),
    short: count("short"),
    total: row.verdicts.length,
  };
}

/** The labels of the requirements a near miss falls short on, in the pack's
 * order. A label the pack does not name falls back to nothing, never an id. */
export function shortOnLabels(
  row: PackPanelRow,
  requirements: readonly PackPanelRequirement[],
): readonly string[] {
  const labelOf = new Map(
    requirements.map((requirement) => [requirement.id, requirement.label]),
  );
  return row.verdicts.flatMap((entry) => {
    const label = labelOf.get(entry.requirementId);
    return entry.verdict === "short" && label !== undefined ? [label] : [];
  });
}

export type OutreachSuggestion =
  | Readonly<{ kind: "hidden" }>
  | Readonly<{
      /** Approved candidates who are not suppressed. */
      count: number;
      kind: "shown";
      /** Some approved candidate is suppressed and left out of the count. */
      suppressedLeftOut: boolean;
    }>
  | Readonly<{ kind: "blocked" }>;

/**
 * The outreach suggestion after approvals: the approved candidates who are not
 * suppressed. It is hidden when there are none and no suppression explains why,
 * and `blocked` (a note, no link) when every approved candidate is suppressed. A
 * count the read could not make never reaches here: a failed suppression read
 * fails the whole panel read.
 */
export function outreachSuggestion(
  outreach: PackPanelResponse["outreach"],
  approvedHere: number,
): OutreachSuggestion {
  const approved = outreach.approvedCount + approvedHere;
  const count = approved - outreach.approvedSuppressedCount;
  if (count > 0)
    return {
      count,
      kind: "shown",
      suppressedLeftOut: outreach.approvedSuppressedCount > 0,
    };
  return outreach.approvedSuppressedCount > 0
    ? { kind: "blocked" }
    : { kind: "hidden" };
}

/**
 * The row to look at once `current` is decided or skipped: the next reviewable
 * row after it, else the nearest before it, else none. Rows decided here count
 * as decided before the server's list catches up.
 */
export function nextSelection(
  rows: readonly PackPanelRow[],
  current: string | null,
  isReviewable: (row: PackPanelRow) => boolean,
): string | null {
  const start =
    current === null ? -1 : rows.findIndex((row) => row.resultId === current);
  const after = rows.slice(start + 1).find(isReviewable);
  if (after !== undefined) return after.resultId;
  const before = rows.slice(0, Math.max(start, 0)).reverse().find(isReviewable);
  return before?.resultId ?? null;
}

/** J and K: the row `delta` places from `current`, clamped to the list. */
export function movedSelection(
  rows: readonly PackPanelRow[],
  current: string | null,
  delta: -1 | 1,
): string | null {
  if (rows.length === 0) return null;
  const index = rows.findIndex((row) => row.resultId === current);
  if (index === -1)
    return rows[delta === 1 ? 0 : rows.length - 1]?.resultId ?? null;
  return (
    rows[Math.min(rows.length - 1, Math.max(0, index + delta))]?.resultId ??
    null
  );
}

/** The first and last name's letters, the avatar's fallback when a person has no photo or it fails to load. */
export function packRowInitials(name: string): string {
  const letters = name
    .split(/\s+/u)
    .filter((word) => word !== "")
    .map((word) => [...word][0]?.toLocaleUpperCase() ?? "");
  if (letters.length === 0) return "?";
  const last = letters.length > 1 ? (letters.at(-1) ?? "") : "";
  return `${letters[0] ?? ""}${last}`;
}
