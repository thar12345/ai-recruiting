import { createHash } from "node:crypto";

import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  strategyGenerationErrorCodes,
  strategyGenerationMappingContractId,
  strategyPromptTemplateIsLoadable,
  type ClaimStrategyGenerationResult,
  type CompleteStrategyGenerationCommand,
  type CompleteStrategyGenerationResult,
  type ExactStrategyGenerationInput,
  type LoadStrategyGenerationInputResult,
  type RecoveredStrategyWork,
  type RegisterStrategyWorkflowResult,
  type StrategyGenerationEvidenceItem,
  type StrategyGenerationStore,
  type StrategyRecoveryStore,
} from "@provena/application";
import {
  companyBrainSections,
  roleBrainSections,
  type CompanyBrainCoverage,
  type CompanyBrainSection,
  type RoleBrainCoverage,
  type RoleBrainSection,
} from "@provena/domain";

export type StrategyGenerationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const datePattern = /^\d{4}-\d{2}-\d{2}$/u;
const sourceAliasPattern = /^(?:company|role)_source_\d{3}$/u;
const safeCodePattern = /^[a-z0-9][a-z0-9_]{0,63}$/u;
const maximumPersistedTokenCount = 100_000_000;
const maximumPostgresInteger = 2_147_483_647;
const strategyCrustdataMappingContractIdV2 =
  "crust-person-search-2025-11-01.strategy-filters-v2" as const;
const strategyCrustdataMappingContractIdV3 =
  "crust-person-search-2025-11-01.strategy-filters-v3" as const;
const terminalStatuses = new Set([
  "cancelled",
  "dead_lettered",
  "failed",
  "succeeded",
]);
const workStatuses = new Set([
  "cancelled",
  "dead_lettered",
  "failed",
  "pending",
  "processing",
  "succeeded",
]);
const generationErrorCodeSet = new Set<string>(strategyGenerationErrorCodes);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(
  value: Record<string, unknown>,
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
  keys: readonly string[],
): readonly Record<string, unknown>[] | null {
  if (!Array.isArray(value)) return null;
  const rows: Record<string, unknown>[] = [];
  for (const row of value) {
    if (!isRecord(row) || !exactKeys(row, keys)) return null;
    rows.push(row);
  }
  return rows;
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function boundedText(value: unknown, maximum: number): string | null {
  return typeof value === "string" &&
    value.trim() === value &&
    [...value].length >= 1 &&
    [...value].length <= maximum
    ? value
    : null;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || !datePattern.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
    ? value
    : null;
}

function coordinates(
  value: unknown,
): Readonly<{ latitude: number; longitude: number }> | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !exactKeys(value, ["latitude", "longitude"])) {
    return undefined;
  }
  const { latitude, longitude } = value;
  if (
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    Number(latitude.toFixed(6)) !== latitude ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    Number(longitude.toFixed(6)) !== longitude
  ) {
    return undefined;
  }
  return Object.freeze({ latitude, longitude });
}

function integer(
  value: unknown,
  minimum: number,
  maximum: number,
): number | null {
  if (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  ) {
    return value;
  }
  if (
    typeof value === "bigint" &&
    value >= BigInt(minimum) &&
    value <= BigInt(maximum)
  ) {
    return Number(value);
  }
  return null;
}

function nullableUuid(value: unknown): string | null | undefined {
  return value === null ? null : (uuid(value) ?? undefined);
}

function safeCode(value: unknown): string | null | undefined {
  return value === null
    ? null
    : typeof value === "string" && safeCodePattern.test(value)
      ? value
      : undefined;
}

const registrationKeys = ["jobStatus", "outcome", "versionId"] as const;

