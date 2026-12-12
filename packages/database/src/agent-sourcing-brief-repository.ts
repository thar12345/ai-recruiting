import type {
  LoadAgentConversationGroundedCompaniesOutcome,
  LoadAgentSourcingBriefOutcome,
  SaveAgentSourcingBriefOutcome,
  SourcingBriefPort,
} from "@provena/application";

/**
 * Adapts the protected search brief doors to the application port. Every
 * result is read with exact keys and closed outcomes, so a database revision
 * this adapter was not written for is refused instead of half-read. The brief
 * JSON is handed on as it was stored: the application validates it, because it
 * owns the schema. Nothing here logs or echoes a row.
 */
export type AgentSourcingBriefQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: unknown, keys: readonly string[]): Row {
  if (!isRecord(value)) throw new TypeError("Invalid brief row.");
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    throw new TypeError("Invalid brief fields.");
  return value;
}

function onlyRow(value: unknown, keys: readonly string[]): Row {
  if (!Array.isArray(value) || value.length !== 1)
    throw new TypeError("Invalid brief result.");
  return exactKeys(value[0], keys);
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value))
    throw new TypeError("Invalid brief identifier.");
  return value;
}

function readText(value: unknown): string {
  if (typeof value !== "string") throw new TypeError("Invalid brief text.");
  return value;
}

function readVersion(value: unknown, minimum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum
  )
    throw new TypeError("Invalid brief version.");
  return value;
}

function readDate(value: unknown): Date {
  if (!(value instanceof Date) && typeof value !== "string")
    throw new TypeError("Invalid brief timestamp.");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new TypeError("Invalid brief timestamp.");
  return date;
}

function readMember<T extends string>(
  allowed: readonly T[],
  value: unknown,
): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) throw new TypeError("Invalid brief vocabulary.");
  return found;
}

function allNull(row: Row, keys: readonly string[]): void {
  if (keys.some((key) => row[key] !== null))
    throw new TypeError("Invalid brief refusal.");
}

const writers = ["agent", "member"] as const;
const loadRefusals = [
  "actor_forbidden",
  "invalid_request",
  "none",
  "not_found",
] as const;
const loadKeys = [
  "briefId",
  "briefJson",
  "createdAt",
  "outcome",
  "source",
  "versionNumber",
] as const;

function readLoad(value: unknown): LoadAgentSourcingBriefOutcome {
  const row = onlyRow(value, loadKeys);
  if (row.outcome === "loaded") {
    if (!isRecord(row.briefJson)) throw new TypeError("Invalid brief JSON.");
    return Object.freeze({
      outcome: "loaded",
      record: Object.freeze({
        briefId: readUuid(row.briefId),
        briefJson: row.briefJson,
        createdAt: readDate(row.createdAt),
        source: readMember(writers, row.source),
        versionNumber: readVersion(row.versionNumber, 1),
      }),
    });
  }
  const outcome = readMember(loadRefusals, row.outcome);
  allNull(
    row,
    loadKeys.filter((key) => key !== "outcome"),
  );
  return Object.freeze({ outcome });
}

const saveRefusals = [
  "actor_forbidden",
  "conversation_archived",
  "invalid_request",
  "not_found",
  "role_archived",
  "role_not_in_focus",
  "turn_running",
] as const;
const saveKeys = ["briefId", "outcome", "versionNumber"] as const;

function readSave(value: unknown): SaveAgentSourcingBriefOutcome {
  const row = onlyRow(value, saveKeys);
  if (row.outcome === "saved" || row.outcome === "unchanged") {
    return Object.freeze({
      briefId: readUuid(row.briefId),
      outcome: row.outcome,
      versionNumber: readVersion(row.versionNumber, 1),
    });
  }
  if (row.outcome === "conflict") {
    // The latest id is null when the writer expected a version of a brief that
    // has none yet, so only the version is the answer.
    if (row.briefId !== null) readUuid(row.briefId);
    return Object.freeze({
      currentVersion: readVersion(row.versionNumber, 0),
      outcome: "conflict",
    });
  }
  if (row.outcome === "company_ungrounded") {
    allNull(row, ["briefId"]);
    return Object.freeze({
      currentVersion: readVersion(row.versionNumber, 0),
      outcome: "company_ungrounded",
    });
  }
  const outcome = readMember(saveRefusals, row.outcome);
  allNull(row, ["briefId", "versionNumber"]);
  return Object.freeze({ outcome });
}

const groundedRefusals = [
  "actor_forbidden",
  "invalid_request",
  "not_found",
] as const;
const groundedKeys = ["companiesJson", "outcome"] as const;
const companyKeys = ["name", "providerCompanyId"] as const;

function readGrounded(
  value: unknown,
): LoadAgentConversationGroundedCompaniesOutcome {
  const row = onlyRow(value, groundedKeys);
  if (row.outcome === "loaded") {
    if (!Array.isArray(row.companiesJson))
      throw new TypeError("Invalid brief company list.");
    return Object.freeze({
      companies: Object.freeze(
        row.companiesJson.map((entry: unknown) => {
          const company = exactKeys(entry, companyKeys);
          return Object.freeze({
            name: readText(company.name),
            providerCompanyId: readText(company.providerCompanyId),
          });
        }),
      ),
      outcome: "loaded",
    });
  }
  const outcome = readMember(groundedRefusals, row.outcome);
  allNull(row, ["companiesJson"]);
  return Object.freeze({ outcome });
}

export function createAgentSourcingBriefRepository(
  execute: AgentSourcingBriefQueryExecutor,
  createError: () => Error,
): SourcingBriefPort {
  const run = async <T>(
    query: () => Promise<unknown>,
    read: (value: unknown) => T,
  ): Promise<T> => {
    try {
      return read(await query());
    } catch {
      throw createError();
    }
  };

  return {
    loadAgentSourcingBrief: (c) =>
      run(
        () => execute`select outcome, brief_id as "briefId",
          version_number as "versionNumber", brief_json as "briefJson",
          source, created_at as "createdAt"
          from private.load_agent_sourcing_brief(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid, ${c.roleId}::uuid)`,
        readLoad,
      ),
    saveAgentSourcingBrief: (c) =>
      run(
        () => execute`select outcome, brief_id as "briefId",
          version_number as "versionNumber"
          from private.save_agent_sourcing_brief(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid, ${c.roleId}::uuid,
            ${c.expectedVersion}::integer, ${JSON.stringify(c.briefJson)}::jsonb,
            ${c.source}::text, ${c.toolCallId}::uuid, ${c.correlationId}::uuid)`,
        readSave,
      ),
    loadAgentConversationGroundedCompanies: (c) =>
      run(
        () => execute`select outcome, companies_json as "companiesJson"
          from private.load_agent_conversation_grounded_companies(
            ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
            ${c.conversationId}::uuid)`,
        readGrounded,
      ),
  };
}
