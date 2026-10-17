import type { CandidateReviewPosition } from "@provena/application";
import {
  partialDateDayBounds,
  type PartialCalendarDate,
} from "@provena/domain";

import { companyLogoUrl } from "@/features/companies/components/company-avatar";

import { orderCandidateReviewHistory } from "./candidate-profile-view-model";

/** PRO-331 (P-2). A stint's length in whole years and remaining months. */
export type CandidateCardDuration = Readonly<{
  years: number;
  months: number;
  totalMonths: number;
}>;

export type CandidateCardRole = Readonly<{
  title: string | null;
  startDate: PartialCalendarDate | null;
  endDate: PartialCalendarDate | null;
  /** True for an entry from `currentEmployment`: an open end reads "Now". */
  current: boolean;
  duration: CandidateCardDuration | null;
}>;

export type CandidateCardEmployerGroup = Readonly<{
  employerName: string | null;
  /** Initials for the neutral square that stands in for a logo; null when the
   * employer is not recorded. */
  initials: string | null;
  /** The employer's favicon, drawn by the browser from its domain and never
   * stored; null when no stint in the group carries a domain. */
  logoUrl: string | null;
  roles: readonly CandidateCardRole[];
}>;

/** The first character of the first two whitespace-separated parts. */
export function personInitials(fullName: string): string {
  return fullName
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

/**
 * Calendar months counted inclusively, from the start's earliest month to the
 * end's latest month (or `asOfUtc`'s month for an open current stint). July
 * through October is four months, which is how the reference card reads.
 * `null` where a date is unknown, malformed or out of order.
 */
export function stintDuration(
  start: PartialCalendarDate | null,
  end: PartialCalendarDate | null,
  current: boolean,
  asOfUtc: string,
): CandidateCardDuration | null {
  const startBounds = start === null ? null : partialDateDayBounds(start);
  if (startBounds === null) return null;
  let endLatest;
  if (end !== null) {
    endLatest = partialDateDayBounds(end)?.latest;
  } else if (current) {
    endLatest = partialDateDayBounds({
      precision: "day",
      value: asOfUtc,
    })?.latest;
  } else {
    return null;
  }
  if (endLatest === undefined) return null;
  const totalMonths =
    (endLatest.year - startBounds.earliest.year) * 12 +
    (endLatest.month - startBounds.earliest.month) +
    1;
  if (totalMonths < 1) return null;
  return Object.freeze({
    months: totalMonths % 12,
    totalMonths,
    years: Math.floor(totalMonths / 12),
  });
}

type KeyedRole = Readonly<{
  employerDomain: string | null;
  employerName: string | null;
  role: CandidateCardRole;
}>;

function toKeyedRoles(
  positions: readonly CandidateReviewPosition[],
  current: boolean,
  asOfUtc: string,
): readonly KeyedRole[] {
  return orderCandidateReviewHistory(positions).map((position) => ({
    employerDomain: position.employerDomain,
    employerName: position.employerName,
    role: Object.freeze({
      current,
      duration: stintDuration(
        position.startDate,
        position.endDate,
        current,
        asOfUtc,
      ),
      endDate: position.endDate,
      startDate: position.startDate,
      title: position.title,
    }),
  }));
}

function employerKey(employerName: string | null): string | null {
  return employerName === null ? null : employerName.trim().toLowerCase();
}

/**
 * Current roles first, then past, each newest first. Consecutive entries at
 * one employer nest under one heading; an entry with no employer name is its
 * own group, and a return to an earlier employer is a new group.
 */
export function groupEmployerStints(
  current: readonly CandidateReviewPosition[],
  past: readonly CandidateReviewPosition[],
  asOfUtc: string,
): readonly CandidateCardEmployerGroup[] {
  const ordered = [
    ...toKeyedRoles(current, true, asOfUtc),
    ...toKeyedRoles(past, false, asOfUtc),
  ];
  const groups: {
    employerDomain: string | null;
    employerName: string | null;
    key: string | null;
    roles: CandidateCardRole[];
  }[] = [];
  for (const { employerDomain, employerName, role } of ordered) {
    const key = employerKey(employerName);
    const previous = groups.at(-1);
    if (previous === undefined || key === null || previous.key !== key) {
      groups.push({ employerDomain, employerName, key, roles: [role] });
    } else {
      previous.employerDomain ??= employerDomain;
      previous.roles.push(role);
    }
  }
  return Object.freeze(
    groups.map((group) =>
      Object.freeze({
        employerName: group.employerName,
        initials:
          group.employerName === null
            ? null
            : personInitials(group.employerName),
        logoUrl: companyLogoUrl(group.employerDomain),
        roles: Object.freeze(group.roles),
      }),
    ),
  );
}
