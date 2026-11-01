import { sourcingVersionRequirementLabelsMaximumVersionIds } from "@provena/application";
import type {
  SourcingVersionRequirementLabels,
  SourcingVersionRequirementLabelsCommand,
  SourcingVersionRequirementLabelsOutcome,
  SourcingVersionRequirementLabelsPort,
} from "@provena/application";

/**
 * Adapts `private.load_sourcing_version_requirement_labels` to the application
 * port. Every key is checked exactly and every returned version must be one that
 * was asked for, so a database this adapter was not written for is refused
 * rather than half-read.
 */
export type SourcingVersionRequirementLabelsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const refusals: ReadonlySet<string> = new Set([
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
]);
const queryKeys = ["outcome", "versionsJson"] as const;
const versionKeys = ["requirements", "versionId"] as const;
const requirementKeys = ["id", "label"] as const;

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

function readVersions(
  value: unknown,
  requested: ReadonlySet<string>,
): readonly SourcingVersionRequirementLabels[] {
  if (!Array.isArray(value)) {
    throw new Error("Invalid version requirement labels list.");
  }
  const seen = new Set<string>();
  return Object.freeze(
    value.map((item): SourcingVersionRequirementLabels => {
      if (!isRecord(item) || !hasExactKeys(item, versionKeys)) {
        throw new Error("Invalid version requirement labels version.");
      }
      const { requirements, versionId } = item;
      if (
        typeof versionId !== "string" ||
        !canonicalUuidPattern.test(versionId) ||
        !requested.has(versionId.toLowerCase()) ||
        seen.has(versionId) ||
        !Array.isArray(requirements)
      ) {
        throw new Error("Invalid version requirement labels version.");
      }
      seen.add(versionId);
      const ids = new Set<string>();
      return Object.freeze({
        requirements: Object.freeze(
          requirements.map((requirement) => {
            if (
              !isRecord(requirement) ||
              !hasExactKeys(requirement, requirementKeys) ||
              typeof requirement.id !== "string" ||
              requirement.id === "" ||
              typeof requirement.label !== "string" ||
              ids.has(requirement.id)
            ) {
              throw new Error("Invalid version requirement label.");
            }
            ids.add(requirement.id);
            return Object.freeze({
              id: requirement.id,
              label: requirement.label,
            });
          }),
        ),
        versionId,
      });
    }),
  );
}

function isWellFormed(
  command: SourcingVersionRequirementLabelsCommand,
): boolean {
  return (
    canonicalUuidPattern.test(command.actorMemberId) &&
    canonicalUuidPattern.test(command.actorAuthUserId) &&
    canonicalUuidPattern.test(command.roleId) &&
    Array.isArray(command.versionIds) &&
    command.versionIds.length >= 1 &&
    command.versionIds.length <=
      sourcingVersionRequirementLabelsMaximumVersionIds &&
    command.versionIds.every(
      (versionId) =>
        typeof versionId === "string" && canonicalUuidPattern.test(versionId),
    )
  );
}

export function createSourcingVersionRequirementLabelsRepository(
  execute: SourcingVersionRequirementLabelsQueryExecutor,
  createError: () => Error = () =>
    new Error("Version requirement labels database unavailable."),
): SourcingVersionRequirementLabelsPort {
  return Object.freeze({
    async loadSourcingVersionRequirementLabels(
      command: SourcingVersionRequirementLabelsCommand,
    ): Promise<SourcingVersionRequirementLabelsOutcome> {
      try {
        if (!isWellFormed(command)) {
          return Object.freeze({ outcome: "invalid_request" as const });
        }
        const rows =
          await execute`select outcome, versions_json as "versionsJson"
          from private.load_sourcing_version_requirement_labels(
            ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid,
            ${command.roleId}::uuid, ${command.versionIds}::uuid[])`;
        if (!Array.isArray(rows) || rows.length !== 1) {
          throw new Error("Invalid version requirement labels result.");
        }
        const row: unknown = rows[0];
        if (
          !isRecord(row) ||
          !hasExactKeys(row, queryKeys) ||
          typeof row.outcome !== "string"
        ) {
          throw new Error("Invalid version requirement labels result shape.");
        }
        if (row.outcome !== "loaded") {
          if (!refusals.has(row.outcome) || row.versionsJson !== null) {
            throw new Error("Invalid version requirement labels refusal.");
          }
          return Object.freeze({
            outcome: row.outcome as Exclude<
              SourcingVersionRequirementLabelsOutcome["outcome"],
              "loaded"
            >,
          });
        }
        return Object.freeze({
          outcome: "loaded" as const,
          versions: readVersions(
            row.versionsJson,
            new Set(command.versionIds.map((id) => id.toLowerCase())),
          ),
        });
      } catch {
        throw createError();
      }
    },
  });
}
