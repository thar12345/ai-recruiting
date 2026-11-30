import {
  sourcingProfileSnapshotSchema,
  sourcingProfileV5Schema,
} from "@provena/contracts";

import {
  readProfile,
  type SourcingProfileEmploymentEntry,
} from "./sourcing-profile-facts.ts";
import { scrubSourcingProfileText } from "./sourcing-profile-text.ts";

export const compensationProfileProjectionVersion = 1;

type Employment = Readonly<{
  location: string | null;
  employerName: string | null;
  title: string | null;
  startDate: Readonly<{ precision: string; value: string }> | null;
  endDate: Readonly<{ precision: string; value: string }> | null;
}>;

export type CompensationProfile = Readonly<{
  projectionVersion: 1;
  location: string | null;
  currentEmployment: readonly Employment[];
  observedAt: string | null;
  pastEmployment: readonly Employment[];
  workNarrative: string | null;
  historyTruncated: boolean | null;
}>;

function boundedText(value: string | null): string | null {
  const text = value?.trim();
  return text === undefined || text === "" ? null : text.slice(0, 300);
}

function employment(
  entry: SourcingProfileEmploymentEntry,
  location: string | null,
): Employment {
  return {
    location: boundedText(location),
    employerName: boundedText(entry.employerName),
    title: boundedText(entry.title),
    startDate: entry.startDate,
    endDate: entry.endDate,
  };
}

/** A current position needs its own evidence; a former employer in a headline is insufficient. */
export function buildCompensationProfile(
  snapshot: unknown,
): CompensationProfile | null {
  const parsed = sourcingProfileSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) return null;
  const profile = readProfile(parsed.data);
  const exa = sourcingProfileV5Schema.safeParse(parsed.data);
  const currentEmployment = profile.currentEmployment
    .slice(0, 20)
    .map((entry, index) =>
      employment(
        entry,
        exa.success
          ? (exa.data.currentEmployment[index]?.location ?? null)
          : null,
      ),
    )
    .filter(
      (entry) =>
        entry.endDate === null &&
        entry.employerName !== null &&
        entry.title !== null,
    );
  if (currentEmployment.length === 0) return null;
  const narrative =
    "profileText" in parsed.data && typeof parsed.data.profileText === "string"
      ? parsed.data.profileText.slice(0, 4_000)
      : null;
  const workNarrative =
    narrative === null
      ? null
      : scrubSourcingProfileText(narrative, {
          firstName: profile.firstName,
          fullName: profile.fullName,
          lastName: null,
        });
  return {
    projectionVersion: compensationProfileProjectionVersion,
    location: profile.location,
    observedAt: exa.success ? exa.data.observedAt : null,
    currentEmployment,
    pastEmployment: profile.pastEmployment
      .slice(0, 20)
      .map((entry, index) =>
        employment(
          entry,
          exa.success
            ? (exa.data.pastEmployment[index]?.location ?? null)
            : null,
        ),
      ),
    workNarrative: workNarrative === "" ? null : workNarrative,
    historyTruncated:
      profile.currentEmployment.length > 20 ||
      profile.pastEmployment.length > 20
        ? true
        : profile.employmentTruncated,
  };
}
