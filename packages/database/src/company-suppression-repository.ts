import { rethrowLinkedInControlInventoryIncomplete } from "./linkedin-control-errors.ts";
import { retryPublicationSerialization } from "./publication-values.ts";
import type {
  ApplyCompanySuppressionCommand,
  ApplyCompanySuppressionPortResult,
  CompanySuppressionLookupQuery,
  CompanySuppressionPort,
  RevokeCompanySuppressionCommand,
  RevokeCompanySuppressionPortResult,
} from "@provena/application";
import type {
  CompanySuppressionRecord,
  SuppressionIdentifierKind,
} from "@provena/domain";
import { suppressionIdentifierKinds } from "@provena/domain";

/**
 * Adapt the guarded suppression doors in `private` to the application port.
 *
 * The adapter is request-scoped because the guarded functions verify the
 * caller's (member, auth user) pair rather than trusting a member id, and
 * `SuppressionActor` carries only the member. Binding the authenticated
 * session at construction keeps that check intact without widening a port
 * contract whose other actor kinds have no auth user at all.
 *
 * Only a member actor reaches these functions today. V1-OUT-22's provider and
 * system triggers are refused here rather than sent to a function that would
 * reject them, because a refusal naming the reason beats a foreign key error.
 */

export type CompanySuppressionQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type CompanySuppressionErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const applyOutcomes = new Set([
  "actor_forbidden",
  "already_suppressed",
  "company_not_found",
  "created",
  "identifiers_added",
  "invalid_request",
  "reactivated",
]);

