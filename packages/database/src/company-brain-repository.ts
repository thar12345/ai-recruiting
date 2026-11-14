import type {
  CompanyBrainItemSnapshot,
  CompanyBrainJobSnapshot,
  CompanyBrainReadPort,
  CompanyBrainReadSnapshot,
  CompanyBrainSectionSnapshot,
  CompanyBrainSourceSnapshot,
  CompanyBrainVersionSnapshot,
  CompanyIdentity,
  CompanyReadPortResult,
  CompanyRoleSnapshot,
} from "@provena/application";
import {
  companyBrainSections,
  companyBrainLegacySections,
  normalizeCompanyBrainSourceUrl,
  roleLifecycleStatuses,
  type CompanyBrainCoverage,
  type CompanyBrainItemOrigin,
  type CompanyBrainSection,
  type CompanyBrainSectionProvenance,
  type RoleLifecycleStatus,
} from "@provena/domain";

export type CompanyBrainReadQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type CompanyBrainReadErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const identityKeys = Object.freeze([
  "companyId",
  "companyName",
  "logoVersion",
  "primaryDomain",
  "companySlug",
  "companyStatus",
  "outcome",
]);
const brainKeys = Object.freeze([
  "brainId",
  "companyId",
  "currentVersion",
  "latestJob",
  "lockVersion",
  "outcome",
]);
const roleKeys = Object.freeze([
  "companyId",
  "outcome",
  "roleCreatedAt",
  "roleId",
  "roleStatus",
  "roleTitle",
]);
const versionKeys = Object.freeze([
  "coverage",
  "createdAt",
  "items",
  "schemaVersion",
  "versionId",
  "versionNumber",
]);
const itemKeys = Object.freeze([
  "itemId",
  "ordinal",
  "originKind",
  "section",
  "sources",
  "stableKey",
  "text",
]);
const sourceKeys = Object.freeze([
  "publishedAt",
  "publisher",
  "retrievedAt",
  "sourceId",
  "title",
  "url",
]);
const jobKeys = Object.freeze([
  "completedAt",
  "createdAt",
  "errorCode",
  "executionAttemptCount",
  "heartbeatAt",
  "jobId",
  "leaseExpiresAt",
  "startedAt",
  "status",
]);
const roleStatuses = new Set<string>(roleLifecycleStatuses);
const origins = new Set<string>([
  "human_authored",
  "legacy_unverified",
  "web_researched",
]);
const provenances = new Set<string>([
  "ai_researched",
  "cpl_edited",
  "legacy_unverified",
  "mixed",
]);
const jobStatuses = new Set<string>([
  "cancelled",
  "dead_lettered",
  "failed",
  "pending",
  "processing",
  "succeeded",
]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sorted = [...expected].sort();
  return (
    actual.length === sorted.length &&
    actual.every((key, index) => key === sorted[index])
  );
}

function exactRows(
  value: unknown,
  expected: readonly string[],
): readonly Readonly<Record<string, unknown>>[] | null {
  if (!Array.isArray(value) || value.length < 1) return null;
  const mapped: Readonly<Record<string, unknown>>[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || !hasExactKeys(entry, expected)) return null;
    mapped.push(entry);
  }
  return mapped;
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value
    : null;
}

function readLogoVersion(value: unknown): string | null {
  return typeof value === "string" && /^(0|[1-9]\d{0,17})$/u.test(value)
    ? value
    : null;
}

function readText(value: unknown, maximum = 10_000): string | null {
  return typeof value === "string" &&
    value.trim() !== "" &&
    value.length <= maximum
    ? value
    : null;
}

function readDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(value.getTime());
  }
  if (typeof value !== "string") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function readNullableDate(value: unknown): Date | null | undefined {
  return value === null ? null : (readDate(value) ?? undefined);
}