function mapRegistration(value: unknown): RegisterStrategyWorkflowResult {
  const rows = exactRows(value, registrationKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy workflow registration result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "already_terminal" &&
    row.outcome !== "duplicate_delivery" &&
    row.outcome !== "not_found" &&
    row.outcome !== "registered" &&
    row.outcome !== "replayed"
  ) {
    throw new Error("Invalid Strategy workflow registration result.");
  }
  const versionId = nullableUuid(row.versionId);
  if (
    versionId === undefined ||
    (row.jobStatus !== null &&
      (typeof row.jobStatus !== "string" ||
        !workStatuses.has(row.jobStatus))) ||
    (row.outcome === "not_found" &&
      (row.jobStatus !== null || versionId !== null)) ||
    (row.outcome === "duplicate_delivery" &&
      ((row.jobStatus !== "pending" && row.jobStatus !== "processing") ||
        versionId !== null)) ||
    ((row.outcome === "registered" || row.outcome === "replayed") &&
      ((row.jobStatus !== "pending" && row.jobStatus !== "processing") ||
        versionId !== null)) ||
    (row.outcome === "already_terminal" &&
      ((row.jobStatus !== "cancelled" &&
        row.jobStatus !== "dead_lettered" &&
        row.jobStatus !== "failed" &&
        row.jobStatus !== "succeeded") ||
        (row.jobStatus === "succeeded") !== (versionId !== null)))
  ) {
    throw new Error("Invalid Strategy workflow registration result.");
  }
  return Object.freeze({
    jobStatus: row.jobStatus as RegisterStrategyWorkflowResult["jobStatus"],
    outcome: row.outcome,
    versionId,
  });
}

const claimKeys = [
  "aiRunId",
  "errorCode",
  "executionAttemptNumber",
  "jobId",
  "outcome",
  "terminalStatus",
  "versionId",
] as const;

function mapClaim(
  value: unknown,
  expectedJobId: string,
): ClaimStrategyGenerationResult {
  const rows = exactRows(value, claimKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy generation claim result.");
  }
  const row = rows[0]!;
  if (row.outcome === "claimed") {
    const aiRunId = uuid(row.aiRunId);
    const jobId = uuid(row.jobId);
    const executionAttemptNumber = integer(row.executionAttemptNumber, 1, 6);
    if (
      aiRunId === null ||
      jobId !== expectedJobId ||
      executionAttemptNumber === null ||
      row.errorCode !== null ||
      row.terminalStatus !== null ||
      row.versionId !== null
    ) {
      throw new Error("Invalid Strategy generation claim result.");
    }
    return Object.freeze({
      claim: Object.freeze({ aiRunId, executionAttemptNumber, jobId }),
      outcome: "claimed",
    });
  }
  if (
    row.outcome !== "already_terminal" &&
    row.outcome !== "busy" &&
    row.outcome !== "cancelled" &&
    row.outcome !== "not_found" &&
    row.outcome !== "prompt_retired" &&
    row.outcome !== "replayed" &&
    row.outcome !== "stale_input"
  ) {
    throw new Error("Invalid Strategy generation claim result.");
  }
  const jobId = nullableUuid(row.jobId);
  const versionId = nullableUuid(row.versionId);
  const errorCode = safeCode(row.errorCode);
  if (
    jobId === undefined ||
    (jobId !== null && jobId !== expectedJobId) ||
    versionId === undefined ||
    errorCode === undefined ||
    row.aiRunId !== null ||
    row.executionAttemptNumber !== null ||
    (row.terminalStatus !== null &&
      (typeof row.terminalStatus !== "string" ||
        !terminalStatuses.has(row.terminalStatus)))
  ) {
    throw new Error("Invalid Strategy generation claim result.");
  }
  if (row.outcome === "replayed") {
    if (
      jobId !== expectedJobId ||
      versionId === null ||
      row.terminalStatus !== "succeeded" ||
      errorCode !== null
    ) {
      throw new Error("Invalid Strategy generation claim result.");
    }
    return Object.freeze({ errorCode: null, outcome: "replayed", versionId });
  }
  if (
    versionId !== null ||
    (row.outcome === "not_found" &&
      (row.terminalStatus !== null || errorCode !== null)) ||
    (row.outcome === "busy" &&
      (jobId !== expectedJobId ||
        row.terminalStatus !== null ||
        errorCode !== null)) ||
    (row.outcome === "already_terminal" &&
      (jobId !== expectedJobId ||
        (row.terminalStatus !== "cancelled" &&
          row.terminalStatus !== "dead_lettered" &&
          row.terminalStatus !== "failed") ||
        errorCode === null)) ||
    (row.outcome === "cancelled" &&
      (jobId !== expectedJobId ||
        row.terminalStatus !== "cancelled" ||
        (errorCode !== "requester_revoked" &&
          errorCode !== "role_or_company_inactive"))) ||
    (row.outcome === "prompt_retired" &&
      (jobId !== expectedJobId ||
        row.terminalStatus !== "failed" ||
        errorCode !== "prompt_retired")) ||
    (row.outcome === "stale_input" &&
      (jobId !== expectedJobId ||
        row.terminalStatus !== "cancelled" ||
        errorCode !== "stale_input"))
  ) {
    throw new Error("Invalid Strategy generation claim result.");
  }
  return Object.freeze({ errorCode, outcome: row.outcome, versionId: null });
}

