import type {
  MarketOpennessForFunctionPortResult,
  MarketOpennessForPeoplePortResult,
  MarketOpennessMemberPort,
  MarketOpennessWorkerPort,
  TalentIntelligenceActor,
} from "@provena/application";
import {
  isTalentFunctionKey,
  marketSignalDataRuleKinds,
  marketSignalFunctionKeys,
  marketSignalFunctionKinds,
  marketSignalFunctionRequiredKinds,
  marketSignalKinds,
  marketSignalOrigins,
  marketSignalStrengths,
  parseMarketSignalRules,
  type MarketOpennessCompanyInput,
  type MarketOpennessFigures,
  type MarketOpennessPersonInput,
  type MarketOpennessSignalInput,
  type MarketSignalFunctionKey,
  type MarketSignalRules,
  type TalentFunctionKey,
} from "@provena/domain";

import {
  isRecord,
  normalizeUuidInput,
  readInteger,
  readMember,
  readNullableMember,
  readRecord,
  readSingleRow,
  readString,
  readUuid,
} from "../triage-repository-values.ts";

export type MarketOpennessQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * The doors return the stored state of each company asked about and the live signals that count for the team
 * asked, and every reader here refuses what the door could not have produced: an extra or missing key, a
 * company or person out of the order asked, a signal for another team, a function on a kind that has none,
 * an origin that disagrees with the kind, a policy version without rules, rules that are not the rules in
 * force. The limits are what the columns can hold, so a row the database wrote is never refused for being
 * larger than the adapter expected: the evidence of a data signal is any object, and a value that is not a
 * scalar leaves the figures unread, which the domain reads as no figures and no sentence. Nothing here logs
 * or echoes a row, and a person's answer is personal data.
 */

function fail(): never {
  throw new Error("Invalid market openness database result.");
}

const maximumInt4 = 2_147_483_647;
const maximumNewsPageCharacters = 2048;
const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/u;

const functionRowKeys = [
  "outcome",
  "asOf",
  "companiesJson",
  "rulesJson",
] as const;
const personRowKeys = ["outcome", "asOf", "peopleJson", "rulesJson"] as const;
const untrackedKeys = ["marketCompanyId", "state"] as const;
const staleKeys = ["marketCompanyId", "state", "scoredOn"] as const;
const currentKeys = [
  "marketCompanyId",
  "state",
  "scoredOn",
  "companyScore",
  "policyVersionId",
  "signals",
] as const;
const signalKeys = [
  "signalId",
  "kind",
  "functionKey",
  "strength",
  "origin",
  "occurredOn",
  "evidence",
  "detail",
  "sourceUrl",
  "publisher",
] as const;
const noEmployerKeys = ["personId", "employment"] as const;
const trackedKeys = [
  "personId",
  "employment",
  "marketCompanyId",
  "functionKey",
  "company",
] as const;

function readDay(value: unknown): string {
  const text = readString(value);
  const parts = dayPattern.exec(text);
  if (parts === null) fail();
  const [year, month, day] = [
    Number(parts[1]),
    Number(parts[2]),
    Number(parts[3]),
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    fail();
  }
  return text;
}

/**
 * The stored evidence of a data signal as scalars. A document with a nested value or a boolean is a
 * shape no rule writes: it reads as no figures at all, so the domain gives no sentence for it.
 */
function readEvidence(value: unknown): MarketOpennessFigures {
  if (!isRecord(value)) fail();
  const figures: Record<string, number | string | null> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (
      entry !== null &&
      typeof entry !== "string" &&
      !(typeof entry === "number" && Number.isFinite(entry))
    ) {
      return Object.freeze({});
    }
    figures[key] = entry;
  }
  return Object.freeze(figures);
}

