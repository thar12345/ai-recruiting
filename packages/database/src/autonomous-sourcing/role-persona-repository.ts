import type {
  AutonomousSourcingActor,
  AutonomousSourcingPersonaRunInputs,
  AutonomousSourcingPersonaRunSummary,
  AutonomousSourcingPersonaRunWorkerPort,
  AutonomousSourcingRolePersonaCompanyView,
  AutonomousSourcingRolePersonaNumbers,
  AutonomousSourcingRolePersonaReadPort,
  AutonomousSourcingRolePersonasResult,
  AutonomousSourcingRolePersonaView,
  BeginAutonomousSourcingPersonaRunCommand,
  BeginAutonomousSourcingPersonaRunResult,
  CompleteAutonomousSourcingPersonaRunCommand,
  CompleteAutonomousSourcingPersonaRunResult,
  FailAutonomousSourcingPersonaRunCommand,
  FailAutonomousSourcingPersonaRunResult,
} from "@provena/application";
import {
  autonomousSourcingPersonaEmployments,
  autonomousSourcingPersonaRunBeginOutcomes,
  autonomousSourcingPersonaRunCompleteOutcomes,
  autonomousSourcingPersonaRunFailOutcomes,
  autonomousSourcingPersonaRunFailureReasons,
  autonomousSourcingPersonaRunStatuses,
  autonomousSourcingPersonaRunTriggers,
  autonomousSourcingRolePersonaCounters,
  autonomousSourcingRolePersonaEducationLevels,
  autonomousSourcingRolePersonaLimits,
  autonomousSourcingRolePersonaLoadOutcomes,
  autonomousSourcingRolePersonaSchemaVersion,
  autonomousSourcingRolePersonaVersionOrigins,
  isAutonomousSourcingBrief,
  type AutonomousSourcingRolePersonaSpec,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableInteger,
  readNullableMember,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readString,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingRolePersonaQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const loadKeys = [
  "outcome",
  "personasJson",
  "latestRunJson",
  "uncoveredJson",
] as const;
const beginKeys = ["outcome", "runId", "inputsJson"] as const;
const completeKeys = [
  "outcome",
  "personasWritten",
  "personasKept",
  "personasRetired",
] as const;
const failKeys = ["outcome"] as const;
const personaKeys = [
  "personaId",
  "lockVersion",
  "label",
  "rationale",
  "titles",
  "employment",
  "locations",
  "experienceYearsMin",
  "experienceYearsMax",
  "minTenureMonths",
  "educationLevel",
  "sourceCompanies",
  "pastEmployers",
  "origin",
  "versionNumber",
  "versionCount",
  "versionCreatedAt",
  "held",
  "heldAt",
  "numbers",
] as const;
const companyKeys = ["targetCompanyId", "name", "skipped"] as const;
const runKeys = [
  "runId",
  "trigger",
  "status",
  "failureReason",
  "personasWritten",
  "personasKept",
  "personasRetired",
  "createdAt",
  "completedAt",
] as const;
const uncoveredKeys = ["targetCompanyId", "name"] as const;
const inputsKeys = [
  "runId",
  "roleId",
  "trigger",
  "cycleId",
  "briefId",
  "brief",
  "learningsVersionId",
  "lessons",
  "limits",
  "targetCompanies",
  "personas",
  "previousUncovered",
] as const;
const specKeys = [
  "schemaVersion",
  "titles",
  "currentEmployers",
  "employment",
  "pastEmployers",
  "locations",
  "experienceYears",
  "minTenureMonths",
  "educationLevel",
] as const;

/** The ceiling of the table checks: a spec names at most fifty employers of a kind. */
const employersMaximum = 50;
/** The most personas the policy allows a Role. */
const personasMaximum = 30;
const countMaximum = 32767;
const limits = autonomousSourcingRolePersonaLimits;

/** A timestamp inside a `jsonb` document, which the database writes as ISO 8601 text. */
function readJsonDate(value: unknown): Date {
  return new Date(readTimestampText(value));
}

function readNullableJsonDate(value: unknown): Date | null {
  return value === null ? null : readJsonDate(value);
}

function normalizeUuid(value: unknown): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) fail();
  return normalized;
}

function normalizeUuidList(values: readonly unknown[]): string[] {
  return values.map(normalizeUuid);
}

function readArray(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value as readonly unknown[];
}

function readTextList(
  value: unknown,
  minimum: number,
  maximum: number,
): readonly string[] {
  const entries = readArray(value, maximum);
  if (entries.length < minimum) fail();
  return Object.freeze(entries.map(readNonEmptyString));
}