function coverageRecord<Section extends string, Coverage extends string>(
  value: unknown,
  sections: readonly Section[],
  coverageValues: ReadonlySet<string>,
): Readonly<Record<Section, Coverage>> | null {
  if (!isRecord(value) || !exactKeys(value, sections)) return null;
  const result = {} as Record<Section, Coverage>;
  for (const section of sections) {
    const coverage = value[section];
    if (typeof coverage !== "string" || !coverageValues.has(coverage)) {
      return null;
    }
    result[section] = coverage as Coverage;
  }
  return Object.freeze(result);
}

const evidenceKeys = [
  "contentChecksum",
  "coordinates",
  "ordinal",
  "section",
  "sourceKey",
  "text",
] as const;

function evidenceItems<Section extends string>(
  value: unknown,
  sections: readonly Section[],
  prefix: "company" | "role",
  aliases: Set<string>,
):
  | readonly (StrategyGenerationEvidenceItem & Readonly<{ section: Section }>)[]
  | null {
  const maximumItems = prefix === "role" ? 450 : 32;
  const maximumOrdinal = prefix === "role" ? 49 : 9;
  const maximumTextLength = prefix === "role" ? 5_000 : 1_500;
  if (!Array.isArray(value) || value.length > maximumItems) return null;
  const sectionOrder = new Map(
    sections.map((section, index) => [section, index] as const),
  );
  const ordinals = new Map<Section, number>();
  const items: (StrategyGenerationEvidenceItem &
    Readonly<{ section: Section }>)[] = [];
  let previousSection = -1;
  for (const [index, raw] of value.entries()) {
    if (!isRecord(raw) || !exactKeys(raw, evidenceKeys)) return null;
    const section =
      typeof raw.section === "string" &&
      sections.includes(raw.section as Section)
        ? (raw.section as Section)
        : null;
    const sectionMaximumOrdinal =
      prefix === "company" &&
      (section === "what_they_do" || section === "stage_and_funding")
        ? 0
        : maximumOrdinal;
    const ordinal = integer(raw.ordinal, 0, sectionMaximumOrdinal);
    const contentChecksum =
      typeof raw.contentChecksum === "string" &&
      checksumPattern.test(raw.contentChecksum)
        ? raw.contentChecksum
        : null;
    const sourceKey = boundedText(raw.sourceKey, 64);
    const itemCoordinates = coordinates(raw.coordinates);
    const text = boundedText(raw.text, maximumTextLength);
    const expectedContentChecksum =
      text === null
        ? null
        : createHash("sha256").update(text, "utf8").digest("hex");
    const expectedAlias = `${prefix}_source_${String(index + 1).padStart(3, "0")}`;
    const currentSection = section === null ? null : sectionOrder.get(section);
    if (
      section === null ||
      ordinal === null ||
      ordinal !== (ordinals.get(section) ?? 0) ||
      contentChecksum === null ||
      contentChecksum !== expectedContentChecksum ||
      sourceKey === null ||
      !sourceAliasPattern.test(sourceKey) ||
      sourceKey !== expectedAlias ||
      aliases.has(sourceKey) ||
      itemCoordinates === undefined ||
      text === null ||
      typeof currentSection !== "number" ||
      currentSection < previousSection
    ) {
      return null;
    }
    previousSection = currentSection;
    ordinals.set(section, ordinal + 1);
    aliases.add(sourceKey);
    items.push(
      Object.freeze({
        contentChecksum,
        coordinates: itemCoordinates,
        ordinal,
        section,
        sourceKey,
        text,
      }),
    );
  }
  return Object.freeze(items);
}

const brainKeys = [
  "coverage",
  "id",
  "items",
  "versionId",
  "versionNumber",
] as const;