function readSignal(
  value: unknown,
  team: MarketSignalFunctionKey | null,
): MarketOpennessSignalInput {
  const record = readRecord(value, signalKeys);
  const kind = readMember(record.kind, marketSignalKinds);
  const functionKey = readNullableMember(
    record.functionKey,
    marketSignalFunctionKeys,
  );
  const isFunctionKind = (
    marketSignalFunctionKinds as readonly string[]
  ).includes(kind);
  const isRequired = (
    marketSignalFunctionRequiredKinds as readonly string[]
  ).includes(kind);
  if (
    (functionKey !== null && !isFunctionKind) ||
    (isRequired && functionKey === null)
  ) {
    fail();
  }
  if (functionKey !== null && functionKey !== team) fail();
  const origin = readMember(record.origin, marketSignalOrigins);
  const isData = (marketSignalDataRuleKinds as readonly string[]).includes(
    kind,
  );
  if ((origin === "data_rule") !== isData) fail();
  const common = {
    functionKey,
    kind,
    occurredOn: readDay(record.occurredOn),
    origin,
    signalId: readUuid(record.signalId),
    strength: readMember(record.strength, marketSignalStrengths),
  };
  if (isData) {
    if (
      record.detail !== null ||
      record.sourceUrl !== null ||
      record.publisher !== null
    ) {
      fail();
    }
    return Object.freeze({
      ...common,
      detail: null,
      evidence: readEvidence(record.evidence),
      publisher: null,
      sourceUrl: null,
    });
  }
  if (record.evidence !== null) fail();
  const sourceUrl = readString(record.sourceUrl);
  if (
    !sourceUrl.startsWith("https://") ||
    [...sourceUrl].length > maximumNewsPageCharacters
  ) {
    fail();
  }
  return Object.freeze({
    ...common,
    detail: record.detail === null ? null : readString(record.detail),
    evidence: null,
    publisher: record.publisher === null ? null : readString(record.publisher),
    sourceUrl,
  });
}

/** One company entry. `team` is the function the signals were selected for, null for none or `other`. */
function readCompany(
  value: unknown,
  team: MarketSignalFunctionKey | null,
): MarketOpennessCompanyInput {
  if (!isRecord(value)) fail();
  switch (value.state) {
    case "unscored":
    case "untracked": {
      const record = readRecord(value, untrackedKeys);
      return Object.freeze({
        marketCompanyId: readUuid(record.marketCompanyId),
        state: value.state,
      });
    }
    case "stale": {
      const record = readRecord(value, staleKeys);
      return Object.freeze({
        marketCompanyId: readUuid(record.marketCompanyId),
        scoredOn: readDay(record.scoredOn),
        state: "stale" as const,
      });
    }
    case "current": {
      const record = readRecord(value, currentKeys);
      if (!Array.isArray(record.signals)) fail();
      return Object.freeze({
        companyScore: readInteger(record.companyScore, 0, maximumInt4),
        marketCompanyId: readUuid(record.marketCompanyId),
        policyVersionId: readUuid(record.policyVersionId),
        scoredOn: readDay(record.scoredOn),
        signals: Object.freeze(
          record.signals.map((signal) => readSignal(signal, team)),
        ),
        state: "current" as const,
      });
    }
    default:
      return fail();
  }
}

/** The rules of exactly the policy versions the current companies named, each as the domain parses them. */
function readRules(
  value: unknown,
  companies: readonly MarketOpennessCompanyInput[],
): ReadonlyMap<string, MarketSignalRules> {
  if (!isRecord(value)) fail();
  const named = new Set(
    companies.flatMap((company) =>
      company.state === "current" ? [company.policyVersionId] : [],
    ),
  );
  const keys = Object.keys(value);
  if (keys.length !== named.size) fail();
  const rules = new Map<string, MarketSignalRules>();
  for (const key of keys) {
    if (!named.has(readUuid(key))) fail();
    const parsed = parseMarketSignalRules(value[key]);
    if (parsed === null) fail();
    rules.set(key, parsed);
  }
  return rules;
}

function readDocumentArray(
  value: unknown,
  asked: readonly string[],
): readonly unknown[] {
  if (!Array.isArray(value) || value.length !== asked.length) fail();
  return value;
}

function teamOf(
  functionKey: TalentFunctionKey | null,
): MarketSignalFunctionKey | null {
  return functionKey === null || functionKey === "other" ? null : functionKey;
}

