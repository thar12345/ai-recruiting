import {
  partialDateMonthSpan,
  type PartialCalendarDate,
} from "./partial-date-months.ts";

type EmploymentStart = Readonly<{ startDate: PartialCalendarDate | null }>;

export type CandidateCareerFigures = Readonly<{
  monthsInCurrentRole: number | null;
  yearsOfExperience: number | null;
}>;

/**
 * The longest career, in months, a figure may state: a hundred years. A start
 * date further back than that is a provider's bad date, not a career, and
 * would fail the tool's output schema, so it counts as no date.
 */
const maximumCareerMonths = 1_200;

function monthsSince(
  start: PartialCalendarDate | null,
  now: Date,
): number | null {
  if (start === null) return null;
  const months = partialDateMonthSpan(start, {
    precision: "day",
    value: now.toISOString().slice(0, 10),
  })?.minimumMonths;
  return months === undefined ||
    !Number.isSafeInteger(months) ||
    months < 0 ||
    months > maximumCareerMonths
    ? null
    : months;
}

/**
 * The two figures about a career a reader may be given: how long ago the
 * earliest known job started and how long the current one has run. Both are
 * floors from the dates the profile holds, null when it holds none that is
 * plausible. The agent's candidate tool and the pack panel state the same
 * figures from the same saved profile.
 */
export function candidateCareerFigures(
  employment: Readonly<{
    currentEmployment: readonly EmploymentStart[];
    pastEmployment: readonly EmploymentStart[];
  }>,
  now: Date,
): CandidateCareerFigures {
  const { currentEmployment, pastEmployment } = employment;
  const starts = [...currentEmployment, ...pastEmployment].map((position) =>
    monthsSince(position.startDate, now),
  );
  const known = starts.filter((months): months is number => months !== null);
  const current = currentEmployment
    .map((position) => monthsSince(position.startDate, now))
    .filter((months): months is number => months !== null);
  return Object.freeze({
    monthsInCurrentRole: current.length === 0 ? null : Math.max(...current),
    yearsOfExperience:
      known.length === 0 ? null : Math.floor(Math.max(...known) / 12),
  });
}
