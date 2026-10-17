import {
  normalizeCompanyDomainInboxes,
  type CompanySendingDomainsPort,
  type LoadCompanySendingDomainsCommand,
  type ReusableCompanySendingDomain,
} from "@provena/application";
import { normalizeSendingDomainName } from "@provena/domain";

export type CompanySendingDomainsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maximumBigint = BigInt("9223372036854775807");

function fail(): never {
  throw new Error("Invalid company sending domain request or result.");
}
function uuid(value: unknown): string {
  if (typeof value !== "string" || !uuidPattern.test(value)) return fail();
  return value;
}
function record(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return fail();
  const result: Record<string, unknown> = Object.fromEntries(
    Object.entries(value),
  );
  if (
    Object.keys(result).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(result, key))
  )
    return fail();
  return result;
}
function row(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!Array.isArray(value) || value.length !== 1) return fail();
  return record(value[0], keys);
}
function actor(command: LoadCompanySendingDomainsCommand): void {
  uuid(command.actorMemberId);
  uuid(command.actorAuthUserId);
  uuid(command.roleId);
}
function domain(value: unknown): ReusableCompanySendingDomain {
  const parsed = record(value, ["id", "domainName", "unavailableLocalParts"]);
  if (
    typeof parsed.domainName !== "string" ||
    !normalizeSendingDomainName(parsed.domainName).ok ||
    !Array.isArray(parsed.unavailableLocalParts)
  )
    return fail();
  const unavailableLocalParts = parsed.unavailableLocalParts.map(
    (part: unknown) => {
      if (
        typeof part !== "string" ||
        !/^[a-z0-9]+([._-][a-z0-9]+)*$/u.test(part) ||
        part.length > 64
      )
        return fail();
      return part;
    },
  );
  return Object.freeze({
    id: uuid(parsed.id),
    domainName: parsed.domainName,
    unavailableLocalParts: Object.freeze(unavailableLocalParts),
  });
}

export function createCompanySendingDomainsRepository(
  execute: CompanySendingDomainsQueryExecutor,
): CompanySendingDomainsPort {
  return {
    async loadReusableCompanySendingDomains(command) {
      actor(command);
      const result = row(
        await execute`
        select outcome, role_lock_version::text as "roleLockVersion", domains_json as domains
        from private.load_reusable_company_sending_domains(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid, ${command.roleId}::uuid
        )
      `,
        ["outcome", "roleLockVersion", "domains"],
      );
      if (
        result.outcome === "actor_forbidden" ||
        result.outcome === "role_not_found"
      ) {
        if (result.roleLockVersion !== null || result.domains !== null)
          return fail();
        return Object.freeze({ outcome: result.outcome });
      }
      if (
        result.outcome !== "ready" ||
        typeof result.roleLockVersion !== "string" ||
        !/^(?:0|[1-9][0-9]{0,18})$/u.test(result.roleLockVersion) ||
        !Array.isArray(result.domains)
      )
        return fail();
      const roleLockVersion = BigInt(result.roleLockVersion);
      if (roleLockVersion > maximumBigint) return fail();
      return Object.freeze({
        outcome: "ready",
        roleLockVersion,
        domains: Object.freeze(result.domains.map(domain)),
      });
    },
    async reuseCompanySendingDomain(command) {
      actor(command);
      uuid(command.companySendingDomainId);
      uuid(command.idempotencyKey);
      uuid(command.correlationId);
      if (
        typeof command.expectedRoleLockVersion !== "bigint" ||
        command.expectedRoleLockVersion < BigInt(0) ||
        command.expectedRoleLockVersion > maximumBigint
      )
        return fail();
      const inboxes = normalizeCompanyDomainInboxes(command.inboxes);
      if (inboxes === null) return fail();
      const result = row(
        await execute`
        select outcome, sending_domain_id as "sendingDomainId", outbox_event_ids as "outboxEventIds"
        from private.reuse_company_sending_domain(
          ${command.actorMemberId}::uuid, ${command.actorAuthUserId}::uuid, ${command.roleId}::uuid,
          ${command.companySendingDomainId}::uuid, ${command.expectedRoleLockVersion}::bigint,
          ${JSON.stringify(inboxes)}::jsonb, ${command.idempotencyKey}::uuid, ${command.correlationId}::uuid
        )
      `,
        ["outcome", "sendingDomainId", "outboxEventIds"],
      );
      if (result.outcome === "set_up" || result.outcome === "already_set_up") {
        if (
          !Array.isArray(result.outboxEventIds) ||
          result.outboxEventIds.length !== inboxes.length ||
          new Set(result.outboxEventIds).size !== inboxes.length
        )
          return fail();
        return Object.freeze({
          outcome: result.outcome,
          sendingDomainId: uuid(result.sendingDomainId),
          outboxEventIds: Object.freeze(result.outboxEventIds.map(uuid)),
        });
      }
      if (result.sendingDomainId !== null || result.outboxEventIds !== null)
        return fail();
      switch (result.outcome) {
        case "actor_forbidden":
        case "role_not_found":
        case "domain_not_available":
        case "role_already_set_up":
        case "local_part_taken":
        case "conflict":
        case "invalid_request":
          return Object.freeze({ outcome: result.outcome });
        default:
          return fail();
      }
    },
  };
}