function readCount(value: unknown): number | null {
  if (typeof value === "bigint") {
    return value >= 0 && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : null;
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/u.test(value)) {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

function terminal<T>(
  row: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): CompanyReadPortResult<T> | null {
  if (row.outcome !== "actor_forbidden" && row.outcome !== "not_found") {
    return null;
  }
  if (
    Object.entries(row).some(([key, value]) =>
      key === "outcome" || !expected.includes(key) ? false : value !== null,
    )
  ) {
    throw new Error("Invalid Company read terminal result.");
  }
  return Object.freeze({ outcome: row.outcome });
}

function mapIdentity(
  value: unknown,
  expectedCompanyId?: string,
): CompanyReadPortResult<CompanyIdentity> {
  const rows = exactRows(value, identityKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Company identity result.");
  }
  const row = rows[0] as Readonly<Record<string, unknown>>;
  const ended = terminal<CompanyIdentity>(row, identityKeys);
  if (ended !== null) return ended;
  const companyId = readUuid(row.companyId);
  const name = readText(row.companyName, 500);
  const primaryDomain =
    row.primaryDomain === null ? null : readText(row.primaryDomain, 253);
  const slug = readText(row.companySlug, 200);
  const logoVersion =
    row.logoVersion === null ? null : readLogoVersion(row.logoVersion);
  if (
    row.outcome !== "loaded" ||
    companyId === null ||
    name === null ||
    (row.primaryDomain !== null && primaryDomain === null) ||
    (row.logoVersion !== null && logoVersion === null) ||
    slug === null ||
    row.companyStatus !== "active"
  ) {
    throw new Error("Invalid Company identity result.");
  }
  if (expectedCompanyId !== undefined && companyId !== expectedCompanyId) {
    throw new Error("Invalid Company identity result.");
  }
  return Object.freeze({
    outcome: "loaded",
    value: Object.freeze({
      companyId,
      logoVersion,
      name,
      primaryDomain,
      slug,
      status: "active",
    }),
  });
}

function mapSource(value: unknown): CompanyBrainSourceSnapshot {
  if (!isRecord(value) || !hasExactKeys(value, sourceKeys)) {
    throw new Error("Invalid Company Brain source.");
  }
  const sourceId = readUuid(value.sourceId);
  const url = readText(value.url, 2_048);
  const normalizedUrl =
    url === null ? null : normalizeCompanyBrainSourceUrl(url);
  const title = readText(value.title, 300);
  const publisher =
    value.publisher === null ? null : readText(value.publisher, 253);
  const publishedAt = readNullableDate(value.publishedAt);
  const retrievedAt = readDate(value.retrievedAt);
  if (
    sourceId === null ||
    normalizedUrl === null ||
    normalizedUrl !== url ||
    title === null ||
    (value.publisher !== null && publisher === null) ||
    publishedAt === undefined ||
    retrievedAt === null
  ) {
    throw new Error("Invalid Company Brain source.");
  }
  return Object.freeze({
    publishedAt,
    publisher,
    retrievedAt,
    sourceId,
    title,
    url: normalizedUrl,
  });
}

function mapVersion(value: unknown): CompanyBrainVersionSnapshot {
  if (!isRecord(value) || !hasExactKeys(value, versionKeys)) {
    throw new Error("Invalid Company Brain version.");
  }
  const versionId = readUuid(value.versionId);
  const versionNumber = readCount(value.versionNumber);
  const schemaVersion = readCount(value.schemaVersion);
  const createdAt = readDate(value.createdAt);
  if (
    versionId === null ||
    versionNumber === null ||
    versionNumber < 1 ||
    (schemaVersion !== 1 && schemaVersion !== 2 && schemaVersion !== 3) ||
    createdAt === null ||
    !isRecord(value.coverage) ||
    !Array.isArray(value.items) ||
    value.items.length > (schemaVersion === 3 ? 90 : 32)
  ) {
    throw new Error("Invalid Company Brain version.");
  }

  const versionSections =
    schemaVersion === 3 ? companyBrainSections : companyBrainLegacySections;
  const versionSectionSet = new Set<string>(versionSections);
  const coverageKeys = Object.keys(value.coverage).sort();
  const expectedCoverageKeys = [...versionSections].sort();
  if (
    coverageKeys.length !== expectedCoverageKeys.length ||
    !coverageKeys.every((key, index) => key === expectedCoverageKeys[index])
  ) {
    throw new Error("Invalid Company Brain coverage.");
  }

  const itemsBySection = new Map<
    CompanyBrainSection,
    CompanyBrainItemSnapshot[]
  >(versionSections.map((section) => [section, []]));
  const itemIds = new Set<string>();
  const stableKeys = new Set<string>();
  for (const rawItem of value.items) {
    if (!isRecord(rawItem) || !hasExactKeys(rawItem, itemKeys)) {
      throw new Error("Invalid Company Brain item.");
    }
    const itemId = readUuid(rawItem.itemId);
    const section =
      typeof rawItem.section === "string" &&
      versionSectionSet.has(rawItem.section)
        ? (rawItem.section as CompanyBrainSection)
        : null;
    const text = readText(rawItem.text, 1_500);
    const ordinal = readCount(rawItem.ordinal);
    const stableKey =
      schemaVersion === 1
        ? `${section ?? "unknown"}:legacy:${ordinal ?? -1}`
        : readText(rawItem.stableKey, 128);
    const origin =
      schemaVersion === 1
        ? "legacy_unverified"
        : typeof rawItem.originKind === "string" &&
            origins.has(rawItem.originKind)
          ? (rawItem.originKind as CompanyBrainItemOrigin)
          : null;
    if (
      itemId === null ||
      itemIds.has(itemId) ||
      section === null ||
      text === null ||
      ordinal === null ||
      stableKey === null ||
      stableKeys.has(stableKey) ||
      origin === null ||
      !Array.isArray(rawItem.sources) ||
      (schemaVersion === 1 &&
        (rawItem.stableKey !== null ||
          rawItem.originKind !== null ||
          rawItem.sources.length !== 0))
    ) {
      throw new Error("Invalid Company Brain item.");
    }
    const mappedSources = rawItem.sources.map(mapSource);
    if (
      new Set(mappedSources.map((source) => source.sourceId)).size !==
        mappedSources.length ||
      (schemaVersion !== 1 &&
        origin === "web_researched" &&
        mappedSources.length < 1)
    ) {
      throw new Error("Invalid Company Brain item sources.");
    }
    itemIds.add(itemId);
    stableKeys.add(stableKey);
    itemsBySection.get(section)?.push(
      Object.freeze({
        itemId,
        ordinal,
        origin,
        sources: Object.freeze(mappedSources),
        stableKey,
        text,
      }),
    );
  }

  const mappedSections: CompanyBrainSectionSnapshot[] = [];
  for (const section of versionSections) {
    const rawCoverage = value.coverage[section];
    const sectionItems = itemsBySection.get(section) ?? [];
    if (
      sectionItems.length >
      (schemaVersion === 3 ||
      !["what_they_do", "stage_and_funding"].includes(section)
        ? 10
        : 1)
    )
      throw new Error("Invalid Company Brain section size.");
    sectionItems.sort((left, right) => left.ordinal - right.ordinal);
    if (sectionItems.some((item, index) => item.ordinal !== index)) {
      throw new Error("Invalid Company Brain item ordering.");
    }
    let coverage: CompanyBrainCoverage;
    let provenance: CompanyBrainSectionProvenance;
    let researchedAt: Date | null;
    if (schemaVersion === 1) {
      if (typeof rawCoverage !== "boolean") {
        throw new Error("Invalid legacy Company Brain coverage.");
      }
      coverage = rawCoverage ? "supported" : "unknown";
      provenance = "legacy_unverified";
      researchedAt = null;
    } else {
      if (
        !isRecord(rawCoverage) ||
        !hasExactKeys(rawCoverage, [
          "coverage",
          "human_edit_reason",
          "provenance",
          "researched_at",
        ]) ||
        (rawCoverage.coverage !== "supported" &&
          rawCoverage.coverage !== "unknown") ||
        typeof rawCoverage.provenance !== "string" ||
        !provenances.has(rawCoverage.provenance)
      ) {
        throw new Error("Invalid Company Brain coverage.");
      }
      coverage = rawCoverage.coverage;
      provenance = rawCoverage.provenance as CompanyBrainSectionProvenance;
      const parsedResearchedAt = readNullableDate(rawCoverage.researched_at);
      if (parsedResearchedAt === undefined) {
        throw new Error("Invalid Company Brain research time.");
      }
      researchedAt = parsedResearchedAt;
    }
    if (
      (coverage === "unknown" && sectionItems.length !== 0) ||
      (coverage === "supported" && sectionItems.length === 0)
    ) {
      throw new Error("Invalid Company Brain section content.");
    }
    mappedSections.push(
      Object.freeze({
        coverage,
        items: Object.freeze(sectionItems),
        provenance,
        researchedAt,
        section,
      }),
    );
  }

  return Object.freeze({
    createdAt,
    schemaVersion,
    sections: Object.freeze(mappedSections),
    versionId,
    versionNumber,
  });
}

function mapJob(value: unknown): CompanyBrainJobSnapshot {
  if (!isRecord(value) || !hasExactKeys(value, jobKeys)) {
    throw new Error("Invalid Company Brain job.");
  }
  const jobId = readUuid(value.jobId);
  const createdAt = readDate(value.createdAt);
  const startedAt = readNullableDate(value.startedAt);
  const completedAt = readNullableDate(value.completedAt);
  const heartbeatAt = readNullableDate(value.heartbeatAt);
  const leaseExpiresAt = readNullableDate(value.leaseExpiresAt);
  const executionAttemptCount = readCount(value.executionAttemptCount);
  const errorCode =
    value.errorCode === null ? null : readText(value.errorCode, 100);
  if (
    jobId === null ||
    createdAt === null ||
    startedAt === undefined ||
    completedAt === undefined ||
    heartbeatAt === undefined ||
    leaseExpiresAt === undefined ||
    executionAttemptCount === null ||
    executionAttemptCount > 6 ||
    (value.errorCode !== null && errorCode === null) ||
    typeof value.status !== "string" ||
    !jobStatuses.has(value.status) ||
    (value.status === "processing" && leaseExpiresAt === null) ||
    (value.status !== "processing" && leaseExpiresAt !== null)
  ) {
    throw new Error("Invalid Company Brain job.");
  }
  return Object.freeze({
    completedAt,
    createdAt,
    errorCode,
    executionAttemptCount,
    heartbeatAt,
    jobId,
    leaseExpiresAt,
    startedAt,
    status: value.status as CompanyBrainJobSnapshot["status"],
  });
}

function mapBrain(
  value: unknown,
  requestedCompanyId: string,
): CompanyReadPortResult<CompanyBrainReadSnapshot> {
  const rows = exactRows(value, brainKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Company Brain result.");
  }
  const row = rows[0] as Readonly<Record<string, unknown>>;
  const ended = terminal<CompanyBrainReadSnapshot>(row, brainKeys);
  if (ended !== null) return ended;
  const companyId = readUuid(row.companyId);
  if (row.outcome !== "loaded" || companyId !== requestedCompanyId) {
    throw new Error("Invalid Company Brain result.");
  }
  if (row.brainId === null) {
    if (
      row.lockVersion !== null ||
      row.currentVersion !== null ||
      row.latestJob !== null
    ) {
      throw new Error("Invalid rootless Company Brain result.");
    }
    return Object.freeze({
      outcome: "loaded",
      value: Object.freeze({
        brainId: null,
        companyId,
        currentVersion: null,
        latestJob: null,
        lockVersion: null,
      }),
    });
  }
  const brainId = readUuid(row.brainId);
  const lockVersion = readCount(row.lockVersion);
  if (brainId === null || lockVersion === null) {
    throw new Error("Invalid Company Brain root.");
  }
  return Object.freeze({
    outcome: "loaded",
    value: Object.freeze({
      brainId,
      companyId,
      currentVersion:
        row.currentVersion === null ? null : mapVersion(row.currentVersion),
      latestJob: row.latestJob === null ? null : mapJob(row.latestJob),
      lockVersion,
    }),
  });
}

function mapRoles(
  value: unknown,
  requestedCompanyId: string,
): CompanyReadPortResult<readonly CompanyRoleSnapshot[]> {
  const rows = exactRows(value, roleKeys);
  if (rows === null) {
    throw new Error("Invalid Company Roles result.");
  }
  const first = rows[0] as Readonly<Record<string, unknown>>;
  const ended = terminal<readonly CompanyRoleSnapshot[]>(first, roleKeys);
  if (ended !== null) {
    if (rows.length !== 1) throw new Error("Invalid Company Roles result.");
    return ended;
  }
  const roles: CompanyRoleSnapshot[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (
      row.outcome !== "loaded" ||
      readUuid(row.companyId) !== requestedCompanyId
    ) {
      throw new Error("Invalid Company Roles result.");
    }
    if (row.roleId === null) {
      if (
        rows.length !== 1 ||
        row.roleTitle !== null ||
        row.roleStatus !== null ||
        row.roleCreatedAt !== null
      ) {
        throw new Error("Invalid empty Company Roles result.");
      }
      continue;
    }
    const roleId = readUuid(row.roleId);
    const title = readText(row.roleTitle, 500);
    const createdAt = readDate(row.roleCreatedAt);
    const status =
      typeof row.roleStatus === "string" && roleStatuses.has(row.roleStatus)
        ? (row.roleStatus as RoleLifecycleStatus)
        : null;
    if (
      roleId === null ||
      seen.has(roleId) ||
      title === null ||
      createdAt === null ||
      status === null
    ) {
      throw new Error("Invalid Company Role.");
    }
    seen.add(roleId);
    roles.push(Object.freeze({ createdAt, roleId, status, title }));
  }
  return Object.freeze({ outcome: "loaded", value: Object.freeze(roles) });
}

export function createCompanyBrainReadRepository(
  execute: CompanyBrainReadQueryExecutor,
  createError: CompanyBrainReadErrorFactory,
): CompanyBrainReadPort {
  return Object.freeze({
    loadCompanyBrain: async (
      query: Parameters<CompanyBrainReadPort["loadCompanyBrain"]>[0],
    ) => {
      try {
        const result = await execute`
          select
            loaded.outcome,
            loaded.company_id as "companyId",
            loaded.company_brain_id as "brainId",
            loaded.lock_version as "lockVersion",
            loaded.current_version_json as "currentVersion",
            loaded.latest_job_json as "latestJob"
          from private.load_company_brain_state(
            ${query.actorMemberId}::pg_catalog.uuid,
            ${query.actorAuthUserId}::pg_catalog.uuid,
            ${query.companyId}::pg_catalog.uuid
          ) as loaded
        `;
        return mapBrain(result, query.companyId.toLowerCase());
      } catch {
        throw createError();
      }
    },
    loadCompanyIdentity: async (
      query: Parameters<CompanyBrainReadPort["loadCompanyIdentity"]>[0],
    ) => {
      try {
        const result = await execute`
          select
            loaded.outcome,
            loaded.company_id as "companyId",
            loaded.company_name as "companyName",
            loaded.primary_domain as "primaryDomain",
            loaded.company_slug as "companySlug",
            loaded.company_status as "companyStatus",
            loaded.logo_version::pg_catalog.text as "logoVersion"
          from private.load_company_identity(
            ${query.actorMemberId}::pg_catalog.uuid,
            ${query.actorAuthUserId}::pg_catalog.uuid,
            ${query.slug}::pg_catalog.text
          ) as loaded
        `;
        return mapIdentity(result);
      } catch {
        throw createError();
      }
    },
    loadCompanyIdentityById: async (
      query: Parameters<CompanyBrainReadPort["loadCompanyIdentityById"]>[0],
    ) => {
      try {
        const result = await execute`
          select
            loaded.outcome,
            loaded.company_id as "companyId",
            loaded.company_name as "companyName",
            loaded.primary_domain as "primaryDomain",
            loaded.company_slug as "companySlug",
            loaded.company_status as "companyStatus",
            loaded.logo_version::pg_catalog.text as "logoVersion"
          from private.load_company_identity_by_id(
            ${query.actorMemberId}::pg_catalog.uuid,
            ${query.actorAuthUserId}::pg_catalog.uuid,
            ${query.companyId}::pg_catalog.uuid
          ) as loaded
        `;
        return mapIdentity(result, query.companyId.toLowerCase());
      } catch {
        throw createError();
      }
    },
    loadCompanyRoles: async (
      query: Parameters<CompanyBrainReadPort["loadCompanyRoles"]>[0],
    ) => {
      try {
        const result = await execute`
          select
            loaded.outcome,
            loaded.company_id as "companyId",
            loaded.role_id as "roleId",
            loaded.role_title as "roleTitle",
            loaded.role_status as "roleStatus",
            loaded.role_created_at as "roleCreatedAt"
          from private.load_company_roles(
            ${query.actorMemberId}::pg_catalog.uuid,
            ${query.actorAuthUserId}::pg_catalog.uuid,
            ${query.companyId}::pg_catalog.uuid
          ) as loaded
        `;
        return mapRoles(result, query.companyId.toLowerCase());
      } catch {
        throw createError();
      }
    },
  });
}
