import {
  decodeCandidateReviewProfile,
  sourcingCardProfilesMaximumResultIds,
} from "@provena/application";
import type {
  SourcingCardProfilesCommand,
  SourcingCardProfilesOutcome,
  SourcingCardProfilesPort,
  SourcingCardProfilesRow,
  SourcingReviewFacetsProfile,
} from "@provena/application";

/**
 * Adapts `private.load_sourcing_card_profiles` to the application port. Every
 * key is checked exactly, so a database revision this adapter was not written
 * for is refused rather than half-read.
 */
export type SourcingCardProfilesQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const refusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "role_not_found",
  "run_not_found",
  "invalid_request",
]);

const queryKeys = ["outcome", "rowJson"] as const;
const faceKeys = ["location", "photoUrl", "resultId"] as const;
const profileKeys = ["profile", "profileSchemaVersion"] as const;
const maximumPhotoUrlLength = 2048;
const maximumLocationLength = 300;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value)) {
    throw new Error("Invalid card profiles identifier.");
  }
  return value;
}

function readNullableText(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new Error("Invalid card profiles text.");
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** The decoder reads a photo that is not an https URL as unknown, so the face
 * does too: the browser never requests an image from an unchecked scheme. */
function readPhotoUrl(value: unknown): string | null {
  const text = readNullableText(value);
  if (text === null || text.length > maximumPhotoUrlLength) return null;
  return URL.canParse(text) && new URL(text).protocol === "https:"
    ? text
    : null;
}

function readLocation(value: unknown): string | null {
  return readNullableText(value)?.slice(0, maximumLocationLength) ?? null;
}

function readProfile(
  value: Record<string, unknown>,
): SourcingReviewFacetsProfile {
  const schemaVersion = value.profileSchemaVersion;
  if (
    typeof schemaVersion !== "number" ||
    !Number.isSafeInteger(schemaVersion)
  ) {
    throw new Error("Invalid card profiles schema version.");
  }
  const profile = decodeCandidateReviewProfile(schemaVersion, value.profile);
  return profile === null
    ? Object.freeze({ status: "unsupported_profile" as const })
    : Object.freeze({
        profile,
        schemaVersion,
        status: "loaded" as const,
      });
}

function readRow(
  value: unknown,
  includeProfile: boolean,
): SourcingCardProfilesRow {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [...faceKeys, ...(includeProfile ? profileKeys : [])])
  ) {
    throw new Error("Invalid card profiles row.");
  }
  return Object.freeze({
    location: readLocation(value.location),
    photoUrl: readPhotoUrl(value.photoUrl),
    profile: includeProfile ? readProfile(value) : null,
    resultId: readUuid(value.resultId),
  });
}

function isWellFormed(command: SourcingCardProfilesCommand): boolean {
  return (
    typeof command.includeProfile === "boolean" &&
    canonicalUuidPattern.test(command.actorMemberId) &&
    canonicalUuidPattern.test(command.actorAuthUserId) &&
    canonicalUuidPattern.test(command.roleId) &&
    canonicalUuidPattern.test(command.runId) &&
    Array.isArray(command.resultIds) &&
    command.resultIds.length <= sourcingCardProfilesMaximumResultIds &&
    command.resultIds.every(
      (resultId) =>
        typeof resultId === "string" && canonicalUuidPattern.test(resultId),
    )
  );
}

export function createSourcingCardProfilesRepository(
  execute: SourcingCardProfilesQueryExecutor,
  createError: () => Error = () =>
    new Error("Sourcing card profiles database unavailable."),
): SourcingCardProfilesPort {
  return Object.freeze({
    async loadSourcingCardProfiles(
      command: SourcingCardProfilesCommand,
    ): Promise<SourcingCardProfilesOutcome> {
      try {
        if (!isWellFormed(command)) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows = await execute`select outcome, row_json as "rowJson"
          from private.load_sourcing_card_profiles(${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.runId}::uuid, ${command.resultIds}::uuid[], ${command.includeProfile}::boolean)`;
        if (!Array.isArray(rows) || rows.length === 0) {
          throw new Error("Empty card profiles result.");
        }
        for (const row of rows) {
          if (!isRecord(row) || !hasExactKeys(row, queryKeys)) {
            throw new Error("Invalid card profiles result shape.");
          }
        }
        const first = rows[0] as Record<string, unknown>;
        if (typeof first.outcome !== "string") {
          throw new Error("Invalid card profiles outcome.");
        }
        if (first.outcome !== "loaded") {
          if (
            rows.length !== 1 ||
            !refusals.has(first.outcome) ||
            first.rowJson !== null
          ) {
            throw new Error("Invalid card profiles refusal.");
          }
          return Object.freeze({
            outcome: first.outcome as Exclude<
              SourcingCardProfilesOutcome["outcome"],
              "loaded"
            >,
          });
        }
        if (first.rowJson !== null) {
          throw new Error("Card profiles marker row carries a result.");
        }
        const faces = rows.slice(1).map((row) => {
          const record = row as Record<string, unknown>;
          if (record.outcome !== "loaded") {
            throw new Error("Invalid card profiles row envelope.");
          }
          return readRow(record.rowJson, command.includeProfile);
        });
        if (faces.length > command.resultIds.length) {
          throw new Error("Card profiles returned more rows than asked for.");
        }
        return Object.freeze({
          outcome: "loaded" as const,
          rows: Object.freeze(faces),
        });
      } catch {
        throw createError();
      }
    },
  });
}
