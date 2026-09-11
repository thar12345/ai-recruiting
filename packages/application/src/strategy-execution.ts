import {
  parseStrategyCrustdataContractPair,
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
  type StrategyContentV1,
  type StrategyContentV2,
  type StrategyContentV3,
  type StrategyFiltersV1,
  type StrategyFiltersV2,
  type StrategyFiltersV3,
} from "@provena/contracts";
import { normalizeStrategyContentForFiltersSchemaVersion } from "@provena/domain";

import {
  compileStrategyCrustdataFilters,
  type CompiledStrategyCrustdataFilters,
  type StrategyCrustdataCompilerError,
} from "./strategy-crustdata-compiler.ts";
import {
  parseStrategyCrustCapabilityContextV1,
  type StrategyCrustCapabilityContextV1,
  type StrategyCrustdataValueCheckFieldV1,
} from "./strategy-capability-context.ts";

export type SupportedStrategyContent =
  StrategyContentV1 | StrategyContentV2 | StrategyContentV3;

export type CompileAndValidateStrategyAfterStateCommand = Readonly<{
  asOfDateUtc: string;
  content: unknown;
  filtersSchemaVersion: number;
  mappingContractId: string;
}>;

export type CompileAndValidateStrategyAfterStateResult =
  | Readonly<{
      compiled: CompiledStrategyCrustdataFilters;
      content: SupportedStrategyContent;
      ok: true;
    }>
  | Readonly<{
      error: Readonly<{
        code:
          | StrategyCrustdataCompilerError["code"]
          | "strategy_content_invalid"
          | "unsupported_strategy_contract_pair";
        field: string | null;
        filterId: string | null;
        path: string | null;
      }>;
      ok: false;
    }>;

function afterStateError(
  code: Extract<
    CompileAndValidateStrategyAfterStateResult,
    { ok: false }
  >["error"]["code"],
  details: Readonly<{
    field?: string | null;
    filterId?: string | null;
    path?: string | null;
  }> = {},
): CompileAndValidateStrategyAfterStateResult & { ok: false } {
  return Object.freeze({
    error: Object.freeze({
      code,
      field: details.field ?? null,
      filterId: details.filterId ?? null,
      path: details.path ?? null,
    }),
    ok: false as const,
  });
}

/**
 * The single static execution policy shared by every Strategy writer, approval
 * and readiness path. It has no clock, account, database or provider effects.
 */
export async function compileAndValidateStrategyAfterState(
  command: CompileAndValidateStrategyAfterStateCommand,
): Promise<CompileAndValidateStrategyAfterStateResult> {
  const pair = parseStrategyCrustdataContractPair({
    filtersSchemaVersion: command.filtersSchemaVersion,
    mappingContractId: command.mappingContractId,
  });
  if (pair === null) {
    return afterStateError("unsupported_strategy_contract_pair", {
      path: "mappingContractId",
    });
  }
  const normalized = normalizeStrategyContentForFiltersSchemaVersion(
    command.content,
    pair.filtersSchemaVersion,
  );
  if (!normalized.ok) {
    return afterStateError("strategy_content_invalid", {
      path: normalized.error.path,
    });
  }
  const compiled = await compileStrategyCrustdataFilters({
    asOfDateUtc: command.asOfDateUtc,
    filters: normalized.value.filters,
    mappingContractId: pair.mappingContractId,
  });
  if (!compiled.ok) return Object.freeze(compiled);
  return Object.freeze({
    compiled: compiled.value,
    content: normalized.value,
    ok: true as const,
  });
}

export type StrategyIndexedValueCheck = Readonly<{
  field: StrategyCrustdataValueCheckFieldV1;
  filterId: string;
  requestedValue: string;
  status: "exact" | "mismatch" | "unverified";
  suggestions: readonly string[];
}>;

export type StrategyExecutionBlocker = Readonly<{
  code:
    | "account_denied"
    | "account_not_configured"
    | "account_stale"
    | "account_unavailable"
    | "indexed_value_mismatch"
    | "invalid_strategy"
    | "strategy_requires_compatibility_review"
    | "unsupported_strategy_contract_pair";
  field: string | null;
  filterId: string | null;
  path: string | null;
  requestedValue: string | null;
  suggestions: readonly string[];
}>;

export type StrategyExecutionReadiness =
  | Readonly<{
      blockers: readonly StrategyExecutionBlocker[];
      exactVersionId: string;
      outcome: "account_unavailable" | "repair_required";
      expectedMissingCandidateEvidence: readonly string[];
    }>
  | Readonly<{
      checks: readonly StrategyIndexedValueCheck[];
      exactVersionId: string;
      expectedMissingCandidateEvidence: readonly string[];
      outcome: "value_check_required";
    }>
  | Readonly<{
      compiled: CompiledStrategyCrustdataFilters;
      exactVersionId: string;
      expectedMissingCandidateEvidence: readonly string[];
      outcome: "supported";
    }>
  | Readonly<{
      exactVersionId: string | null;
      outcome:
        | "activation_required"
        | "strategy_missing"
        | "unapproved"
        | "upstream_stale";
    }>;