function brain<Section extends string, Coverage extends string>(
  value: unknown,
  sections: readonly Section[],
  coverageValues: ReadonlySet<string>,
  prefix: "company" | "role",
  aliases: Set<string>,
) {
  if (!isRecord(value) || !exactKeys(value, brainKeys)) return null;
  const id = uuid(value.id);
  const versionId = uuid(value.versionId);
  const versionNumber = integer(
    value.versionNumber,
    1,
    Number.MAX_SAFE_INTEGER,
  );
  const coverage = coverageRecord<Section, Coverage>(
    value.coverage,
    sections,
    coverageValues,
  );
  const items = evidenceItems(value.items, sections, prefix, aliases);
  if (
    id === null ||
    versionId === null ||
    versionNumber === null ||
    coverage === null ||
    items === null
  ) {
    return null;
  }
  for (const section of sections) {
    const hasItems = items.some((item) => item.section === section);
    const hasCoveredValue =
      prefix === "role"
        ? coverage[section] === "covered"
        : coverage[section] === "supported";
    if (hasItems !== hasCoveredValue) return null;
  }
  return Object.freeze({ coverage, id, items, versionId, versionNumber });
}

const sensitiveInputKeys = [
  "asOfDate",
  "company",
  "companyBrain",
  "prompt",
  "role",
  "roleBrain",
  "schemaVersion",
  "strategy",
] as const;

function identity(
  value: unknown,
  label: "name" | "title",
):
  | Readonly<{ id: string; name: string }>
  | Readonly<{
      id: string;
      title: string;
    }>
  | null {
  if (!isRecord(value) || !exactKeys(value, ["id", label])) return null;
  const id = uuid(value.id);
  const text = boundedText(value[label], 500);
  if (id === null || text === null) return null;
  return label === "name"
    ? Object.freeze({ id, name: text })
    : Object.freeze({ id, title: text });
}

async function mapSensitiveInput(
  value: unknown,
  capabilityContextValue: unknown,
  capabilityContextChecksumValue: unknown,
): Promise<ExactStrategyGenerationInput> {
  if (!isRecord(value) || !exactKeys(value, sensitiveInputKeys)) {
    throw new Error("Invalid Strategy generation sensitive input.");
  }
  const asOfDate = isoDate(value.asOfDate);
  const company = identity(value.company, "name");
  const role = identity(value.role, "title");
  const aliases = new Set<string>();
  const companyBrain = brain<CompanyBrainSection, CompanyBrainCoverage>(
    value.companyBrain,
    companyBrainSections,
    new Set(["supported", "unknown"]),
    "company",
    aliases,
  );
  const roleBrain = brain<RoleBrainSection, RoleBrainCoverage>(
    value.roleBrain,
    roleBrainSections,
    new Set(["covered", "not_covered"]),
    "role",
    aliases,
  );
  if (
    !isRecord(value.prompt) ||
    !exactKeys(value.prompt, [
      "id",
      "model",
      "outputSchema",
      "schemaHash",
      "schemaVersion",
      "template",
    ]) ||
    !isRecord(value.strategy) ||
    !exactKeys(value.strategy, ["id", "mappingContractId"])
  ) {
    throw new Error("Invalid Strategy generation sensitive input.");
  }
  const promptId = uuid(value.prompt.id);
  const model = boundedText(value.prompt.model, 255);
  const schemaHash =
    typeof value.prompt.schemaHash === "string" &&
    checksumPattern.test(value.prompt.schemaHash)
      ? value.prompt.schemaHash
      : null;
  const template = strategyPromptTemplateIsLoadable(value.prompt.template)
    ? value.prompt.template
    : null;
  const strategyId = uuid(value.strategy.id);
  if (
    asOfDate === null ||
    company === null ||
    !("name" in company) ||
    role === null ||
    !("title" in role) ||
    companyBrain === null ||
    roleBrain === null ||
    value.schemaVersion !== 1 ||
    promptId === null ||
    model === null ||
    !isRecord(value.prompt.outputSchema) ||
    schemaHash === null ||
    value.prompt.schemaVersion !== 1 ||
    template === null ||
    strategyId === null ||
    (value.strategy.mappingContractId !== strategyGenerationMappingContractId &&
      value.strategy.mappingContractId !==
        strategyCrustdataMappingContractIdV2 &&
      value.strategy.mappingContractId !== strategyCrustdataMappingContractIdV3)
  ) {
    throw new Error("Invalid Strategy generation sensitive input.");
  }
  const capabilityContext =
    capabilityContextValue === null
      ? null
      : parseStrategyCrustCapabilityContextV1(capabilityContextValue);
  const capabilityContextChecksum =
    typeof capabilityContextChecksumValue === "string" &&
    checksumPattern.test(capabilityContextChecksumValue)
      ? capabilityContextChecksumValue
      : null;
  if (
    (capabilityContextValue === null) !==
      (capabilityContextChecksumValue === null) ||
    (capabilityContextValue !== null &&
      (capabilityContext === null ||
        capabilityContextChecksum === null ||
        (await checksumStrategyCrustCapabilityContextV1(capabilityContext)) !==
          capabilityContextChecksum)) ||
    ((value.strategy.mappingContractId ===
      strategyCrustdataMappingContractIdV2 ||
      value.strategy.mappingContractId ===
        strategyCrustdataMappingContractIdV3) &&
      capabilityContext === null)
  ) {
    throw new Error("Invalid Strategy generation capability context.");
  }
  const base = {
    asOfDate,
    company,
    companyBrain,
    prompt: Object.freeze({
      id: promptId,
      model,
      outputSchema: value.prompt.outputSchema,
      schemaHash,
      schemaVersion: 1,
      template,
    }),
    role,
    roleBrain,
    schemaVersion: 1,
    strategy: Object.freeze({
      id: strategyId,
      mappingContractId: value.strategy.mappingContractId,
    }),
  };
  return Object.freeze(
    capabilityContext === null
      ? base
      : {
          ...base,
          capabilityContext,
          capabilityContextChecksum: capabilityContextChecksum!,
        },
  ) as ExactStrategyGenerationInput;
}

