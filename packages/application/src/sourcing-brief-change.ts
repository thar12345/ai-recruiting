import {
  sourcingBriefSeniorityLevels,
  type SourcingBriefChange,
  type SourcingBriefSeniorityAnswer,
  type SourcingBrief,
} from "@provena/contracts";
import type { SourcingBriefItemKey } from "@provena/domain";

/**
 * PRO-588. What a save of the search brief changed in an answer the Member had
 * already given. Pure: it reads the brief as it stood and as it stands now, and
 * says nothing about why. A first answer is not a change, so a brief that is
 * still being answered never draws one.
 */

export type SourcingBriefSeniorityDirection = "higher" | "lower";

type ChangeItem = SourcingBriefChange["items"][number];
type Direction = ChangeItem["direction"];

/** A key-order independent form, so jsonb round trips compare equal. */
export function canonicalSourcingBriefJson(value: unknown): string {
  if (Array.isArray(value))
    return `[${value.map(canonicalSourcingBriefJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .toSorted(([left], [right]) => (left < right ? -1 : 1))
      .map(
        ([key, entry]) =>
          `${JSON.stringify(key)}:${canonicalSourcingBriefJson(entry)}`,
      )
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function levelRank(level: SourcingBriefSeniorityAnswer["levels"][number]) {
  return sourcingBriefSeniorityLevels.indexOf(level);
}

function meanLevelRank(answer: SourcingBriefSeniorityAnswer): number | null {
  if (answer.levels.length === 0) return null;
  return (
    answer.levels.reduce((total, level) => total + levelRank(level), 0) /
    answer.levels.length
  );
}

/**
 * Which way a seniority answer moved: by the order of the levels first (the
 * mean of the levels named), then by the most years and then the fewest.
 * Null when the answer did not move one way, when either side is "any", or when
 * there is nothing to compare.
 */
export function sourcingBriefSeniorityDirection(
  before: SourcingBriefSeniorityAnswer,
  after: SourcingBriefSeniorityAnswer,
): SourcingBriefSeniorityDirection | null {
  if (before.any || after.any) return null;
  const from = meanLevelRank(before);
  const to = meanLevelRank(after);
  if (from !== null && to !== null && from !== to) {
    return to < from ? "lower" : "higher";
  }
  for (const key of ["maxYears", "minYears"] as const) {
    const was = before[key];
    const now = after[key];
    if (was !== null && now !== null && was !== now) {
      return now < was ? "lower" : "higher";
    }
  }
  return null;
}

function moved(
  before: Readonly<{ answer: unknown; status: string }>,
  after: Readonly<{ answer: unknown; status: string }>,
): boolean {
  return (
    before.status === "answered" &&
    (before.status !== after.status ||
      canonicalSourcingBriefJson(before.answer) !==
        canonicalSourcingBriefJson(after.answer))
  );
}

const itemBuilders: Readonly<{
  [Key in SourcingBriefItemKey]: (
    before: SourcingBrief,
    after: SourcingBrief,
  ) => ChangeItem | null;
}> = {
  company_type: (before, after) =>
    moved(before.items.company_type, after.items.company_type)
      ? {
          after: after.items.company_type,
          before: before.items.company_type,
          direction: null,
          item: "company_type",
        }
      : null,
  compensation: (before, after) =>
    moved(before.items.compensation, after.items.compensation)
      ? {
          after: after.items.compensation,
          before: before.items.compensation,
          direction: null,
          item: "compensation",
        }
      : null,
  education: (before, after) =>
    moved(before.items.education, after.items.education)
      ? {
          after: after.items.education,
          before: before.items.education,
          direction: null,
          item: "education",
        }
      : null,
  excluded_companies: (before, after) =>
    moved(before.items.excluded_companies, after.items.excluded_companies)
      ? {
          after: after.items.excluded_companies,
          before: before.items.excluded_companies,
          direction: null,
          item: "excluded_companies",
        }
      : null,
  location: (before, after) =>
    moved(before.items.location, after.items.location)
      ? {
          after: after.items.location,
          before: before.items.location,
          direction: null,
          item: "location",
        }
      : null,
  must_haves: (before, after) =>
    moved(before.items.must_haves, after.items.must_haves)
      ? {
          after: after.items.must_haves,
          before: before.items.must_haves,
          direction: null,
          item: "must_haves",
        }
      : null,
  seniority: (before, after) => {
    if (!moved(before.items.seniority, after.items.seniority)) return null;
    const from = before.items.seniority.answer;
    const to = after.items.seniority.answer;
    const direction: Direction =
      from !== null && to !== null
        ? sourcingBriefSeniorityDirection(from, to)
        : null;
    return {
      after: after.items.seniority,
      before: before.items.seniority,
      direction,
      item: "seniority",
    };
  },
  target_companies: (before, after) =>
    moved(before.items.target_companies, after.items.target_companies)
      ? {
          after: after.items.target_companies,
          before: before.items.target_companies,
          direction: null,
          item: "target_companies",
        }
      : null,
};

/**
 * The answers the Member had given that this save changed, in the order the
 * brief asks its questions, or null when none changed.
 */
export function sourcingBriefChanges(
  before: SourcingBrief,
  after: SourcingBrief,
  versions: Readonly<{ fromVersion: number; toVersion: number }>,
): SourcingBriefChange | null {
  if (versions.fromVersion < 1 || versions.toVersion <= versions.fromVersion) {
    return null;
  }
  const items: ChangeItem[] = [];
  for (const build of [
    itemBuilders.target_companies,
    itemBuilders.company_type,
    itemBuilders.excluded_companies,
    itemBuilders.location,
    itemBuilders.seniority,
    itemBuilders.education,
    itemBuilders.compensation,
    itemBuilders.must_haves,
  ]) {
    const item = build(before, after);
    if (item !== null) items.push(item);
  }
  return items.length === 0
    ? null
    : {
        fromVersion: versions.fromVersion,
        items,
        toVersion: versions.toVersion,
      };
}