export type AssessStrategyExecutionReadinessCommand = Readonly<{
  accountContext: unknown;
  approved: boolean;
  asOfDateUtc: string;
  content: unknown;
  exactVersionId: string | null;
  filtersSchemaVersion: number | null;
  indexedValueChecks: readonly StrategyIndexedValueCheck[];
  mappingContractId: string | null;
  roleActive: boolean;
  upstreamCurrent: boolean;
}>;

type FilterValue = Readonly<{
  field: StrategyCrustdataValueCheckFieldV1;
  filterId: string;
  value: string;
}>;

function collectFilterValues(
  filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3,
): readonly FilterValue[] {
  const result: FilterValue[] = [];
  const visit = (node: unknown): void => {
    if (typeof node !== "object" || node === null || Array.isArray(node))
      return;
    const value = node as Record<string, unknown>;
    if (Array.isArray(value.children)) value.children.forEach(visit);
    if (value.predicate !== undefined) visit(value.predicate);
    if (typeof value.id !== "string" || typeof value.field !== "string") return;
    // Phrase/all-words/negation queries are free text, not whole indexed
    // labels. Autocomplete cannot prove their vocabulary exhaustively.
    if (value.kind === "set" && Array.isArray(value.values)) {
      for (const item of value.values) {
        if (typeof item === "string") {
          result.push({
            field: value.field as StrategyCrustdataValueCheckFieldV1,
            filterId: value.id,
            value: item,
          });
        }
      }
    }
  };
  visit(filters.root);
  filters.hardConstraints.forEach(visit);
  return Object.freeze(result);
}

function missingEvidence(
  context: StrategyCrustCapabilityContextV1,
): readonly string[] {
  const selected = new Set<string>(context.search.selectedResponseFields);
  return Object.freeze(
    context.responseEvidence
      .filter(
        (entry) =>
          selected.has(entry.field) && entry.availability !== "enabled",
      )
      .map((entry) => entry.field),
  );
}

function blocker(
  code: StrategyExecutionBlocker["code"],
  details: Partial<Omit<StrategyExecutionBlocker, "code">> = {},
): StrategyExecutionBlocker {
  return Object.freeze({
    code,
    field: details.field ?? null,
    filterId: details.filterId ?? null,
    path: details.path ?? null,
    requestedValue: details.requestedValue ?? null,
    suggestions: Object.freeze([...(details.suggestions ?? [])]),
  });
}

function accountBlocker(
  status: StrategyCrustCapabilityContextV1["search"]["status"],
): StrategyExecutionBlocker {
  const code = {
    available: "account_unavailable",
    denied: "account_denied",
    not_configured: "account_not_configured",
    stale: "account_stale",
    unavailable: "account_unavailable",
  } as const;
  return blocker(code[status]);
}

function checkedIndexedValues(
  content: SupportedStrategyContent,
  context: StrategyCrustCapabilityContextV1,
  checks: readonly StrategyIndexedValueCheck[],
): Readonly<{
  mismatch: readonly StrategyExecutionBlocker[];
  pending: readonly StrategyIndexedValueCheck[];
}> {
  const support = new Map(
    context.valueCheckSupport.map((entry) => [entry.field, entry.support]),
  );
  const exact = new Map(
    checks.map((entry) => [
      `${entry.filterId}\u0000${entry.field}\u0000${entry.requestedValue}`,
      entry,
    ]),
  );
  const mismatch: StrategyExecutionBlocker[] = [];
  const pending: StrategyIndexedValueCheck[] = [];
  for (const item of collectFilterValues(content.filters)) {
    if (support.get(item.field) !== "documented") continue;
    const identity = `${item.filterId}\u0000${item.field}\u0000${item.value}`;
    const result = exact.get(identity);
    if (result?.status === "exact") continue;
    if (result?.status === "mismatch") {
      mismatch.push(
        blocker("indexed_value_mismatch", {
          field: item.field,
          filterId: item.filterId,
          requestedValue: item.value,
          suggestions: result.suggestions,
        }),
      );
      continue;
    }
    pending.push(
      Object.freeze({
        field: item.field,
        filterId: item.filterId,
        requestedValue: item.value,
        status: "unverified" as const,
        suggestions: Object.freeze([]),
      }),
    );
  }
  return Object.freeze({
    mismatch: Object.freeze(mismatch),
    pending: Object.freeze(pending),
  });
}