function readFunctionRow(
  rows: unknown,
  asked: readonly string[],
  functionKey: TalentFunctionKey | null,
): MarketOpennessForFunctionPortResult {
  const row = readSingleRow(rows, functionRowKeys);
  if (row.outcome === "invalid_request") {
    if (
      row.asOf !== null ||
      row.companiesJson !== null ||
      row.rulesJson !== null
    ) {
      fail();
    }
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  if (row.outcome !== "loaded") fail();
  const team = teamOf(functionKey) as MarketSignalFunctionKey | null;
  const companies = readDocumentArray(row.companiesJson, asked).map(
    (entry, index) => {
      const company = readCompany(entry, team);
      if (company.marketCompanyId !== asked[index]) fail();
      return company;
    },
  );
  return Object.freeze({
    asOf: readDay(row.asOf),
    companies: Object.freeze(companies),
    outcome: "loaded" as const,
    rulesByPolicyVersion: readRules(row.rulesJson, companies),
  });
}

function readPerson(value: unknown): MarketOpennessPersonInput {
  if (!isRecord(value)) fail();
  switch (value.employment) {
    case "no_facts":
    case "no_current_employer":
    case "untracked": {
      const record = readRecord(value, noEmployerKeys);
      return Object.freeze({
        employment: value.employment,
        personId: readUuid(record.personId),
      });
    }
    case "tracked": {
      const record = readRecord(value, trackedKeys);
      if (!isTalentFunctionKey(record.functionKey)) fail();
      const functionKey = record.functionKey;
      const company = readCompany(record.company, teamOf(functionKey));
      const marketCompanyId = readUuid(record.marketCompanyId);
      if (company.marketCompanyId !== marketCompanyId) fail();
      return Object.freeze({
        company,
        employment: "tracked" as const,
        functionKey,
        marketCompanyId,
        personId: readUuid(record.personId),
      });
    }
    default:
      return fail();
  }
}

function readPersonRow(
  rows: unknown,
  asked: readonly string[],
): MarketOpennessForPeoplePortResult {
  const row = readSingleRow(rows, personRowKeys);
  if (row.outcome === "invalid_request") {
    if (
      row.asOf !== null ||
      row.peopleJson !== null ||
      row.rulesJson !== null
    ) {
      fail();
    }
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  if (row.outcome !== "loaded") fail();
  const people = readDocumentArray(row.peopleJson, asked).map(
    (entry, index) => {
      const person = readPerson(entry);
      if (person.personId !== asked[index]) fail();
      return person;
    },
  );
  return Object.freeze({
    asOf: readDay(row.asOf),
    outcome: "loaded" as const,
    people: Object.freeze(people),
    rulesByPolicyVersion: readRules(
      row.rulesJson,
      people.flatMap((person) =>
        person.employment === "tracked" ? [person.company] : [],
      ),
    ),
  });
}

function normalizeIds(ids: readonly string[]): string[] {
  return ids.map((id) => {
    const normalized = normalizeUuidInput(id);
    if (normalized === null) throw new Error();
    return normalized;
  });
}

function normalizeFunctionKey(value: unknown): TalentFunctionKey | null {
  if (value === null) return null;
  if (!isTalentFunctionKey(value)) throw new Error();
  return value;
}

export function createMarketOpennessRepository(
  execute: MarketOpennessQueryExecutor,
  createError: () => Error,
): MarketOpennessWorkerPort & MarketOpennessMemberPort {
  return Object.freeze({
    async readMarketOpennessForFunction(
      marketCompanyIds: readonly string[],
      functionKey: TalentFunctionKey | null,
    ) {
      try {
        const ids = normalizeIds(marketCompanyIds);
        const team = normalizeFunctionKey(functionKey);
        const rows = await execute`
          select loaded.outcome,
            pg_catalog.to_char(loaded.as_of, 'YYYY-MM-DD') as "asOf",
            loaded.companies_json as "companiesJson", loaded.rules_json as "rulesJson"
          from private.load_market_openness_for_function(
            ${ids}::pg_catalog.uuid[], ${team}::pg_catalog.text) as loaded
        `;
        return readFunctionRow(rows, ids, team);
      } catch {
        throw createError();
      }
    },

    async readMarketOpennessForPeople(personIds: readonly string[]) {
      try {
        const ids = normalizeIds(personIds);
        const rows = await execute`
          select loaded.outcome,
            pg_catalog.to_char(loaded.as_of, 'YYYY-MM-DD') as "asOf",
            loaded.people_json as "peopleJson", loaded.rules_json as "rulesJson"
          from private.load_market_openness_for_person(
            ${ids}::pg_catalog.uuid[]) as loaded
        `;
        return readPersonRow(rows, ids);
      } catch {
        throw createError();
      }
    },

    async readMarketOpennessForFunctionForMember(
      actor: TalentIntelligenceActor,
      marketCompanyIds: readonly string[],
      functionKey: TalentFunctionKey | null,
    ) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        if (memberId === null || authUserId === null) throw new Error();
        const ids = normalizeIds(marketCompanyIds);
        const team = normalizeFunctionKey(functionKey);
        const rows = await execute`
          select loaded.outcome,
            pg_catalog.to_char(loaded.as_of, 'YYYY-MM-DD') as "asOf",
            loaded.companies_json as "companiesJson", loaded.rules_json as "rulesJson"
          from private.load_market_openness_for_function_for_member(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${ids}::pg_catalog.uuid[], ${team}::pg_catalog.text) as loaded
        `;
        const row = readSingleRow(rows, functionRowKeys);
        if (row.outcome === "actor_forbidden") {
          if (
            row.asOf !== null ||
            row.companiesJson !== null ||
            row.rulesJson !== null
          ) {
            fail();
          }
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        return readFunctionRow(rows, ids, team);
      } catch {
        throw createError();
      }
    },
  });
}
