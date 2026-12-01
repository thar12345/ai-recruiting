import type {
  AutonomousSourcingActor,
  AutonomousSourcingCurrentPolicy,
  AutonomousSourcingPolicyOrigin,
  AutonomousSourcingPolicyPort,
} from "@provena/application";
import {
  autonomousSourcingPolicySettingKeys,
  checkAutonomousSourcingPolicySettings,
  parseMarketSignalRulesDocument,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readInteger,
  readMember,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
} from "./triage-repository-values.ts";

export type AutonomousSourcingPolicyQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const rowKeys = ["outcome", "policyJson"] as const;
const policyKeys = [
  "policyVersionId",
  "versionNumber",
  "origin",
  "changedAt",
  "reason",
  "settings",
] as const;
const origins = [
  "migration",
  "operator",
] as const satisfies readonly AutonomousSourcingPolicyOrigin[];

const rulesKey = "market_signal_rules_json";

/** The same limit as the table's `change_reason` check, which counts characters. */
const maximumReasonCharacters = 1000;

function fail(): never {
  throw new Error("Invalid autonomous sourcing policy database result.");
}

/**
 * Code points, as the database counts characters: `String.length` counts UTF-16 units and would
 * refuse a reason of 1000 emoji the table accepts.
 */
function codePointCount(text: string): number {
  return [...text].length;
}

function readReason(
  value: unknown,
  origin: AutonomousSourcingPolicyOrigin,
): string | null {
  // The seeded version has no reason and an operator's version always has one.
  if (origin === "migration") {
    if (value !== null) fail();
    return null;
  }
  // The table's check strips spaces only (btrim), so a newline, tab or no-break space at either end is valid.
  if (
    typeof value !== "string" ||
    value === "" ||
    value.startsWith(" ") ||
    value.endsWith(" ") ||
    codePointCount(value) > maximumReasonCharacters
  ) {
    fail();
  }
  return value;
}

/**
 * The settings document's keys are exactly the catalogue's, and the document holds every limit and
 * rule between settings the database's validator holds: a document outside them is not a version the
 * operator doors could have written, so it is refused rather than shown as the settings in force.
 */
function readSettings(value: unknown): {
  settings: Readonly<Record<string, number>>;
  switchSettings: Readonly<Record<string, boolean>>;
  dateSettings: Readonly<Record<string, string | null>>;
  rules: AutonomousSourcingCurrentPolicy["marketSignalRules"];
} {
  const record = readRecord(value, autonomousSourcingPolicySettingKeys);
  if (
    checkAutonomousSourcingPolicySettings(record, { complete: true }).length > 0
  ) {
    fail();
  }
  let rules: AutonomousSourcingCurrentPolicy["marketSignalRules"] | null = null;
  const settings: Record<string, number> = {};
  const switchSettings: Record<string, boolean> = {};
  const dateSettings: Record<string, string | null> = {};
  // The catalogue check above has held every value to its kind, so the type of a value names it.
  for (const key of autonomousSourcingPolicySettingKeys) {
    const entry = record[key];
    if (key === rulesKey) {
      rules = parseMarketSignalRulesDocument(entry);
    } else if (typeof entry === "number") {
      settings[key] = readInteger(entry, 0);
    } else if (typeof entry === "boolean") {
      switchSettings[key] = entry;
    } else if (entry === null || typeof entry === "string") {
      dateSettings[key] = entry;
    } else {
      fail();
    }
  }
  if (rules === null) fail();
  return {
    dateSettings: Object.freeze(dateSettings),
    rules,
    settings: Object.freeze(settings),
    switchSettings: Object.freeze(switchSettings),
  };
}

function readPolicy(value: unknown): AutonomousSourcingCurrentPolicy {
  const record = readRecord(value, policyKeys);
  const origin = readMember(record.origin, origins);
  const { dateSettings, rules, settings, switchSettings } = readSettings(
    record.settings,
  );
  return Object.freeze({
    changedAt: new Date(readTimestampText(record.changedAt)),
    dateSettings,
    marketSignalRules: rules,
    origin,
    policyVersionId: readUuid(record.policyVersionId),
    reason: readReason(record.reason, origin),
    settings,
    switchSettings,
    versionNumber: readInteger(record.versionNumber, 1, 2_147_483_647),
  });
}

export function createAutonomousSourcingPolicyRepository(
  execute: AutonomousSourcingPolicyQueryExecutor,
  createError: () => Error,
): AutonomousSourcingPolicyPort {
  return Object.freeze({
    async loadAutonomousSourcingPolicy(actor: AutonomousSourcingActor) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        if (memberId === null || authUserId === null) throw new Error();
        const rows = await execute`
          select loaded.outcome, loaded.policy_json as "policyJson"
          from private.load_autonomous_sourcing_policy(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, rowKeys);
        if (row.outcome === "actor_forbidden") {
          if (row.policyJson !== null) throw new Error();
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          policy: readPolicy(row.policyJson),
        });
      } catch {
        throw createError();
      }
    },
  });
}