/** Assess the exact reviewed snapshot without estimating a candidate pool. */
export async function assessStrategyExecutionReadiness(
  command: AssessStrategyExecutionReadinessCommand,
): Promise<StrategyExecutionReadiness> {
  if (command.exactVersionId === null || command.content === null) {
    return Object.freeze({ exactVersionId: null, outcome: "strategy_missing" });
  }
  if (!command.upstreamCurrent) {
    return Object.freeze({
      exactVersionId: command.exactVersionId,
      outcome: "upstream_stale",
    });
  }
  if (!command.approved) {
    return Object.freeze({
      exactVersionId: command.exactVersionId,
      outcome: "unapproved",
    });
  }
  if (!command.roleActive) {
    return Object.freeze({
      exactVersionId: command.exactVersionId,
      outcome: "activation_required",
    });
  }
  // Approved V1 and V2 Strategies stay readable but must pass the visible
  // compatibility review before they can execute on the V3 contract.
  if (
    (command.filtersSchemaVersion === 1 &&
      command.mappingContractId === strategyCrustdataMappingContractId) ||
    (command.filtersSchemaVersion === 2 &&
      command.mappingContractId === strategyCrustdataMappingContractIdV2)
  ) {
    return Object.freeze({
      blockers: Object.freeze([
        blocker("strategy_requires_compatibility_review", {
          field: "filters",
          path: "content.filters",
        }),
      ]),
      exactVersionId: command.exactVersionId,
      expectedMissingCandidateEvidence: Object.freeze([]),
      outcome: "repair_required" as const,
    });
  }
  if (
    command.filtersSchemaVersion !== 3 ||
    command.mappingContractId !== strategyCrustdataMappingContractIdV3
  ) {
    return Object.freeze({
      blockers: Object.freeze([
        blocker("unsupported_strategy_contract_pair", {
          field: "filters",
          path: "mappingContractId",
        }),
      ]),
      exactVersionId: command.exactVersionId,
      expectedMissingCandidateEvidence: Object.freeze([]),
      outcome: "repair_required" as const,
    });
  }
  const compiled = await compileAndValidateStrategyAfterState({
    asOfDateUtc: command.asOfDateUtc,
    content: command.content,
    filtersSchemaVersion: command.filtersSchemaVersion ?? 0,
    mappingContractId: command.mappingContractId ?? "",
  });
  if (!compiled.ok) {
    return Object.freeze({
      blockers: Object.freeze([
        blocker(
          compiled.error.code === "strategy_requires_compatibility_review"
            ? "strategy_requires_compatibility_review"
            : compiled.error.code === "unsupported_strategy_contract_pair"
              ? "unsupported_strategy_contract_pair"
              : "invalid_strategy",
          compiled.error,
        ),
      ]),
      exactVersionId: command.exactVersionId,
      expectedMissingCandidateEvidence: Object.freeze([]),
      outcome: "repair_required" as const,
    });
  }
  const context = parseStrategyCrustCapabilityContextV1(command.accountContext);
  if (context === null) {
    return Object.freeze({
      blockers: Object.freeze([blocker("account_unavailable")]),
      exactVersionId: command.exactVersionId,
      expectedMissingCandidateEvidence: Object.freeze([]),
      outcome: "account_unavailable" as const,
    });
  }
  const expectedMissingCandidateEvidence = missingEvidence(context);
  if (context.search.status !== "available") {
    return Object.freeze({
      blockers: Object.freeze([accountBlocker(context.search.status)]),
      exactVersionId: command.exactVersionId,
      expectedMissingCandidateEvidence,
      outcome: "account_unavailable" as const,
    });
  }
  const values = checkedIndexedValues(
    compiled.content,
    context,
    command.indexedValueChecks,
  );
  if (values.mismatch.length > 0) {
    return Object.freeze({
      blockers: values.mismatch,
      exactVersionId: command.exactVersionId,
      expectedMissingCandidateEvidence,
      outcome: "repair_required" as const,
    });
  }
  if (values.pending.length > 0) {
    return Object.freeze({
      checks: values.pending,
      exactVersionId: command.exactVersionId,
      expectedMissingCandidateEvidence,
      outcome: "value_check_required" as const,
    });
  }
  return Object.freeze({
    compiled: compiled.compiled,
    exactVersionId: command.exactVersionId,
    expectedMissingCandidateEvidence,
    outcome: "supported" as const,
  });
}

export const currentStrategyExecutionContract = Object.freeze({
  filtersSchemaVersion: 3 as const,
  mappingContractId: strategyCrustdataMappingContractIdV3,
});

/** The last contract before V3; approved V2 Strategies need a compatibility review. */
export const previousStrategyExecutionContract = Object.freeze({
  filtersSchemaVersion: 2 as const,
  mappingContractId: strategyCrustdataMappingContractIdV2,
});

export const historicalStrategyExecutionContract = Object.freeze({
  filtersSchemaVersion: 1 as const,
  mappingContractId: strategyCrustdataMappingContractId,
});
