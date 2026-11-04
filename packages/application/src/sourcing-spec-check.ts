/**
 * The one check a sourcing spec must pass before a version is written, whoever
 * wrote it: the chat agent's answer (`runSourcingChatTurn`), an analysis
 * suggestion being validated (`validateSourcingAnalysisSuggestions`) and the
 * same suggestion being applied (`applySourcingAnalysisSuggestion`). There is
 * one definition of a legal strategy, so none of them is a privileged writer.
 */

import {
  isSourcingChecklistSpec,
  sourcingChecklistSpecSchema,
  sourcingSearchLegacySpecSchema,
  sourcingCrustSearchSpecSchema,
  type SourcingCrustSearchSpec,
  type SourcingSearchSpec,
} from "@provena/contracts";

import {
  everySourcingSpecCompanyIdKnown,
  fillGroundedSourcingSpecCompanyNames,
  knownSourcingSpecCompanyIds,
  normalizeSourcingChecklistPredicateShape,
  ungroundedSourcingSpecCompanyIds,
  withGroundedSourcingSpecNames,
} from "./sourcing-chat-tools.ts";
import { deriveSafeNarrowing } from "./sourcing-safe-narrowing.ts";
import {
  compileSourcingSearch,
  type CompiledSourcingSearch,
} from "./sourcing-search-compiler.ts";
import type {
  SourcingChatRepairIssue,
  SourcingChatTurnFailureDetail,
  SourcingChatTurnFailureIssue,
} from "./sourcing-chat-turn.ts";

export const maximumFailureDetailIssues = 10;
export const maximumFailureDetailCompanyIds = 20;

/**
 * Reduces a zod `safeParse` failure's issues to their closed-vocabulary code
 * and schema field path, first ten only. Structural rather than importing
 * `zod` -- this package does not depend on it directly, and every zod issue
 * already has exactly this shape.
 */
export function zodIssuesToFailureIssues(
  issues: ReadonlyArray<
    Readonly<{ code: string; path: ReadonlyArray<PropertyKey> }>
  >,
): readonly SourcingChatTurnFailureIssue[] {
  return Object.freeze(
    issues.slice(0, maximumFailureDetailIssues).map((issue) =>
      Object.freeze({
        code: issue.code,
        path:
          issue.path.length === 0
            ? "(root)"
            : issue.path.map((segment) => String(segment)).join("."),
      }),
    ),
  );
}

const maximumRepairIssueMessageLength = 300;

export function zodIssuesToRepairIssues(
  issues: ReadonlyArray<
    Readonly<{
      code: string;
      message: string;
      path: ReadonlyArray<PropertyKey>;
    }>
  >,
): readonly SourcingChatRepairIssue[] {
  return Object.freeze(
    issues.slice(0, maximumFailureDetailIssues).map((issue) =>
      Object.freeze({
        code: issue.code,
        message: issue.message.slice(0, maximumRepairIssueMessageLength),
        path:
          issue.path.length === 0
            ? "(root)"
            : issue.path.map((segment) => String(segment)).join("."),
      }),
    ),
  );
}

type SourcingSpecParseResult =
  | Readonly<{ data: SourcingCrustSearchSpec; ok: true }>
  | Readonly<{
      issues: ReadonlyArray<
        Readonly<{
          code: string;
          message: string;
          path: ReadonlyArray<PropertyKey>;
        }>
      >;
      ok: false;
    }>;

/**
 * Parses a spec against the public union, but reports a failure from the
 * branch the value actually claims to be. A union failure only says
 * `invalid_union` at the root and hides which rule broke, which is exactly
 * what a checklist spec's many `superRefine` rules need named: a spec whose
 * `kind` is `"checklist"` is judged by the checklist schema alone, anything
 * else by the legacy one. A checklist v2 spec fails here: its pool is a query
 * plan this check cannot ground, narrow or compile.
 */
function parseSourcingSpecWithBranchIssues(
  value: unknown,
): SourcingSpecParseResult {
  const parsed = sourcingCrustSearchSpecSchema.safeParse(value);
  if (parsed.success) return Object.freeze({ data: parsed.data, ok: true });
  const claimsChecklist =
    typeof value === "object" &&
    value !== null &&
    (value as Readonly<{ kind?: unknown }>).kind === "checklist";
  const branch = (
    claimsChecklist
      ? sourcingChecklistSpecSchema
      : sourcingSearchLegacySpecSchema
  ).safeParse(value);
  return Object.freeze({
    issues: branch.success ? parsed.error.issues : branch.error.issues,
    ok: false,
  });
}

const compileErrorRepairMessages = Object.freeze({
  empty_filters:
    "The search pool has no condition that narrows it; a checklist search pool needs at least one recall-safe condition such as a title family or a location. Ask one clarifying question instead of returning an empty pool.",
  invalid_as_of_date: "The as-of date was not a valid calendar date.",
  invalid_spec: "The spec could not be compiled into a provider search.",
});