async function mapSensitiveLoad(
  value: unknown,
): Promise<LoadStrategyGenerationInputResult> {
  const rows = exactRows(value, [
    "capabilityContext",
    "capabilityContextChecksum",
    "inputJson",
    "outcome",
  ]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy generation sensitive-load result.");
  }
  const row = rows[0]!;
  if (row.outcome === "loaded") {
    let input: ExactStrategyGenerationInput;
    try {
      input = await mapSensitiveInput(
        row.inputJson,
        row.capabilityContext,
        row.capabilityContextChecksum,
      );
    } catch {
      // Every retry would refuse the same claimed input, so it becomes a
      // closed outcome the worker fails the claim with instead of an error
      // that holds the lease until retries dead-letter the job.
      return Object.freeze({ outcome: "input_invalid" });
    }
    return Object.freeze({ input, outcome: "loaded" });
  }
  if (
    (row.outcome !== "claim_lost" &&
      row.outcome !== "not_found" &&
      row.outcome !== "not_processing") ||
    row.inputJson !== null ||
    row.capabilityContext !== null ||
    row.capabilityContextChecksum !== null
  ) {
    throw new Error("Invalid Strategy generation sensitive-load result.");
  }
  return Object.freeze({ outcome: row.outcome });
}

function mapSimpleOutcome<Outcome extends string>(
  value: unknown,
  outcomes: readonly Outcome[],
): Outcome {
  const rows = exactRows(value, ["outcome"]);
  if (
    rows === null ||
    rows.length !== 1 ||
    typeof rows[0]!.outcome !== "string" ||
    !outcomes.includes(rows[0]!.outcome as Outcome)
  ) {
    throw new Error("Invalid Strategy generation command result.");
  }
  return rows[0]!.outcome as Outcome;
}

const completionKeys = [
  "criterionCount",
  "filterCount",
  "outcome",
  "sourceCount",
  "versionId",
  "versionNumber",
] as const;