function readUuidList(
  value: unknown,
  minimum: number,
  maximum: number,
): readonly string[] {
  const entries = readArray(value, maximum);
  if (entries.length < minimum) fail();
  const ids = entries.map(readUuid);
  if (new Set(ids.map((id) => id.toLowerCase())).size !== ids.length) fail();
  return Object.freeze(ids);
}

function readExperienceYears(
  value: unknown,
): Readonly<{ min: number; max: number | null }> {
  const record = readRecord(value, ["min", "max"]);
  const min = readInteger(record.min, 0, limits.experienceYearsMaximum);
  const max = readNullableInteger(
    record.max,
    min,
    limits.experienceYearsMaximum,
  );
  return Object.freeze({ max, min });
}

/** The spec of a version, read key by key; anything but exactly the nine keys is refused. */
export function readSpec(value: unknown): AutonomousSourcingRolePersonaSpec {
  const record = readRecord(value, specKeys);
  if (record.schemaVersion !== autonomousSourcingRolePersonaSchemaVersion) {
    fail();
  }
  return Object.freeze({
    currentEmployers: readUuidList(
      record.currentEmployers,
      1,
      employersMaximum,
    ),
    educationLevel: readMember(
      record.educationLevel,
      autonomousSourcingRolePersonaEducationLevels,
    ),
    employment: readMember(
      record.employment,
      autonomousSourcingPersonaEmployments,
    ),
    experienceYears: readExperienceYears(record.experienceYears),
    locations: Object.freeze(
      readArray(record.locations, limits.locationsMaximum).map(
        readNonEmptyString,
      ),
    ),
    minTenureMonths: readInteger(
      record.minTenureMonths,
      0,
      limits.minTenureMonthsMaximum,
    ),
    pastEmployers: readUuidList(record.pastEmployers, 0, employersMaximum),
    schemaVersion: autonomousSourcingRolePersonaSchemaVersion,
    titles: readTextList(
      record.titles,
      limits.titlesMinimum,
      limits.titlesMaximum,
    ),
  });
}

function readNumbers(value: unknown): AutonomousSourcingRolePersonaNumbers {
  const record = readRecord(value, autonomousSourcingRolePersonaCounters);
  const count = (key: string): number =>
    readInteger(record[key], 0, 2_147_483_647);
  return Object.freeze({
    approved: count("approved"),
    codePassed: count("codePassed"),
    found: count("found"),
    maybe: count("maybe"),
    no: count("no"),
    rejected: count("rejected"),
    strong: count("strong"),
  });
}

function readCompanies(
  value: unknown,
  minimum: number,
): readonly AutonomousSourcingRolePersonaCompanyView[] {
  const entries = readArray(value, employersMaximum);
  if (entries.length < minimum) fail();
  const companies = entries.map((entry) => {
    const record = readRecord(entry, companyKeys);
    return Object.freeze({
      name: readNonEmptyString(record.name),
      skipped: readBoolean(record.skipped),
      targetCompanyId: readUuid(record.targetCompanyId),
    });
  });
  if (
    new Set(companies.map(({ targetCompanyId }) => targetCompanyId)).size !==
    companies.length
  ) {
    fail();
  }
  return Object.freeze(companies);
}

function readPersonaView(value: unknown): AutonomousSourcingRolePersonaView {
  const record = readRecord(value, personaKeys);
  const held = readBoolean(record.held);
  const heldAt = readNullableJsonDate(record.heldAt);
  // A takeover has a Member and a time together; the read only says whether and since when.
  if (held !== (heldAt !== null)) fail();
  const versionNumber = readInteger(record.versionNumber, 1, 2_147_483_647);
  const versionCount = readInteger(record.versionCount, 1, 2_147_483_647);
  if (versionNumber > versionCount) fail();
  const lockVersion = readInteger(record.lockVersion, 1);
  const experienceYearsMin = readInteger(
    record.experienceYearsMin,
    0,
    limits.experienceYearsMaximum,
  );
  return Object.freeze({
    educationLevel: readMember(
      record.educationLevel,
      autonomousSourcingRolePersonaEducationLevels,
    ),
    employment: readMember(
      record.employment,
      autonomousSourcingPersonaEmployments,
    ),
    experienceYearsMax: readNullableInteger(
      record.experienceYearsMax,
      experienceYearsMin,
      limits.experienceYearsMaximum,
    ),
    experienceYearsMin,
    held,
    heldAt,
    label: readNonEmptyString(record.label),
    locations: Object.freeze(
      readArray(record.locations, limits.locationsMaximum).map(
        readNonEmptyString,
      ),
    ),
    lockVersion: BigInt(lockVersion),
    minTenureMonths: readInteger(
      record.minTenureMonths,
      0,
      limits.minTenureMonthsMaximum,
    ),
    numbers: readNumbers(record.numbers),
    origin: readMember(
      record.origin,
      autonomousSourcingRolePersonaVersionOrigins,
    ),
    pastEmployers: readCompanies(record.pastEmployers, 0),
    personaId: readUuid(record.personaId),
    rationale: readNonEmptyString(record.rationale),
    sourceCompanies: readCompanies(record.sourceCompanies, 1),
    titles: readTextList(
      record.titles,
      limits.titlesMinimum,
      limits.titlesMaximum,
    ),
    versionCount,
    versionCreatedAt: readJsonDate(record.versionCreatedAt),
    versionNumber,
  });
}

