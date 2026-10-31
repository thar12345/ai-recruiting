import { partialDateDayBounds } from "@provena/domain";
import type { PartialCalendarDate } from "@provena/domain";

/** The identity-stripped profile shape shared by `preview_people` and the
 * profile judge. Every nested object is reconstructed so future snapshot
 * display fields cannot silently become model input.
 *
 * A v5 (Exa) snapshot projects to the same bytes as a v4 one with the same
 * fields: it has no numeric company ids (`companyId` is null, as for a v4
 * entry without one), no headline, and school years read as year dates, so the
 * projection version stays 1.
 *
 * Any change to this output must bump `sourcingJudgeProfileProjectionVersion`
 * (`@provena/contracts`), which the judgement settle door stores with each
 * batch; `sourcing-profile-projection.test.ts` pins the bytes. */
export function toModelPreviewSample(
  profileJson: Record<string, unknown>,
): unknown {
  return {
    currentCompanyName: text(profileJson.currentCompanyName, 300),
    currentEmployment: employment(profileJson.currentEmployment),
    currentTitle: text(profileJson.currentTitle, 300),
    headline: text(profileJson.headline, 500),
    location: text(profileJson.location, 300),
    pastEmployment: employment(profileJson.pastEmployment),
    schools: education(profileJson.schools),
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, maximum: number): string | null {
  return typeof value === "string" && value.length <= maximum ? value : null;
}

function companyId(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

function date(value: unknown): PartialCalendarDate | null {
  if (!record(value)) return null;
  if (
    value.precision !== "day" &&
    value.precision !== "month" &&
    value.precision !== "year"
  ) {
    return null;
  }
  if (typeof value.value !== "string") return null;
  const candidate: PartialCalendarDate = {
    precision: value.precision,
    value: value.value,
  };
  return partialDateDayBounds(candidate) === null ? null : candidate;
}

/** A v5 (Exa) school carries bare years where v3 and v4 carry year-precision
 * dates; both project to the same date. */
function schoolDate(dated: unknown, year: unknown): PartialCalendarDate | null {
  return (
    date(dated) ??
    (typeof year === "number" && Number.isSafeInteger(year)
      ? date({ precision: "year", value: String(year) })
      : null)
  );
}

function employment(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 10)
    .filter(record)
    .map((entry) => ({
      companyId: companyId(entry.companyId),
      employerName: text(entry.employerName, 300),
      endDate: date(entry.endDate),
      startDate: date(entry.startDate),
      title: text(entry.title, 300),
    }));
}

function education(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 10)
    .filter(record)
    .flatMap((entry) => {
      const name = text(entry.name ?? entry.school, 300);
      return name === null
        ? []
        : [
            {
              endDate: schoolDate(entry.endDate, entry.endYear),
              name,
              startDate: schoolDate(entry.startDate, entry.startYear),
            },
          ];
    });
}
