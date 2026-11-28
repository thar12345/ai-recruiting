import type {
  LinkedInAdmissionPort,
  LinkedInAdmissionRefusal,
} from "@provena/application";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function record(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== keys.length ||
    keys.some((key) => !(key in value))
  )
    throw new Error("Invalid LinkedIn admission result.");
  return value;
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !uuidPattern.test(value))
    throw new Error("Invalid LinkedIn admission identity.");
  return value;
}
function date(value: unknown): Date {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/u.test(value))
    throw new Error("Invalid LinkedIn admission timestamp.");
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()))
    throw new Error("Invalid LinkedIn admission timestamp.");
  return parsed;
}
function payload(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid LinkedIn admission response.");
  return record(value[0], ["value"]).value;
}
const reasons: ReadonlySet<string> = new Set([
  "not_found",
  "not_activated",
  "role_unavailable",
  "review_required",
  "sender_unavailable",
  "not_linkedin_only",
  "enrichment_incomplete",
  "personal_email_available",
  "profile_unavailable",
  "suppressed",
  "replied",
  "prior_role_contact",
  "concurrent_outreach",
  "outcome_uncertain",
  "email_outreach_exists",
  "sender_profile_conflict",
  "rendering_invalid",
]);
function isReason(value: unknown): value is LinkedInAdmissionRefusal {
  return typeof value === "string" && reasons.has(value);
}

export function createLinkedInAdmissionRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInAdmissionPort {
  return {
    async activateLinkedInRole(actor, command) {
      try {
        const raw = payload(
          await execute`select private.activate_linkedin_role(${identifier(actor.actorMemberId)}::uuid,${identifier(actor.actorAuthUserId)}::uuid,${identifier(command.roleId)}::uuid,${identifier(command.expectedVersionId)}::uuid,${identifier(command.expectedSenderContextId)}::uuid,${command.expectedLockVersion}::bigint,${command.idempotencyKey}::text,${identifier(command.correlationId)}::uuid) as value`,
        );
        if (!isRecord(raw)) throw new Error("Invalid activation result.");
        switch (raw.outcome) {
          case "activated":
          case "replayed":
            record(raw, ["outcome", "activationId"]);
            return {
              outcome: raw.outcome,
              activationId: identifier(raw.activationId),
            };
          case "actor_forbidden":
          case "invalid_request":
          case "conflict":
          case "not_found":
          case "review_required":
          case "sender_unavailable":
          case "role_unavailable":
            record(raw, ["outcome"]);
            return { outcome: raw.outcome };
          default:
            throw new Error("Unknown activation result.");
        }
      } catch {
        throw createError();
      }
    },
    async admitLinkedInCandidate(command) {
      try {
        const raw = payload(
          await execute`select private.admit_linkedin_candidate(${identifier(command.membershipId)}::uuid,${identifier(command.correlationId)}::uuid) as value`,
        );
        if (!isRecord(raw))
          throw new Error("Invalid candidate admission result.");
        if (raw.outcome === "excluded") {
          record(raw, ["outcome", "reason"]);
          if (!isReason(raw.reason))
            throw new Error("Unknown admission refusal.");
          return { outcome: "excluded", reason: raw.reason };
        }
        record(raw, [
          "outcome",
          "enrollmentId",
          "membershipId",
          "versionId",
          "senderContextId",
          "senderAccountId",
          "queueEnteredAt",
        ]);
        if (raw.outcome !== "admitted" && raw.outcome !== "already_admitted")
          throw new Error("Unknown admission outcome.");
        if (identifier(raw.membershipId) !== command.membershipId)
          throw new Error("Wrong candidate admission scope.");
        return {
          outcome: raw.outcome,
          enrollmentId: identifier(raw.enrollmentId),
          membershipId: identifier(raw.membershipId),
          versionId: identifier(raw.versionId),
          senderContextId: identifier(raw.senderContextId),
          senderAccountId: identifier(raw.senderAccountId),
          queueEnteredAt: date(raw.queueEnteredAt),
        };
      } catch {
        throw createError();
      }
    },
    async listPendingLinkedInAdmissions(command) {
      try {
        if (
          !Number.isSafeInteger(command.limit) ||
          command.limit < 1 ||
          command.limit > 250
        )
          throw new Error("Invalid admission page bound.");
        const raw = payload(
          await execute`select private.list_pending_linkedin_admissions(${command.roleId === null ? null : identifier(command.roleId)}::uuid,${command.limit}::integer) as value`,
        );
        if (!Array.isArray(raw) || raw.length > command.limit)
          throw new Error("Invalid admission worklist.");
        const ids = raw.map(identifier);
        if (new Set(ids).size !== ids.length)
          throw new Error("Duplicate candidate admission IDs.");
        return ids;
      } catch {
        throw createError();
      }
    },
    async releaseLinkedInPreContactReservation(command) {
      try {
        const raw = record(
          payload(
            await execute`select private.release_linkedin_pre_contact_reservation(${identifier(command.enrollmentId)}::uuid) as value`,
          ),
          ["outcome"],
        );
        if (
          raw.outcome !== "released" &&
          raw.outcome !== "held" &&
          raw.outcome !== "not_found"
        )
          throw new Error("Invalid reservation release outcome.");
        return { outcome: raw.outcome };
      } catch {
        throw createError();
      }
    },
    async loadLinkedInAdmissionStatus(actor, command) {
      try {
        if (
          command.membershipIds.length > 100 ||
          new Set(command.membershipIds).size !== command.membershipIds.length
        )
          throw new Error("Invalid scoped admission request.");
        const ids = command.membershipIds.map(identifier);
        const raw = payload(
          await execute`select private.load_linkedin_admission_status(${identifier(actor.actorMemberId)}::uuid,${identifier(actor.actorAuthUserId)}::uuid,${identifier(command.roleId)}::uuid,${ids}::uuid[]) as value`,
        );
        if (!isRecord(raw)) throw new Error("Invalid admission snapshot.");
        if (
          raw.outcome === "actor_forbidden" ||
          raw.outcome === "not_found" ||
          raw.outcome === "invalid_request"
        ) {
          record(raw, ["outcome"]);
          return { outcome: raw.outcome };
        }
        record(raw, ["outcome", "observations"]);
        if (
          raw.outcome !== "loaded" ||
          !Array.isArray(raw.observations) ||
          raw.observations.length !== ids.length
        )
          throw new Error("Invalid admission observations.");
        const observations = raw.observations.map((value) => {
          const observation = record(value, [
            "membershipId",
            "enrollmentId",
            "reason",
            "observedAt",
          ]);
          const membershipId = identifier(observation.membershipId);
          if (
            !ids.includes(membershipId) ||
            !(observation.reason === null || isReason(observation.reason))
          )
            throw new Error("Invalid admission observation scope.");
          if (observation.enrollmentId !== null && observation.reason !== null)
            throw new Error("Contradictory admission observation.");
          return {
            membershipId,
            enrollmentId:
              observation.enrollmentId === null
                ? null
                : identifier(observation.enrollmentId),
            reason: observation.reason,
            observedAt:
              observation.observedAt === null
                ? null
                : date(observation.observedAt),
          };
        });
        if (
          new Set(observations.map((observation) => observation.membershipId))
            .size !== ids.length
        )
          throw new Error("Incomplete admission snapshot.");
        return { outcome: "loaded", observations };
      } catch {
        throw createError();
      }
    },
  };
}