function readRunSummary(value: unknown): AutonomousSourcingPersonaRunSummary {
  const record = readRecord(value, runKeys);
  const status = readMember(
    record.status,
    autonomousSourcingPersonaRunStatuses,
  );
  const failureReason = readNullableMember(
    record.failureReason,
    autonomousSourcingPersonaRunFailureReasons,
  );
  const completedAt = readNullableJsonDate(record.completedAt);
  const personasWritten = readInteger(record.personasWritten, 0, countMaximum);
  const personasKept = readInteger(record.personasKept, 0, countMaximum);
  const personasRetired = readInteger(record.personasRetired, 0, countMaximum);
  // The run's own checks: a failure has its reason, an end has its time and only a completed run has counts.
  if (
    (status === "failed") !== (failureReason !== null) ||
    (status === "writing") !== (completedAt === null) ||
    (status !== "completed" &&
      (personasWritten !== 0 || personasKept !== 0 || personasRetired !== 0))
  ) {
    fail();
  }
  return Object.freeze({
    completedAt,
    createdAt: readJsonDate(record.createdAt),
    failureReason,
    personasKept,
    personasRetired,
    personasWritten,
    runId: readUuid(record.runId),
    status,
    trigger: readMember(record.trigger, autonomousSourcingPersonaRunTriggers),
  });
}

/**
 * The writer's inputs, read key by key: the brief must be a brief of this Role. A caller that
 * knows what it asked for passes it, and the document must agree; one that reads the inputs a
 * run stored passes only the run, and the document must agree with itself.
 */
export function readAutonomousSourcingPersonaRunInputs(
  value: unknown,
  runId: string,
  expected: Pick<
    BeginAutonomousSourcingPersonaRunCommand,
    "briefId" | "cycleId" | "roleId" | "trigger"
  > | null,
): AutonomousSourcingPersonaRunInputs {
  const record = readRecord(value, inputsKeys);
  const brief: unknown = record.brief;
  const command = {
    briefId: readUuid(record.briefId),
    cycleId: readNullableUuid(record.cycleId),
    roleId: readUuid(record.roleId),
    trigger: readMember(record.trigger, autonomousSourcingPersonaRunTriggers),
  };
  if (
    readUuid(record.runId) !== runId ||
    (expected !== null &&
      (command.roleId !== expected.roleId ||
        command.trigger !== expected.trigger ||
        command.cycleId !== expected.cycleId ||
        command.briefId !== expected.briefId)) ||
    !isAutonomousSourcingBrief(brief) ||
    brief.role.id !== command.roleId
  ) {
    fail();
  }
  const limitsRecord = readRecord(record.limits, [
    "personasMax",
    "sourceCompaniesMax",
    "companyPool",
  ]);
  const companyPool = readInteger(limitsRecord.companyPool, 1, 200);
  const targetCompanies = readArray(record.targetCompanies, companyPool).map(
    (entry) => {
      const company = readRecord(entry, [
        "targetCompanyId",
        "name",
        "domain",
        "providerCompanyId",
        "listPosition",
        "sources",
      ]);
      return Object.freeze({
        domain: readNullableString(company.domain),
        listPosition: readInteger(company.listPosition, 1),
        name: readNonEmptyString(company.name),
        providerCompanyId: readNullableString(company.providerCompanyId),
        sources: Object.freeze(
          readArray(company.sources, 10).map((source) => {
            const sourceRecord = readRecord(source, ["sourceGroup", "reason"]);
            return Object.freeze({
              reason: readNonEmptyString(sourceRecord.reason),
              sourceGroup: readNonEmptyString(sourceRecord.sourceGroup),
            });
          }),
        ),
        targetCompanyId: readUuid(company.targetCompanyId),
      });
    },
  );
  const personas = readArray(record.personas, personasMaximum).map((entry) => {
    const persona = readRecord(entry, [
      "personaId",
      "held",
      "versionId",
      "versionNumber",
      "label",
      "rationale",
      "spec",
      "numbers",
    ]);
    return Object.freeze({
      held: readBoolean(persona.held),
      label: readNonEmptyString(persona.label),
      numbers: readNumbers(persona.numbers),
      personaId: readUuid(persona.personaId),
      rationale: readNonEmptyString(persona.rationale),
      spec: readSpec(persona.spec),
      versionId: readUuid(persona.versionId),
      versionNumber: readInteger(persona.versionNumber, 1, 2_147_483_647),
    });
  });
  const personaIds = personas.map(({ personaId }) => personaId);
  if (new Set(personaIds).size !== personaIds.length) fail();
  return Object.freeze({
    brief,
    briefId: command.briefId,
    cycleId: command.cycleId,
    learningsVersionId: readNullableUuid(record.learningsVersionId),
    lessons: Object.freeze(
      readArray(record.lessons, 50).map((entry) => {
        const lesson = readRecord(entry, ["ref", "text", "origin"]);
        return Object.freeze({
          origin: readMember(lesson.origin, ["agent", "human"] as const),
          ref: readNonEmptyString(lesson.ref),
          text: readNonEmptyString(lesson.text),
        });
      }),
    ),
    limits: Object.freeze({
      companyPool,
      personasMax: readInteger(limitsRecord.personasMax, 1, personasMaximum),
      sourceCompaniesMax: readInteger(
        limitsRecord.sourceCompaniesMax,
        1,
        employersMaximum,
      ),
    }),
    personas: Object.freeze(personas),
    previousUncovered: readUuidList(record.previousUncovered, 0, 200),
    roleId: command.roleId,
    runId,
    targetCompanies: Object.freeze(targetCompanies),
    trigger: command.trigger,
  });
}