export type SourcingSpecCheck =
  | Readonly<{
      compiled: CompiledSourcingSearch;
      groundedSpec: SourcingCrustSearchSpec;
      ok: true;
    }>
  | Readonly<{
      detail: SourcingChatTurnFailureDetail;
      ok: false;
      repairIssues: readonly SourcingChatRepairIssue[];
    }>;

/**
 * Every check a non-null agent spec must pass before it is persisted, in the
 * order the turn applies them: schema (with the branch's own issues), tool
 * grounding, the re-grounded schema, derived safe narrowing, and compilation.
 * Pure, so the adapter's repair round and the turn's final validation can not
 * drift apart.
 */
export function checkSourcingSpecForSave(
  rawSpec: unknown,
  context: Readonly<{
    baseSpec: SourcingSearchSpec | null;
    clock: Readonly<{ now: () => Date }>;
    grounded: ReadonlyMap<number, string>;
  }>,
): SourcingSpecCheck {
  const { baseSpec, clock, grounded } = context;
  // The model-facing structured-output schema (strict mode) makes every
  // field nullable, so a grounded `companyIds` entry with `values: null` is
  // a legal model answer even though the schema below requires a parallel
  // `values` array. Fill it from this turn's own resolved names (or an id
  // carried over from the base spec) before this first parse, rather than
  // rejecting a spec the grounding checks below would happily accept anyway.
  const parsed = parseSourcingSpecWithBranchIssues(
    fillGroundedSourcingSpecCompanyNames(
      normalizeSourcingChecklistPredicateShape(rawSpec),
      grounded,
      baseSpec,
    ),
  );
  if (!parsed.ok) {
    return Object.freeze({
      detail: Object.freeze({
        issues: zodIssuesToFailureIssues(parsed.issues),
        reason: "spec_schema_invalid" as const,
      }),
      ok: false,
      repairIssues: zodIssuesToRepairIssues(parsed.issues),
    });
  }

  const known = new Set([
    ...knownSourcingSpecCompanyIds(baseSpec),
    ...grounded.keys(),
  ]);
  if (!everySourcingSpecCompanyIdKnown(parsed.data, known)) {
    const companyIds = ungroundedSourcingSpecCompanyIds(parsed.data, known);
    return Object.freeze({
      detail: Object.freeze({
        companyIds,
        reason: "spec_company_ungrounded" as const,
      }),
      ok: false,
      repairIssues: Object.freeze([
        Object.freeze({
          code: "company_ungrounded",
          message: `Company ids ${companyIds.slice(0, maximumFailureDetailCompanyIds).join(", ")} were not returned by a lookup in this turn and are not in the current spec. Remove them and describe the company in a judgement criterion, or ask one question.`,
          path: "companyIds",
        }),
      ]),
    });
  }

  // Two distinct ids can share one canonical name (the provider answers
  // several companies called "Ramp" at full confidence), so the rewritten
  // spec is re-validated rather than trusted to still hold the uniqueness
  // rules the model's own text satisfied.
  const regrounded = parseSourcingSpecWithBranchIssues(
    withGroundedSourcingSpecNames(parsed.data, grounded),
  );
  if (!regrounded.ok) {
    return Object.freeze({
      detail: Object.freeze({
        issues: zodIssuesToFailureIssues(regrounded.issues),
        reason: "spec_regrounded_invalid" as const,
      }),
      ok: false,
      repairIssues: zodIssuesToRepairIssues(regrounded.issues),
    });
  }
  // S4 (PRO-304), T5 (PRO-312): the model never authors safe narrowing
  // itself -- its own structured-output schema has no `derived` property at
  // all -- so this recomputes the checklist's derived pool filters
  // (`current_role_tenure_months` from the tenure requirements,
  // `years_of_experience` from an `estimated_age` ceiling) fresh from the
  // requirements the grounded spec now carries, before the spec is ever
  // compiled or persisted. A legacy spec has no requirements to derive from
  // and passes through unchanged.
  const groundedSpec = isSourcingChecklistSpec(regrounded.data)
    ? deriveSafeNarrowing(regrounded.data)
    : regrounded.data;

  // A version that cannot run is never persisted: any compile error,
  // including an all-excluded or otherwise empty filter set, is the same
  // terminal output-invalid code a schema violation would be.
  const compiled = compileSourcingSearch(groundedSpec, {
    asOfDateUtc: clock.now().toISOString().slice(0, 10),
  });
  if (!compiled.ok) {
    return Object.freeze({
      detail: Object.freeze({
        issues: Object.freeze([
          Object.freeze({
            code: compiled.error.code,
            path: compiled.error.path,
          }),
        ]),
        reason: "spec_compile_failed" as const,
      }),
      ok: false,
      repairIssues: Object.freeze([
        Object.freeze({
          code: compiled.error.code,
          message: compileErrorRepairMessages[compiled.error.code],
          path: compiled.error.path,
        }),
      ]),
    });
  }
  return Object.freeze({
    compiled: compiled.value,
    groundedSpec,
    ok: true,
  });
}