const revokeOutcomes = new Set([
  "actor_forbidden",
  "already_revoked",
  "not_found",
  "revoked",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rows(value: unknown): readonly Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is Record<string, unknown> =>
    isRecord(entry),
  );
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/u.test(value)) {
    const parsed = Number.parseInt(value, 10);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function readIdentifierKind(value: unknown): SuppressionIdentifierKind | null {
  return typeof value === "string" &&
    (suppressionIdentifierKinds as readonly string[]).includes(value)
    ? (value as SuppressionIdentifierKind)
    : null;
}

/** The authenticated session the guarded functions verify as a pair. */
export type CompanySuppressionActorSession = Readonly<{
  authUserId: string;
  memberId: string;
}>;

export function createCompanySuppressionRepository(
  execute: CompanySuppressionQueryExecutor,
  createError: CompanySuppressionErrorFactory,
  session: CompanySuppressionActorSession,
): CompanySuppressionPort {
  async function applyCompanySuppression(
    command: ApplyCompanySuppressionCommand,
  ): Promise<ApplyCompanySuppressionPortResult> {
    if (command.actor.kind !== "member") {
      // The triggered paths (V1-OUT-22) have no member session and no grant.
      return Object.freeze({ outcome: "actor_forbidden" as const });
    }

    const actorMemberId = command.actor.memberId;
    const identifiers = command.identifiers.map((identifier) =>
      Object.freeze({
        kind: identifier.kind,
        normalizedValue: identifier.normalizedValue,
        rawValue: identifier.rawValue,
      }),
    );

    let result: unknown;
    try {
      result = await retryPublicationSerialization(
        () => execute`
      select
        applied.outcome as "outcome",
        applied.suppression_id as "suppressionId",
        applied.stopped_sequence_member_count as "stoppedSequenceMemberCount",
        applied.queued_provider_stop_count as "queuedProviderStopCount"
      from private.apply_company_suppression(
        ${actorMemberId}::uuid,
        ${session.authUserId}::uuid,
        ${command.companyId}::uuid,
        ${command.displayName},
        ${command.reason},
        ${command.sourceType},
        ${JSON.stringify(identifiers)}::jsonb,
        ${(command.occurredAt ?? new Date()).toISOString()}::timestamptz,
        ${command.correlationId}::uuid
      ) as applied
    `,
      );
    } catch (error) {
      rethrowLinkedInControlInventoryIncomplete(error);
      throw error;
    }

    const row = rows(result).at(0);
    if (row === undefined) throw createError();

    const outcome = row.outcome;
    if (typeof outcome !== "string" || !applyOutcomes.has(outcome)) {
      throw createError();
    }

    if (outcome === "actor_forbidden" || outcome === "company_not_found") {
      return Object.freeze({ outcome });
    }
    // The command layer validated every identifier before this call, so an
    // invalid_request here is an adapter defect rather than operator input.
    if (outcome === "invalid_request") throw createError();

    const suppressionId = readUuid(row.suppressionId);
    const stopped = readCount(row.stoppedSequenceMemberCount);
    const queued = readCount(row.queuedProviderStopCount);
    if (suppressionId === null || stopped === null || queued === null) {
      throw createError();
    }

    return Object.freeze({
      outcome: outcome as
        "already_suppressed" | "created" | "identifiers_added" | "reactivated",
      suppression: Object.freeze({
        companyId: command.companyId,
        identifierKinds: Object.freeze(
          identifiers.map((identifier) => identifier.kind),
        ),
        queuedProviderStopCount: queued,
        stoppedSequenceMemberCount: stopped,
        suppressionId,
      }),
    });
  }

  async function findActiveCompanySuppressions(
    query: CompanySuppressionLookupQuery,
  ): Promise<readonly CompanySuppressionRecord[]> {
    const result = await execute`
      select
        found.suppression_id as "suppressionId",
        found.company_id as "companyId",
        found.person_id as "personId",
        found.identifier_kind as "identifierKind",
        found.identifier_normalized_value as "identifierNormalizedValue"
      from private.find_active_company_suppressions(
        ${session.memberId}::uuid,
        ${session.authUserId}::uuid,
        ${query.companyId}::uuid
      ) as found
    `;

    // The read returns one row per identifier; the port returns one record per
    // suppression, so identifiers are folded back onto their aggregate here.
    const aggregates = new Map<
      string,
      {
        companyId: string;
        identifiers: {
          kind: SuppressionIdentifierKind;
          normalizedValue: string;
        }[];
        personId: string | null;
      }
    >();

    for (const row of rows(result)) {
      const suppressionId = readUuid(row.suppressionId);
      const companyId = readUuid(row.companyId);
      const kind = readIdentifierKind(row.identifierKind);
      const normalizedValue = row.identifierNormalizedValue;
      if (
        suppressionId === null ||
        companyId === null ||
        kind === null ||
        typeof normalizedValue !== "string" ||
        normalizedValue === ""
      ) {
        throw createError();
      }
      // A row belonging to another Company is an adapter defect, and the
      // application refuses it again; failing here keeps it out of the matcher.
      if (companyId !== query.companyId.toLowerCase()) throw createError();

      const existing = aggregates.get(suppressionId);
      const identifier = { kind, normalizedValue };
      if (existing === undefined) {
        aggregates.set(suppressionId, {
          companyId,
          identifiers: [identifier],
          personId: readUuid(row.personId),
        });
      } else {
        existing.identifiers.push(identifier);
      }
    }

    return Object.freeze(
      [...aggregates.entries()].map(([suppressionId, aggregate]) =>
        Object.freeze({
          companyId: aggregate.companyId,
          identifiers: Object.freeze(
            aggregate.identifiers.map((identifier) =>
              Object.freeze(identifier),
            ),
          ),
          isActive: true,
          personId: aggregate.personId,
          suppressionId,
        }),
      ),
    );
  }

  async function revokeCompanySuppression(
    command: RevokeCompanySuppressionCommand,
  ): Promise<RevokeCompanySuppressionPortResult> {
    const result = await execute`
      select revoked.outcome as "outcome"
      from private.revoke_company_suppression(
        ${command.revokedByMemberId}::uuid,
        ${session.authUserId}::uuid,
        ${command.companyId}::uuid,
        ${command.suppressionId}::uuid,
        ${command.reasonNote},
        ${(command.occurredAt ?? new Date()).toISOString()}::timestamptz,
        ${command.correlationId}::uuid
      ) as revoked
    `;

    const row = rows(result).at(0);
    const outcome = row?.outcome;
    if (typeof outcome !== "string" || !revokeOutcomes.has(outcome)) {
      throw createError();
    }
    return Object.freeze({
      outcome: outcome as RevokeCompanySuppressionPortResult["outcome"],
    });
  }

  return Object.freeze({
    applyCompanySuppression,
    findActiveCompanySuppressions,
    revokeCompanySuppression,
  });
}