export function createAutonomousSourcingRolePersonaRepository(
  execute: AutonomousSourcingRolePersonaQueryExecutor,
  createError: () => Error,
): AutonomousSourcingRolePersonaReadPort {
  return Object.freeze({
    async loadAutonomousSourcingRolePersonas(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<AutonomousSourcingRolePersonasResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const normalizedRoleId = normalizeUuidInput(roleId);
        if (
          memberId === null ||
          authUserId === null ||
          normalizedRoleId === null
        ) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.personas_json as "personasJson",
            loaded.latest_run_json as "latestRunJson", loaded.uncovered_json as "uncoveredJson"
          from private.load_autonomous_sourcing_role_personas(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingRolePersonaLoadOutcomes,
        );
        if (outcome !== "loaded") {
          if (
            row.personasJson !== null ||
            row.latestRunJson !== null ||
            row.uncoveredJson !== null
          ) {
            throw new Error();
          }
          return Object.freeze({ outcome });
        }
        const personas = readArray(row.personasJson, personasMaximum).map(
          readPersonaView,
        );
        if (
          new Set(personas.map(({ personaId }) => personaId)).size !==
          personas.length
        ) {
          throw new Error();
        }
        const uncovered = readArray(row.uncoveredJson, 200).map((entry) => {
          const record = readRecord(entry, uncoveredKeys);
          return Object.freeze({
            name: readString(record.name),
            targetCompanyId: readUuid(record.targetCompanyId),
          });
        });
        return Object.freeze({
          latestRun:
            row.latestRunJson === null
              ? null
              : readRunSummary(row.latestRunJson),
          outcome,
          personas: Object.freeze(personas),
          uncoveredCompanies: Object.freeze(uncovered),
        });
      } catch {
        throw createError();
      }
    },
  });
}