function mapCompletion(value: unknown): CompleteStrategyGenerationResult {
  const rows = exactRows(value, completionKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Strategy generation completion result.");
  }
  const row = rows[0]!;
  if (
    row.outcome !== "claim_lost" &&
    row.outcome !== "created" &&
    row.outcome !== "invalid_content" &&
    row.outcome !== "prompt_retired" &&
    row.outcome !== "replayed" &&
    row.outcome !== "requester_revoked" &&
    row.outcome !== "role_or_company_inactive" &&
    row.outcome !== "stale_input"
  ) {
    throw new Error("Invalid Strategy generation completion result.");
  }
  const criterionCount = integer(row.criterionCount, 0, 20);
  const filterCount = integer(row.filterCount, 0, 40);
  const sourceCount = integer(row.sourceCount, 0, 1_200);
  const versionId = nullableUuid(row.versionId);
  const versionNumber =
    row.versionNumber === null
      ? null
      : integer(row.versionNumber, 1, Number.MAX_SAFE_INTEGER);
  const succeeded = row.outcome === "created" || row.outcome === "replayed";
  if (
    criterionCount === null ||
    filterCount === null ||
    sourceCount === null ||
    versionId === undefined ||
    (row.versionNumber !== null && versionNumber === null) ||
    (succeeded &&
      (versionId === null ||
        versionNumber === null ||
        filterCount < 1 ||
        criterionCount < 1 ||
        sourceCount < filterCount + criterionCount)) ||
    (!succeeded &&
      (versionId !== null ||
        versionNumber !== null ||
        filterCount !== 0 ||
        criterionCount !== 0 ||
        sourceCount !== 0))
  ) {
    throw new Error("Invalid Strategy generation completion result.");
  }
  return Object.freeze({
    criterionCount,
    filterCount,
    outcome: row.outcome,
    sourceCount,
    versionId,
    versionNumber,
  });
}

function validMetadata(command: CompleteStrategyGenerationCommand): boolean {
  return (
    uuid(command.jobId) !== null &&
    uuid(command.aiRunId) !== null &&
    uuid(command.claimToken) !== null &&
    checksumPattern.test(command.contentChecksum) &&
    checksumPattern.test(command.groundingChecksum) &&
    Number.isSafeInteger(command.inputTokenCount) &&
    command.inputTokenCount >= 0 &&
    command.inputTokenCount <= maximumPersistedTokenCount &&
    Number.isSafeInteger(command.outputTokenCount) &&
    command.outputTokenCount >= 0 &&
    command.outputTokenCount <= maximumPersistedTokenCount &&
    command.inputTokenCount + command.outputTokenCount <=
      maximumPostgresInteger &&
    (command.usageMeasurementStatus === "reported" ||
      (command.usageMeasurementStatus === "unknown" &&
        command.inputTokenCount === 0 &&
        command.outputTokenCount === 0)) &&
    (command.providerResponseId === null ||
      boundedText(command.providerResponseId, 255) !== null)
  );
}

export type StrategyGenerationWorkerRepository = StrategyGenerationStore &
  StrategyRecoveryStore;

