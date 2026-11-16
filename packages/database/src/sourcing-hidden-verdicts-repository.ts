import { sourcingHiddenVerdicts } from "@provena/application";
import type {
  LoadSourcingRunHiddenVerdictsOutcome,
  SourcingHiddenRequirementVerdict,
  SourcingHiddenVerdict,
  SourcingHiddenVerdictRow,
  SourcingHiddenVerdictsPort,
} from "@provena/application";

/**
 * Adapts `private.load_sourcing_run_hidden_verdicts` to its application port.
 * Every key is checked exactly and every vocabulary is closed, so a database
 * revision this adapter was not written for is refused rather than half-read.
 * Nothing here logs or echoes a row: the explanations are model text.
 */
export type SourcingHiddenVerdictsQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const refusals = ["actor_forbidden", "run_not_found"] as const;
const queryKeys = ["hasNext", "hiddenCount", "outcome", "rowJson"] as const;
const rowKeys = ["personId", "requirements", "resultId"] as const;
const requirementKeys = [
  "explanation",
  "id",
  "label",
  "status",
  "verdict",
] as const;
const maximumRequirements = 200;
const maximumText = 400;

type Row = Record<string, unknown>;

function isRecord(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: unknown, keys: readonly string[]): Row {
  if (!isRecord(value)) throw new TypeError("Invalid verdict row.");
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  )
    throw new TypeError("Invalid verdict fields.");
  return value;
}

function readUuid(value: unknown): string {
  if (typeof value !== "string" || !canonicalUuidPattern.test(value))
    throw new TypeError("Invalid verdict identifier.");
  return value;
}

function readText(value: unknown, nullable: boolean): string | null {
  if (value === null && nullable) return null;
  if (typeof value !== "string" || value.length > maximumText)
    throw new TypeError("Invalid verdict text.");
  return value;
}

function readVerdict(value: unknown): SourcingHiddenVerdict {
  const found = sourcingHiddenVerdicts.find((candidate) => candidate === value);
  if (found === undefined) throw new TypeError("Invalid verdict word.");
  return found;
}

function readRequirement(value: unknown): SourcingHiddenRequirementVerdict {
  const requirement = exactKeys(value, requirementKeys);
  const id = readText(requirement.id, false);
  const status = readText(requirement.status, false);
  if (id === null || status === null)
    throw new TypeError("Invalid verdict requirement.");
  return Object.freeze({
    explanation: readText(requirement.explanation, true),
    id,
    label: readText(requirement.label, true),
    status,
    verdict: readVerdict(requirement.verdict),
  });
}

function readEntry(value: unknown): SourcingHiddenVerdictRow {
  const entry = exactKeys(value, rowKeys);
  if (
    !Array.isArray(entry.requirements) ||
    entry.requirements.length > maximumRequirements
  )
    throw new TypeError("Invalid verdict requirements.");
  return Object.freeze({
    personId: readUuid(entry.personId),
    requirements: Object.freeze(entry.requirements.map(readRequirement)),
    resultId: readUuid(entry.resultId),
  });
}

function readCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new TypeError("Invalid verdict count.");
  return value;
}

function readLoad(value: unknown): LoadSourcingRunHiddenVerdictsOutcome {
  if (!Array.isArray(value) || value.length < 1)
    throw new TypeError("Invalid verdict result.");
  const rows = value.map((entry: unknown) => exactKeys(entry, queryKeys));
  const outcome = rows[0]!.outcome;
  if (outcome === "loaded") {
    if (rows.some((row) => row.outcome !== "loaded"))
      throw new TypeError("Mixed verdict outcomes.");
    const hiddenCount = readCount(rows[0]!.hiddenCount);
    const hasNext = rows[0]!.hasNext;
    if (
      typeof hasNext !== "boolean" ||
      rows.some(
        (row) => row.hiddenCount !== hiddenCount || row.hasNext !== hasNext,
      )
    )
      throw new TypeError("Inconsistent verdict page.");
    const entries = rows.flatMap((row) =>
      row.rowJson === null ? [] : [readEntry(row.rowJson)],
    );
    if (rows.length > 1 && entries.length !== rows.length)
      throw new TypeError("Inconsistent verdict page.");
    return Object.freeze({
      hasNext,
      hiddenCount,
      outcome: "loaded",
      rows: Object.freeze(entries),
    });
  }
  const refusal = refusals.find((candidate) => candidate === outcome);
  if (
    refusal === undefined ||
    rows.length !== 1 ||
    rows[0]!.hiddenCount !== null ||
    rows[0]!.rowJson !== null ||
    rows[0]!.hasNext !== null
  )
    throw new TypeError("Invalid verdict refusal.");
  return Object.freeze({ outcome: refusal });
}

export function createSourcingHiddenVerdictsRepository(
  execute: SourcingHiddenVerdictsQueryExecutor,
  createError: () => Error,
): SourcingHiddenVerdictsPort {
  return {
    loadSourcingRunHiddenVerdicts: async (c) => {
      try {
        return readLoad(
          await execute`select outcome, hidden_count as "hiddenCount",
            row_json as "rowJson", has_next as "hasNext"
            from private.load_sourcing_run_hidden_verdicts(
              ${c.actorMemberId}::uuid, ${c.actorAuthUserId}::uuid,
              ${c.roleId}::uuid, ${c.runId}::uuid,
              ${c.afterResultId}::uuid, ${c.limit}::integer)`,
        );
      } catch {
        throw createError();
      }
    },
  };
}