export function createAutonomousSourcingPersonaRunWorkerRepository(
  execute: AutonomousSourcingRolePersonaQueryExecutor,
  createError: () => Error,
): AutonomousSourcingPersonaRunWorkerPort {
  return Object.freeze({
    async beginAutonomousSourcingPersonaRun(
      command: BeginAutonomousSourcingPersonaRunCommand,
    ): Promise<BeginAutonomousSourcingPersonaRunResult> {
      try {
        const roleId = normalizeUuidInput(command.roleId);
        const requestKey = normalizeUuidInput(command.requestKey);
        const briefId = normalizeUuidInput(command.briefId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const cycleId =
          command.cycleId === null ? null : normalizeUuidInput(command.cycleId);
        const requestedBy =
          command.requestedByMemberId === null
            ? null
            : normalizeUuidInput(command.requestedByMemberId);
        const trigger = readMember(
          command.trigger,
          autonomousSourcingPersonaRunTriggers,
        );
        if (
          roleId === null ||
          requestKey === null ||
          briefId === null ||
          correlationId === null ||
          (command.cycleId !== null && cycleId === null) ||
          (command.requestedByMemberId !== null && requestedBy === null) ||
          (trigger === "member_request") !== (requestedBy !== null)
        ) {
          throw new Error();
        }
        const normalized: BeginAutonomousSourcingPersonaRunCommand = {
          briefId,
          correlationId,
          cycleId,
          requestKey,
          requestedByMemberId: requestedBy,
          roleId,
          trigger,
        };
        const rows = await execute`
          select answer.outcome, answer.run_id as "runId", answer.inputs_json as "inputsJson"
          from private.begin_autonomous_sourcing_persona_run(
            ${roleId}::pg_catalog.uuid, ${requestKey}::pg_catalog.uuid,
            ${trigger}::pg_catalog.text, ${cycleId}::pg_catalog.uuid,
            ${briefId}::pg_catalog.uuid, ${requestedBy}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as answer
        `;
        const row = readSingleRow(rows, beginKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingPersonaRunBeginOutcomes,
        );
        if (outcome === "opened" || outcome === "replayed") {
          const runId = readUuid(row.runId);
          return Object.freeze({
            inputs: readAutonomousSourcingPersonaRunInputs(
              row.inputsJson,
              runId,
              normalized,
            ),
            outcome,
            runId,
          });
        }
        if (row.inputsJson !== null) throw new Error();
        if (outcome === "run_open" || outcome === "ended") {
          return Object.freeze({ outcome, runId: readUuid(row.runId) });
        }
        if (row.runId !== null) throw new Error();
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
    async completeAutonomousSourcingPersonaRun(
      command: CompleteAutonomousSourcingPersonaRunCommand,
    ): Promise<CompleteAutonomousSourcingPersonaRunResult> {
      try {
        const runId = normalizeUuidInput(command.runId);
        const aiRunId = normalizeUuidInput(command.aiRunId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (runId === null || aiRunId === null || correlationId === null) {
          throw new Error();
        }
        const retired = normalizeUuidList(command.retiredPersonaIds);
        const uncovered = normalizeUuidList(command.uncoveredTargetCompanyIds);
        const writes = command.writes.map((write) => ({
          label: write.label,
          personaId:
            write.personaId === null ? null : normalizeUuid(write.personaId),
          rationale: write.rationale,
          spec: write.spec,
        }));
        const rows = await execute`
          select answer.outcome, answer.personas_written as "personasWritten",
            answer.personas_kept as "personasKept", answer.personas_retired as "personasRetired"
          from private.complete_autonomous_sourcing_persona_run(
            ${runId}::pg_catalog.uuid, ${aiRunId}::pg_catalog.uuid,
            ${JSON.stringify(writes)}::pg_catalog.jsonb, ${retired}::pg_catalog.uuid[],
            ${uncovered}::pg_catalog.uuid[], ${correlationId}::pg_catalog.uuid) as answer
        `;
        const row = readSingleRow(rows, completeKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingPersonaRunCompleteOutcomes,
        );
        if (outcome === "completed" || outcome === "replayed") {
          return Object.freeze({
            outcome,
            personasKept: readInteger(row.personasKept, 0, countMaximum),
            personasRetired: readInteger(row.personasRetired, 0, countMaximum),
            personasWritten: readInteger(row.personasWritten, 0, countMaximum),
          });
        }
        if (
          row.personasWritten !== null ||
          row.personasKept !== null ||
          row.personasRetired !== null
        ) {
          throw new Error();
        }
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
    async failAutonomousSourcingPersonaRun(
      command: FailAutonomousSourcingPersonaRunCommand,
    ): Promise<FailAutonomousSourcingPersonaRunResult> {
      try {
        const runId = normalizeUuidInput(command.runId);
        const correlationId = normalizeUuidInput(command.correlationId);
        const failureReason = readMember(
          command.failureReason,
          autonomousSourcingPersonaRunFailureReasons,
        );
        if (runId === null || correlationId === null) throw new Error();
        const rows = await execute`
          select answer.outcome
          from private.fail_autonomous_sourcing_persona_run(
            ${runId}::pg_catalog.uuid, ${failureReason}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid) as answer
        `;
        const row = readSingleRow(rows, failKeys);
        return Object.freeze({
          outcome: readMember(
            row.outcome,
            autonomousSourcingPersonaRunFailOutcomes,
          ),
        });
      } catch {
        throw createError();
      }
    },
  });
}