export function createStrategyGenerationRepository(
  execute: StrategyGenerationQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Strategy generation database unavailable."),
): StrategyGenerationWorkerRepository {
  return Object.freeze({
    async registerStrategyWorkflowRun(
      command: Parameters<
        StrategyGenerationStore["registerStrategyWorkflowRun"]
      >[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const outboxEventId = uuid(command.outboxEventId);
        const correlationId = uuid(command.correlationId);
        const workflowRunId = boundedText(command.workflowRunId, 255);
        if (
          jobId === null ||
          outboxEventId === null ||
          correlationId === null ||
          workflowRunId === null
        ) {
          throw new Error("Invalid Strategy workflow registration input.");
        }
        const rows = await execute`
          select registered.outcome,
            registered.job_status::text as "jobStatus",
            registered.version_id::text as "versionId"
          from private.register_strategy_workflow_run(
            ${jobId}::pg_catalog.uuid,
            ${outboxEventId}::pg_catalog.uuid,
            ${workflowRunId}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as registered
        `;
        return mapRegistration(rows);
      } catch {
        throw createError();
      }
    },
    async claimStrategyGeneration(
      command: Parameters<
        StrategyGenerationStore["claimStrategyGeneration"]
      >[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const outboxEventId = uuid(command.outboxEventId);
        const correlationId = uuid(command.correlationId);
        const claimToken = uuid(command.claimToken);
        const workflowRunId = boundedText(command.workflowRunId, 255);
        if (
          jobId === null ||
          outboxEventId === null ||
          correlationId === null ||
          claimToken === null ||
          workflowRunId === null ||
          command.leaseSeconds !== 120
        ) {
          throw new Error("Invalid Strategy generation claim input.");
        }
        const rows = await execute`
          select claimed.outcome,
            claimed.job_id::text as "jobId",
            claimed.ai_run_id::text as "aiRunId",
            claimed.execution_attempt_number as "executionAttemptNumber",
            claimed.version_id::text as "versionId",
            claimed.terminal_status::text as "terminalStatus",
            claimed.error_code as "errorCode"
          from private.claim_strategy_generation(
            ${jobId}::pg_catalog.uuid,
            ${outboxEventId}::pg_catalog.uuid,
            ${workflowRunId}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.leaseSeconds}::pg_catalog.int4
          ) as claimed
        `;
        return mapClaim(rows, jobId);
      } catch {
        throw createError();
      }
    },
    async loadStrategyGenerationInput(
      command: Parameters<
        StrategyGenerationStore["loadStrategyGenerationInput"]
      >[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const claimToken = uuid(command.claimToken);
        if (jobId === null || claimToken === null) {
          throw new Error("Invalid Strategy sensitive-load input.");
        }
        const rows = await execute`
          select loaded.outcome, loaded.input_json as "inputJson",
            loaded.capability_context_json as "capabilityContext",
            loaded.capability_context_checksum as "capabilityContextChecksum"
          from private.load_strategy_generation_input(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid
          ) as loaded
        `;
        return await mapSensitiveLoad(rows);
      } catch {
        throw createError();
      }
    },
    async heartbeatStrategyGeneration(
      command: Parameters<
        StrategyGenerationStore["heartbeatStrategyGeneration"]
      >[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const claimToken = uuid(command.claimToken);
        if (
          jobId === null ||
          claimToken === null ||
          command.leaseSeconds !== 120
        ) {
          throw new Error("Invalid Strategy heartbeat input.");
        }
        const rows = await execute`
          select heartbeat.outcome
          from private.heartbeat_strategy_generation(
            ${jobId}::pg_catalog.uuid,
            ${claimToken}::pg_catalog.uuid,
            ${command.leaseSeconds}::pg_catalog.int4
          ) as heartbeat
        `;
        return Object.freeze({
          outcome: mapSimpleOutcome(rows, [
            "claim_lost",
            "extended",
            "not_processing",
          ] as const),
        });
      } catch {
        throw createError();
      }
    },
    async completeStrategyGeneration(
      command: Parameters<
        StrategyGenerationStore["completeStrategyGeneration"]
      >[0],
    ) {
      try {
        if (!validMetadata(command)) {
          throw new Error("Invalid Strategy completion input.");
        }
        const rows = await execute`
          select completed.outcome,
            completed.version_id::text as "versionId",
            completed.version_number as "versionNumber",
            completed.filter_count as "filterCount",
            completed.criterion_count as "criterionCount",
            completed.source_count as "sourceCount"
          from private.complete_strategy_generation(
            ${uuid(command.jobId)}::pg_catalog.uuid,
            ${uuid(command.aiRunId)}::pg_catalog.uuid,
            ${uuid(command.claimToken)}::pg_catalog.uuid,
            ${command.output}::pg_catalog.jsonb,
            ${command.contentChecksum}::pg_catalog.text,
            ${command.groundingChecksum}::pg_catalog.text,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${command.usageMeasurementStatus}::pg_catalog.text,
            ${command.providerResponseId}::pg_catalog.text
          ) as completed
        `;
        return mapCompletion(rows);
      } catch {
        throw createError();
      }
    },
    async failStrategyGeneration(
      command: Parameters<StrategyGenerationStore["failStrategyGeneration"]>[0],
    ) {
      try {
        if (
          !validMetadata({
            ...command,
            contentChecksum: "0".repeat(64),
            groundingChecksum: "0".repeat(64),
            output: {} as CompleteStrategyGenerationCommand["output"],
          }) ||
          !generationErrorCodeSet.has(command.errorCode) ||
          (command.validationErrorCode !== null &&
            !/^[a-z][a-z0-9_]{0,79}$/u.test(command.validationErrorCode))
        ) {
          throw new Error("Invalid Strategy failure input.");
        }
        const rows = await execute`
          select failed.outcome, failed.job_status::text as "jobStatus"
          from private.fail_strategy_generation(
            ${uuid(command.jobId)}::pg_catalog.uuid,
            ${uuid(command.aiRunId)}::pg_catalog.uuid,
            ${uuid(command.claimToken)}::pg_catalog.uuid,
            ${command.errorCode}::pg_catalog.text,
            ${command.retryable}::pg_catalog.bool,
            ${command.inputTokenCount}::pg_catalog.int4,
            ${command.outputTokenCount}::pg_catalog.int4,
            ${command.usageMeasurementStatus}::pg_catalog.text,
            ${command.providerResponseId}::pg_catalog.text,
            ${command.validationErrorCode}::pg_catalog.text
          ) as failed
        `;
        const mapped = exactRows(rows, ["jobStatus", "outcome"]);
        if (
          mapped === null ||
          mapped.length !== 1 ||
          (mapped[0]!.outcome !== "claim_lost" &&
            mapped[0]!.outcome !== "dead_lettered" &&
            mapped[0]!.outcome !== "failed" &&
            mapped[0]!.outcome !== "retry_scheduled") ||
          (mapped[0]!.outcome === "claim_lost" &&
            mapped[0]!.jobStatus !== null) ||
          (mapped[0]!.outcome === "retry_scheduled" &&
            mapped[0]!.jobStatus !== "pending") ||
          (mapped[0]!.outcome === "dead_lettered" &&
            mapped[0]!.jobStatus !== "dead_lettered") ||
          (mapped[0]!.outcome === "failed" && mapped[0]!.jobStatus !== "failed")
        ) {
          throw new Error("Invalid Strategy failure result.");
        }
        return Object.freeze({
          jobStatus: mapped[0]!.jobStatus as
            "dead_lettered" | "failed" | "pending" | null,
          outcome: mapped[0]!.outcome,
        });
      } catch {
        throw createError();
      }
    },
    async deadLetterStrategyGeneration(
      command: Parameters<
        StrategyGenerationStore["deadLetterStrategyGeneration"]
      >[0],
    ) {
      try {
        const jobId = uuid(command.jobId);
        const outboxEventId = uuid(command.outboxEventId);
        const correlationId = uuid(command.correlationId);
        const workflowRunId = boundedText(command.workflowRunId, 255);
        if (
          jobId === null ||
          outboxEventId === null ||
          correlationId === null ||
          workflowRunId === null
        ) {
          throw new Error("Invalid Strategy dead-letter input.");
        }
        const rows = await execute`
          select finalized.outcome
          from private.dead_letter_strategy_generation(
            ${jobId}::pg_catalog.uuid,
            ${outboxEventId}::pg_catalog.uuid,
            ${workflowRunId}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as finalized
        `;
        return Object.freeze({
          outcome: mapSimpleOutcome(rows, [
            "claim_lost",
            "finalized",
            "not_eligible",
            "replayed",
          ] as const),
        });
      } catch {
        throw createError();
      }
    },
    async recoverStrategyWork(
      limit: Parameters<StrategyRecoveryStore["recoverStrategyWork"]>[0],
    ) {
      try {
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 25) {
          throw new Error("Invalid Strategy recovery input.");
        }
        const rows = await execute`
          select recovered.job_id::text as "jobId",
            recovered.outbox_event_id::text as "outboxEventId",
            recovered.outcome
          from private.recover_strategy_work(${limit}::pg_catalog.int4)
            as recovered
        `;
        const mapped = exactRows(rows, ["jobId", "outboxEventId", "outcome"]);
        if (mapped === null || mapped.length > limit) {
          throw new Error("Invalid Strategy recovery result.");
        }
        const jobIds = new Set<string>();
        return Object.freeze(
          mapped.map((row): RecoveredStrategyWork => {
            const jobId = uuid(row.jobId);
            const outboxEventId = nullableUuid(row.outboxEventId);
            if (
              jobId === null ||
              jobIds.has(jobId) ||
              outboxEventId === undefined ||
              (row.outcome !== "dead_lettered" &&
                row.outcome !== "dispatch_dead_lettered" &&
                row.outcome !== "requeued_expired" &&
                row.outcome !== "requeued_missing" &&
                row.outcome !== "requeued_preclaim") ||
              ((row.outcome === "requeued_expired" ||
                row.outcome === "requeued_missing" ||
                row.outcome === "requeued_preclaim") &&
                outboxEventId === null) ||
              (row.outcome === "dispatch_dead_lettered" &&
                outboxEventId === null) ||
              (row.outcome === "dead_lettered" && outboxEventId !== null)
            ) {
              throw new Error("Invalid Strategy recovery result.");
            }
            jobIds.add(jobId);
            return Object.freeze({
              jobId,
              outboxEventId,
              outcome: row.outcome,
            });
          }),
        );
      } catch {
        throw createError();
      }
    },
  });
}
