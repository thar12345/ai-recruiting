import type {
  LinkedInSequencePort,
  LinkedInSequenceVersion,
} from "@provena/application";
import { validateLinkedInSequenceCopy } from "@provena/domain";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Invalid LinkedIn sequence result.");
  return value;
}
function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  const row = record(value);
  if (
    Object.keys(row).length !== keys.length ||
    keys.some((key) => !(key in row))
  )
    throw new Error("Invalid LinkedIn sequence result.");
  return row;
}
function id(value: unknown): string {
  if (typeof value !== "string" || !uuid.test(value))
    throw new Error("Invalid LinkedIn sequence ID.");
  return value;
}
function nullableId(value: unknown): string | null {
  return value === null ? null : id(value);
}
function text(value: unknown): string {
  if (typeof value !== "string")
    throw new Error("Invalid LinkedIn sequence text.");
  return value;
}
function lock(value: unknown): bigint {
  if (
    typeof value !== "string" ||
    !/^(0|[1-9]\d*)$/u.test(value) ||
    BigInt(value) > BigInt("9223372036854775807")
  )
    throw new Error("Invalid LinkedIn sequence revision.");
  return BigInt(value);
}
function version(value: unknown): LinkedInSequenceVersion {
  const row = exact(value, [
    "id",
    "versionNumber",
    "connectionNote",
    "recruitingMessage",
    "createdAt",
    "authorName",
    "origin",
    "restoredFromVersionId",
  ]);
  if (
    !Number.isSafeInteger(row.versionNumber) ||
    typeof row.versionNumber !== "number" ||
    row.versionNumber < 1 ||
    (row.origin !== "cpl_edited" && row.origin !== "restored")
  )
    throw new Error("Invalid LinkedIn sequence version.");
  if ((row.origin === "restored") !== (row.restoredFromVersionId !== null)) {
    throw new Error("Invalid LinkedIn sequence origin.");
  }
  const createdAt = new Date(text(row.createdAt));
  const connectionNote = text(row.connectionNote);
  const recruitingMessage = text(row.recruitingMessage);
  if (
    !Number.isFinite(createdAt.getTime()) ||
    validateLinkedInSequenceCopy({ connectionNote, recruitingMessage }).length >
      0
  )
    throw new Error("Invalid LinkedIn sequence copy.");
  return {
    id: id(row.id),
    versionNumber: row.versionNumber,
    connectionNote,
    recruitingMessage,
    createdAt,
    authorName: row.authorName === null ? null : text(row.authorName),
    origin: row.origin,
    restoredFromVersionId: nullableId(row.restoredFromVersionId),
  };
}
function response(value: unknown): Record<string, unknown> {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid LinkedIn sequence response.");
  return record(exact(value[0], ["result"]).result);
}
export function createLinkedInSequenceRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInSequencePort {
  return {
    async loadLinkedInSequence(actor, command) {
      try {
        const r = response(
          await execute`select private.load_linkedin_sequence(${id(actor.actorMemberId)}::uuid,${id(actor.actorAuthUserId)}::uuid,${id(command.roleId)}::uuid) as result`,
        );
        if (r.outcome === "actor_forbidden" || r.outcome === "role_not_found") {
          exact(r, ["outcome"]);
          return { outcome: r.outcome };
        }
        exact(r, ["outcome", "snapshot"]);
        if (r.outcome !== "loaded") throw new Error("Invalid outcome.");
        const s = exact(r.snapshot, [
          "campaignId",
          "currentVersionId",
          "reviewedVersionId",
          "lockVersion",
          "currentVersion",
          "reviewedVersion",
          "versions",
          "hasMore",
          "sender",
        ]);
        if (
          !Array.isArray(s.versions) ||
          s.versions.length > 51 ||
          typeof s.hasMore !== "boolean"
        )
          throw new Error("Invalid history.");
        const sender =
          s.sender === null
            ? null
            : exact(s.sender, ["id", "firstName", "title"]);
        const currentVersion =
          s.currentVersion === null ? null : version(s.currentVersion);
        const reviewedVersion =
          s.reviewedVersion === null ? null : version(s.reviewedVersion);
        if (
          nullableId(s.currentVersionId) !== (currentVersion?.id ?? null) ||
          (s.reviewedVersionId !== null &&
            nullableId(s.reviewedVersionId) !== reviewedVersion?.id) ||
          (s.campaignId === null &&
            (s.currentVersionId !== null ||
              s.lockVersion !== null ||
              s.versions.length !== 0 ||
              sender !== null)) ||
          s.hasMore !== s.versions.length > 50
        ) {
          throw new Error("Inconsistent LinkedIn sequence snapshot.");
        }
        return {
          outcome: "loaded",
          snapshot: {
            campaignId: nullableId(s.campaignId),
            currentVersionId: nullableId(s.currentVersionId),
            reviewedVersionId: nullableId(s.reviewedVersionId),
            lockVersion: s.lockVersion === null ? null : lock(s.lockVersion),
            currentVersion,
            reviewedVersion,
            versions: s.versions.slice(0, 50).map(version),
            hasMore: s.hasMore,
            sender:
              sender === null
                ? null
                : {
                    id: id(sender.id),
                    firstName: text(sender.firstName),
                    title: sender.title === null ? null : text(sender.title),
                  },
          },
        };
      } catch {
        throw createError();
      }
    },
    async saveLinkedInSequence(actor, command) {
      try {
        if (
          command.restoredFromVersionId === null &&
          validateLinkedInSequenceCopy(command).length > 0
        )
          return { outcome: "invalid_request" };
        const r = response(
          await execute`select private.save_linkedin_sequence(${id(actor.actorMemberId)}::uuid,${id(actor.actorAuthUserId)}::uuid,${id(command.roleId)}::uuid,${command.expectedLockVersion}::bigint,${command.expectedCurrentVersionId}::uuid,${command.connectionNote}::text,${command.recruitingMessage}::text,${command.restoredFromVersionId}::uuid,${command.idempotencyKey}::text,${id(command.correlationId)}::uuid) as result`,
        );
        switch (r.outcome) {
          case "saved":
          case "replayed":
          case "unchanged": {
            exact(r, [
              "outcome",
              "campaignId",
              "versionId",
              "versionNumber",
              "lockVersion",
            ]);
            if (
              typeof r.versionNumber !== "number" ||
              !Number.isSafeInteger(r.versionNumber) ||
              r.versionNumber < 1
            )
              throw new Error("Invalid version.");
            return {
              outcome: r.outcome,
              campaignId: id(r.campaignId),
              versionId: id(r.versionId),
              versionNumber: r.versionNumber,
              lockVersion: lock(r.lockVersion),
            };
          }
          case "actor_forbidden":
          case "role_not_found":
          case "conflict":
          case "campaign_locked":
          case "invalid_request":
            exact(r, ["outcome"]);
            return { outcome: r.outcome };
          default:
            throw new Error("Invalid outcome.");
        }
      } catch {
        throw createError();
      }
    },
    async reviewLinkedInSequence(actor, command) {
      try {
        const r = response(
          await execute`select private.review_linkedin_sequence(${id(actor.actorMemberId)}::uuid,${id(actor.actorAuthUserId)}::uuid,${id(command.roleId)}::uuid,${id(command.expectedCurrentVersionId)}::uuid,${command.expectedLockVersion}::bigint,${id(command.expectedSenderContextId)}::uuid) as result`,
        );
        exact(r, ["outcome"]);
        switch (r.outcome) {
          case "reviewed":
          case "sender_unavailable":
          case "actor_forbidden":
          case "role_not_found":
          case "conflict":
            return { outcome: r.outcome };
          default:
            throw new Error("Invalid outcome.");
        }
      } catch {
        throw createError();
      }
    },
  };
}
