/**
 * PRO-467. The optional AI analysis of a sourcing strategy before approval.
 *
 * An analysis answers with a verdict and up to five suggestions, each a change
 * to the strategy expressed as data (`SourcingStrategyAnalysisChange`), never a
 * replacement spec. This module owns the three things done with a change:
 *
 * - `applySourcingAnalysisChange` patches a spec deterministically and refuses,
 *   by name, when the spec no longer has what the change assumes.
 * - `checkSourcingAnalysisChange` and `checkSourcingAnalysisSuggestions` run the
 *   patch and then the same schema, grounding, safe-narrowing and compile check
 *   a chat turn's spec passes (`checkSourcingSpecForSave`). The worker uses them
 *   to keep only suggestions that apply to the version it analyzed; the Apply
 *   command uses them again on whichever version is current when the Member
 *   presses Apply.
 * - `applySourcingAnalysisSuggestion` is that command. It needs no model call.
 *
 * Applying saves an ordinary `human_edit` version through the database door, so
 * versioning, approval withdrawal and the compare-and-swap are the edit door's,
 * and a suggestion that no longer fits is refused with nothing written.
 */

import {
  isSourcingChecklistSpec,
  sourcingSearchCriterionKey,
  sourcingStrategyAnalysisModelSuggestionSchema,
  type SourcingChecklistFilter,
  type SourcingChecklistSpec,
  type SourcingCrustSearchSpec,
  type SourcingSearchCriterion,
  type SourcingSearchSpec,
  type SourcingStrategyAnalysisChange,
  type SourcingStrategyAnalysisFacts,
  type SourcingStrategyAnalysisModelSuggestion,
  type SourcingStrategyAnalysisRawSuggestion,
  type SourcingStrategyAnalysisRecordSuggestion,
  type SourcingStrategyAnalysisStoredSuggestion,
  type SourcingStrategyAnalysisSuggestionKind,
  type SourcingChatTurnEstimate,
} from "@provena/contracts";

import type { SourcingChatRepairIssue } from "./sourcing-chat-turn.ts";
import {
  fillGroundedSourcingSpecCompanyNames,
  normalizeSourcingChecklistPredicateShape,
} from "./sourcing-chat-tools.ts";
import {
  checkSourcingSpecForSave,
  zodIssuesToRepairIssues,
} from "./sourcing-spec-check.ts";
import {
  loadSourcingWorkspace,
  removeSourcingSearchChip,
  renderSourcingStrategyText,
  workspaceConflict,
  workspaceForbidden,
  workspaceInvalidSpec,
  workspaceRoleBrainNotApproved,
  workspaceRoleLocked,
  workspaceRoleNotFound,
  workspaceThreadArchived,
  workspaceThreadNotFound,
  type SourcingWorkspaceActor,
  type SourcingWorkspaceConflict,
  type SourcingWorkspaceForbidden,
  type SourcingWorkspaceInvalidSpec,
  type SourcingWorkspacePort,
  type SourcingWorkspaceRoleBrainNotApproved,
  type SourcingWorkspaceRoleLocked,
  type SourcingWorkspaceRoleNotFound,
  type SourcingWorkspaceThreadArchived,
  type SourcingWorkspaceThreadNotFound,
} from "./sourcing-workspace.ts";

// ---------------------------------------------------------------------------
// The patch
// ---------------------------------------------------------------------------

export const sourcingAnalysisChangeRefusals = Object.freeze([
  "not_checklist",
  "invalid_change",
  "requirement_exists",
  "judgement_exists",
  "definition_exists",
  "requirement_missing",
  "preference_exists",
  "preference_missing",
  "filter_value_exists",
  "filter_value_missing",
  "filter_would_be_empty",
] as const);
export type SourcingAnalysisChangeRefusal =
  (typeof sourcingAnalysisChangeRefusals)[number];

export type SourcingAnalysisChangeResult =
  | Readonly<{ ok: true; spec: SourcingChecklistSpec }>
  | Readonly<{
      message: string;
      ok: false;
      reason: SourcingAnalysisChangeRefusal;
    }>;

function refused(
  reason: SourcingAnalysisChangeRefusal,
  message: string,
): SourcingAnalysisChangeResult {
  return Object.freeze({ message, ok: false, reason });
}

function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) =>
    typeof nested === "object" && nested !== null && !Array.isArray(nested)
      ? Object.fromEntries(
          Object.entries(nested).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : nested,
  );
}

function normalized(value: string): string {
  return value.normalize("NFC");
}

function addRequirement(
  spec: SourcingChecklistSpec,
  change: SourcingStrategyAnalysisChange,
): SourcingAnalysisChangeResult {
  const requirement = change.requirement;
  if (requirement === null) {
    return refused("invalid_change", "The change carries no requirement.");
  }
  if (spec.requirements.some((existing) => existing.id === requirement.id)) {
    return refused(
      "requirement_exists",
      `A requirement with id "${requirement.id}" already exists.`,
    );
  }
  const rule = requirement.rule;
  if (
    rule.kind === "judgement" &&
    spec.requirements.some(
      (existing) =>
        existing.rule.kind === "judgement" && existing.rule.text === rule.text,
    )
  ) {
    return refused(
      "judgement_exists",
      "A requirement with the same judgement text already exists.",
    );
  }
  let definitions = spec.definitions;
  if (change.definition !== null) {
    const incoming = change.definition;
    const existing = definitions.find(
      (definition) => definition.id === incoming.id,
    );
    if (existing === undefined) {
      definitions = [...definitions, incoming];
    } else if (sortedJson(existing) !== sortedJson(incoming)) {
      return refused(
        "definition_exists",
        `A different definition with id "${incoming.id}" already exists.`,
      );
    }
  }
  return Object.freeze({
    ok: true,
    spec: {
      ...spec,
      definitions,
      // Whoever presses Apply is the one who chose it.
      requirements: [
        ...spec.requirements,
        { ...requirement, origin: "member" as const },
      ],
    },
  });
}

function removeRequirement(
  spec: SourcingChecklistSpec,
  change: SourcingStrategyAnalysisChange,
): SourcingAnalysisChangeResult {
  const id = change.removeRequirementId;
  if (id === null) {
    return refused("invalid_change", "The change names no requirement.");
  }
  if (!spec.requirements.some((requirement) => requirement.id === id)) {
    return refused(
      "requirement_missing",
      `No requirement with id "${id}" exists.`,
    );
  }
  const removed = removeSourcingSearchChip(spec, `requirement|${id}`);
  return removed.ok && isSourcingChecklistSpec(removed.spec)
    ? Object.freeze({ ok: true, spec: removed.spec })
    : refused("requirement_missing", `No requirement with id "${id}" exists.`);
}

function addPreference(
  spec: SourcingChecklistSpec,
  change: SourcingStrategyAnalysisChange,
): SourcingAnalysisChangeResult {
  const preference = change.preference;
  if (preference === null) {
    return refused("invalid_change", "The change carries no preference.");
  }
  const key = sourcingSearchCriterionKey(preference);
  if (
    spec.ranking.some(
      (existing) => sourcingSearchCriterionKey(existing) === key,
    )
  ) {
    return refused("preference_exists", "That preference already exists.");
  }
  return Object.freeze({
    ok: true,
    spec: { ...spec, ranking: [...spec.ranking, preference] },
  });
}

function removePreference(
  spec: SourcingChecklistSpec,
  change: SourcingStrategyAnalysisChange,
): SourcingAnalysisChangeResult {
  const key =
    change.removePreferenceSignal !== null
      ? `signal|${change.removePreferenceSignal}`
      : change.removePreferenceText !== null
        ? `judgement|${change.removePreferenceText}`
        : null;
  if (key === null) {
    return refused("invalid_change", "The change names no preference.");
  }
  if (
    !spec.ranking.some(
      (existing: SourcingSearchCriterion) =>
        sourcingSearchCriterionKey(existing) === key,
    )
  ) {
    return refused("preference_missing", "No such preference exists.");
  }
  const removed = removeSourcingSearchChip(spec, `preference|${key}`);
  return removed.ok && isSourcingChecklistSpec(removed.spec)
    ? Object.freeze({ ok: true, spec: removed.spec })
    : refused("preference_missing", "No such preference exists.");
}

function changePoolFilter(
  spec: SourcingChecklistSpec,
  change: SourcingStrategyAnalysisChange,
): SourcingAnalysisChangeResult {
  const { addValues, filterField, filterMode, removeValues } = change;
  if (filterField === null || filterMode === null) {
    return refused("invalid_change", "The change names no pool field.");
  }
  const isRow = (filter: SourcingChecklistFilter): boolean =>
    filter.field === filterField &&
    filter.mode === filterMode &&
    (filter.derived === null || filter.derived === undefined);
  const row = spec.filters.find(isRow);
  if (row === undefined && removeValues !== null) {
    return refused(
      "filter_value_missing",
      `The pool has no ${filterMode} row for "${filterField}" to remove values from.`,
    );
  }
  const current = (row?.values ?? []).map(normalized);
  for (const value of addValues ?? []) {
    if (current.includes(normalized(value))) {
      return refused(
        "filter_value_exists",
        `The "${filterField}" row already has "${value}".`,
      );
    }
  }
  for (const value of removeValues ?? []) {
    if (!current.includes(normalized(value))) {
      return refused(
        "filter_value_missing",
        `The "${filterField}" row has no "${value}" to remove.`,
      );
    }
  }
  const removing = new Set((removeValues ?? []).map(normalized));
  const values = [
    ...(row?.values ?? []).filter((value) => !removing.has(normalized(value))),
    ...(addValues ?? []),
  ];
  if (values.length === 0) {
    return refused(
      "filter_would_be_empty",
      `The "${filterField}" row would be left with no values.`,
    );
  }
  const changed: SourcingChecklistFilter = {
    companyIds: null,
    field: filterField,
    max: null,
    min: null,
    mode: filterMode,
    origin: "member",
    radiusKm: null,
    values,
  };
  return Object.freeze({
    ok: true,
    spec: {
      ...spec,
      filters:
        row === undefined
          ? [...spec.filters, changed]
          : spec.filters.map((filter) => (filter === row ? changed : filter)),
    },
  });
}

/**
 * Applies one suggestion's change to a spec in pure code. It refuses, by name,
 * when the spec no longer has what the change assumes (the requirement it
 * removes, the value it adds already present), and never writes: the result is
 * checked by `checkSourcingSpecForSave` before anything is saved.
 */
export function applySourcingAnalysisChange(
  spec: SourcingSearchSpec,
  suggestion: Readonly<{
    change: SourcingStrategyAnalysisChange;
    kind: SourcingStrategyAnalysisSuggestionKind;
  }>,
): SourcingAnalysisChangeResult {
  if (!isSourcingChecklistSpec(spec)) {
    return refused(
      "not_checklist",
      "Only a checklist strategy can take a suggested change.",
    );
  }
  switch (suggestion.kind) {
    case "add_requirement":
      return addRequirement(spec, suggestion.change);
    case "remove_requirement":
      return removeRequirement(spec, suggestion.change);
    case "change_pool_filter":
      return changePoolFilter(spec, suggestion.change);
    case "add_preference":
      return addPreference(spec, suggestion.change);
    case "remove_preference":
      return removePreference(spec, suggestion.change);
  }
}

// ---------------------------------------------------------------------------
// Patch and validate
// ---------------------------------------------------------------------------

export type SourcingAnalysisChangeCheckContext = Readonly<{
  clock: Readonly<{ now: () => Date }>;
  /** The companies a lookup grounded, by provider id. */
  grounded: ReadonlyMap<number, string>;
}>;

export type SourcingAnalysisChangeCheck =
  | Readonly<{
      groundedSpec: SourcingCrustSearchSpec;
      ok: true;
    }>
  | Readonly<{
      issues: readonly SourcingChatRepairIssue[];
      ok: false;
    }>;

/**
 * Patches `spec` with one change and runs the full save check on the result.
 * `spec` is also the base the grounding check knows company ids from, so a
 * change may only carry a company the spec already names or a lookup grounded.
 */
export function checkSourcingAnalysisChange(
  spec: SourcingSearchSpec,
  suggestion: Readonly<{
    change: SourcingStrategyAnalysisChange;
    kind: SourcingStrategyAnalysisSuggestionKind;
  }>,
  context: SourcingAnalysisChangeCheckContext,
): SourcingAnalysisChangeCheck {
  const patched = applySourcingAnalysisChange(spec, suggestion);
  if (!patched.ok) {
    return Object.freeze({
      issues: Object.freeze([
        Object.freeze({
          code: patched.reason,
          message: patched.message,
          path: "change",
        }),
      ]),
      ok: false,
    });
  }
  const checked = checkSourcingSpecForSave(patched.spec, {
    baseSpec: spec,
    clock: context.clock,
    grounded: context.grounded,
  });
  return checked.ok
    ? Object.freeze({ groundedSpec: checked.groundedSpec, ok: true })
    : Object.freeze({ issues: checked.repairIssues, ok: false });
}

export type SourcingAnalysisSuggestionCheck =
  | Readonly<{
      ok: true;
      suggestion: SourcingStrategyAnalysisModelSuggestion;
    }>
  | Readonly<{
      /** What is wrong with it, keyed `suggestions.<index>.…`. */
      issues: readonly SourcingChatRepairIssue[];
      ok: false;
    }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Puts a raw suggestion into the shape `sourcingStrategyAnalysisModelSuggestionSchema`
 * judges: the flat predicate keys a rule does not use are dropped, and a company
 * named by id alone takes the canonical name a lookup grounded, exactly as a
 * chat turn's spec is put right before its first parse.
 */
function normalizedRawSuggestion(
  raw: SourcingStrategyAnalysisRawSuggestion,
  spec: SourcingSearchSpec | null,
  grounded: ReadonlyMap<number, string>,
): unknown {
  // A requirement or preference that is not an object cannot be put right and
  // is left for the strict parse below to refuse, with its own repair issue.
  const rule = (value: unknown): readonly unknown[] =>
    isRecord(value) ? [value] : [];
  const carrier = {
    filters: [],
    ranking: rule(raw.change.preference),
    requirements: rule(raw.change.requirement),
  };
  const filled = fillGroundedSourcingSpecCompanyNames(
    normalizeSourcingChecklistPredicateShape(carrier),
    grounded,
    spec,
  ) as typeof carrier;
  return {
    ...raw,
    change: {
      ...raw.change,
      preference: isRecord(raw.change.preference)
        ? (filled.ranking[0] ?? null)
        : (raw.change.preference ?? null),
      requirement: isRecord(raw.change.requirement)
        ? (filled.requirements[0] ?? null)
        : (raw.change.requirement ?? null),
    },
  };
}

/**
 * Parses and checks each suggestion independently against the spec that was
 * analyzed: the Member can apply any of them first, so each must stand on its
 * own. A suggestion is kept only when it parses and its change applies to
 * `spec` and passes the full save check.
 */
export function checkSourcingAnalysisSuggestions(
  suggestions: readonly SourcingStrategyAnalysisRawSuggestion[],
  spec: SourcingSearchSpec | null,
  context: SourcingAnalysisChangeCheckContext,
): readonly SourcingAnalysisSuggestionCheck[] {
  return Object.freeze(
    suggestions.map((raw, index): SourcingAnalysisSuggestionCheck => {
      const prefix = `suggestions.${String(index)}`;
      const prefixed = (
        issues: readonly SourcingChatRepairIssue[],
      ): SourcingAnalysisSuggestionCheck =>
        Object.freeze({
          issues: Object.freeze(
            issues.map((issue) =>
              Object.freeze({
                ...issue,
                path:
                  issue.path === "(root)" ? prefix : `${prefix}.${issue.path}`,
              }),
            ),
          ),
          ok: false,
        });
      if (spec === null) {
        return prefixed([
          {
            code: "no_strategy",
            message: "There is no strategy to change.",
            path: "(root)",
          },
        ]);
      }
      const parsed = sourcingStrategyAnalysisModelSuggestionSchema.safeParse(
        normalizedRawSuggestion(raw, spec, context.grounded),
      );
      if (!parsed.success) {
        return prefixed(zodIssuesToRepairIssues(parsed.error.issues));
      }
      const checked = checkSourcingAnalysisChange(spec, parsed.data, context);
      return checked.ok
        ? Object.freeze({ ok: true, suggestion: parsed.data })
        : prefixed(checked.issues);
    }),
  );
}

/**
 * The numbers shown beside the verdict, computed from the stored sample and
 * the spec and never taken from the model. `estimate` is null when the
 * strategy was never sampled, and then the pool and pass figures are null
 * rather than guessed.
 */
export function buildSourcingAnalysisFacts(
  spec: SourcingSearchSpec | null,
  estimate: SourcingChatTurnEstimate | null,
  droppedSuggestionCount: number,
): SourcingStrategyAnalysisFacts {
  return Object.freeze({
    droppedSuggestionCount,
    poolSize: estimate?.totalCount ?? null,
    quantified: estimate !== null,
    requirementCount:
      spec !== null && isSourcingChecklistSpec(spec)
        ? spec.requirements.length
        : 0,
    sampleSize: estimate?.sampleSize ?? null,
    samplePassCount: estimate?.matchCount ?? null,
    totalCountRelation: estimate?.totalCountRelation ?? null,
  });
}

/** Numbers the suggestions that survived from one and attaches the companies
 * the turn grounded, so an Apply later needs no lookup. */
export function storeSourcingAnalysisSuggestions(
  kept: readonly SourcingStrategyAnalysisModelSuggestion[],
  grounded: ReadonlyMap<number, string>,
): readonly SourcingStrategyAnalysisStoredSuggestion[] {
  const groundedList = [...grounded].map(([companyId, name]) =>
    Object.freeze({ companyId, name }),
  );
  return Object.freeze(
    kept.map((suggestion, index) =>
      Object.freeze({
        ...suggestion,
        grounded: [...groundedList],
        ordinal: index + 1,
      }),
    ),
  );
}

// ---------------------------------------------------------------------------
// Apply and dismiss
// ---------------------------------------------------------------------------

export type SourcingAnalysisSuggestionNotFound = Readonly<{
  code: "sourcing_analysis_suggestion_not_found";
  kind: "not_found";
}>;

export type SourcingAnalysisSuggestionDismissed = Readonly<{
  code: "sourcing_analysis_suggestion_dismissed";
  kind: "conflict";
}>;

export type SourcingAnalysisSuggestionApplied = Readonly<{
  code: "sourcing_analysis_suggestion_applied";
  kind: "conflict";
}>;

/** The version the suggestion was made for has moved on and the change no
 * longer fits the current one. Nothing was written. */
export type SourcingAnalysisSuggestionStale = Readonly<{
  code: "sourcing_analysis_suggestion_stale";
  kind: "conflict";
}>;

const suggestionNotFound = Object.freeze({
  code: "sourcing_analysis_suggestion_not_found",
  kind: "not_found",
} as const satisfies SourcingAnalysisSuggestionNotFound);

const suggestionDismissed = Object.freeze({
  code: "sourcing_analysis_suggestion_dismissed",
  kind: "conflict",
} as const satisfies SourcingAnalysisSuggestionDismissed);

const suggestionApplied = Object.freeze({
  code: "sourcing_analysis_suggestion_applied",
  kind: "conflict",
} as const satisfies SourcingAnalysisSuggestionApplied);

const suggestionStale = Object.freeze({
  code: "sourcing_analysis_suggestion_stale",
  kind: "conflict",
} as const satisfies SourcingAnalysisSuggestionStale);

export type SourcingAnalysisSuggestionScopeError =
  | SourcingAnalysisSuggestionNotFound
  | SourcingWorkspaceForbidden
  | SourcingWorkspaceRoleLocked
  | SourcingWorkspaceRoleNotFound
  | SourcingWorkspaceThreadArchived
  | SourcingWorkspaceThreadNotFound;

export type ApplySourcingAnalysisSuggestionPortCommand =
  SourcingWorkspaceActor &
    Readonly<{
      changeReason: string;
      correlationId: string;
      criteriaDisplayText: string;
      expectedCurrentVersionId: string;
      expectedLockVersion: bigint;
      filtersDisplayText: string;
      roleId: string;
      spec: SourcingSearchSpec;
      strategyId: string;
      suggestionId: string;
    }>;

export type ApplySourcingAnalysisSuggestionPortResult = Readonly<{
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "already_applied"
    | "conflict"
    | "invalid_request"
    | "replayed"
    | "role_brain_not_approved"
    | "role_locked"
    | "role_not_found"
    | "saved"
    | "suggestion_dismissed"
    | "suggestion_not_found"
    | "thread_archived"
    | "thread_not_found";
  strategyId: string | null;
  versionId: string | null;
  versionNumber: number | null;
}>;

export type SetSourcingAnalysisSuggestionStatusPortCommand =
  SourcingWorkspaceActor &
    Readonly<{
      correlationId: string;
      roleId: string;
      status: "dismissed" | "pending";
      strategyId: string;
      suggestionId: string;
    }>;

export type SetSourcingAnalysisSuggestionStatusPortResult = Readonly<{
  outcome:
    | "actor_forbidden"
    | "invalid_request"
    | "role_brain_not_approved"
    | "role_locked"
    | "role_not_found"
    | "suggestion_applied"
    | "suggestion_not_found"
    | "thread_archived"
    | "thread_not_found"
    | "unchanged"
    | "updated";
  status: "applied" | "dismissed" | "pending" | null;
  suggestionId: string | null;
}>;

/** The slice of the workspace port these two commands call. */
export interface SourcingAnalysisPort extends SourcingWorkspacePort {
  readonly applySourcingAnalysisSuggestion: (
    command: ApplySourcingAnalysisSuggestionPortCommand,
  ) => Promise<ApplySourcingAnalysisSuggestionPortResult>;
  readonly setSourcingAnalysisSuggestionStatus: (
    command: SetSourcingAnalysisSuggestionStatusPortCommand,
  ) => Promise<SetSourcingAnalysisSuggestionStatusPortResult>;
}

export type ApplySourcingAnalysisSuggestionCommand = SourcingWorkspaceActor &
  Readonly<{
    correlationId: string;
    roleId: string;
    strategyId: string;
    suggestionId: string;
  }>;

export type ApplySourcingAnalysisSuggestionResult =
  | Readonly<{
      alreadyApplied: boolean;
      lockVersion: bigint | null;
      ok: true;
      strategyId: string;
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{
      error:
        | SourcingAnalysisSuggestionDismissed
        | SourcingAnalysisSuggestionNotFound
        | SourcingAnalysisSuggestionStale
        | SourcingWorkspaceConflict
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleBrainNotApproved
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound
        | SourcingWorkspaceThreadArchived
        | SourcingWorkspaceThreadNotFound;
      ok: false;
    }>;

function findSuggestion(
  turns: readonly Readonly<{
    analysis: Readonly<{
      suggestions: readonly SourcingStrategyAnalysisRecordSuggestion[];
    }> | null;
  }>[],
  suggestionId: string,
): SourcingStrategyAnalysisRecordSuggestion | null {
  for (const turn of turns) {
    const found = turn.analysis?.suggestions.find(
      (suggestion) => suggestion.id === suggestionId,
    );
    if (found !== undefined) return found;
  }
  return null;
}

/**
 * Applies one pending suggestion onto the version that is current now and
 * saves it as a new `human_edit` version.
 *
 * The suggestion is re-derived from its change rather than replayed from the
 * spec it was made for, so applying a second suggestion after a first one
 * works on the version the first one saved. When the current version no longer
 * has what the change assumes, or the patched spec fails the save check, the
 * command refuses as stale and writes nothing. The database door re-checks the
 * version and lock under the thread's row lock, so a race lost after this
 * check is a conflict, never an overwrite.
 */
export async function applySourcingAnalysisSuggestion(
  port: SourcingAnalysisPort,
  clock: Readonly<{ now: () => Date }>,
  command: ApplySourcingAnalysisSuggestionCommand,
): Promise<ApplySourcingAnalysisSuggestionResult> {
  const loaded = await loadSourcingWorkspace(
    port,
    {
      actorAuthUserId: command.actorAuthUserId,
      actorMemberId: command.actorMemberId,
    },
    command.roleId,
    command.strategyId,
  );
  if (!loaded.ok) return Object.freeze({ error: loaded.error, ok: false });
  const snapshot = loaded.snapshot;

  const suggestion = findSuggestion(snapshot.turns, command.suggestionId);
  if (suggestion === null) {
    return Object.freeze({ error: suggestionNotFound, ok: false });
  }
  if (suggestion.status === "dismissed") {
    return Object.freeze({ error: suggestionDismissed, ok: false });
  }
  if (suggestion.status === "applied") {
    if (
      suggestion.appliedVersionId === null ||
      suggestion.appliedVersionNumber === null
    ) {
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
    }
    return Object.freeze({
      alreadyApplied: true,
      lockVersion: snapshot.lockVersion,
      ok: true,
      strategyId: command.strategyId,
      versionId: suggestion.appliedVersionId,
      versionNumber: suggestion.appliedVersionNumber,
    });
  }
  if (
    snapshot.currentVersion === null ||
    snapshot.currentVersionId === null ||
    snapshot.lockVersion === null
  ) {
    return Object.freeze({ error: suggestionStale, ok: false });
  }

  const checked = checkSourcingAnalysisChange(
    snapshot.currentVersion.spec,
    suggestion,
    {
      clock,
      grounded: new Map(
        suggestion.grounded.map((company) => [company.companyId, company.name]),
      ),
    },
  );
  if (!checked.ok) {
    return Object.freeze({ error: suggestionStale, ok: false });
  }

  const texts = renderSourcingStrategyText(checked.groundedSpec);
  const result = await port.applySourcingAnalysisSuggestion({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    changeReason: `Applied analysis suggestion ${String(suggestion.ordinal)}: ${suggestion.title}`,
    correlationId: command.correlationId,
    criteriaDisplayText: texts.criteriaDisplayText,
    expectedCurrentVersionId: snapshot.currentVersionId,
    expectedLockVersion: snapshot.lockVersion,
    filtersDisplayText: texts.filtersDisplayText,
    roleId: command.roleId,
    spec: checked.groundedSpec,
    strategyId: command.strategyId,
    suggestionId: command.suggestionId,
  });

  switch (result.outcome) {
    case "saved":
    case "already_applied":
      if (
        result.strategyId === null ||
        result.versionId === null ||
        result.versionNumber === null
      ) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
        alreadyApplied: result.outcome === "already_applied",
        lockVersion: result.lockVersion,
        ok: true,
        strategyId: result.strategyId,
        versionId: result.versionId,
        versionNumber: result.versionNumber,
      });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "role_locked":
      return Object.freeze({ error: workspaceRoleLocked, ok: false });
    case "role_brain_not_approved":
      return Object.freeze({
        error: workspaceRoleBrainNotApproved,
        ok: false,
      });
    case "thread_archived":
      return Object.freeze({ error: workspaceThreadArchived, ok: false });
    case "thread_not_found":
      return Object.freeze({ error: workspaceThreadNotFound, ok: false });
    case "suggestion_not_found":
      return Object.freeze({ error: suggestionNotFound, ok: false });
    case "suggestion_dismissed":
      return Object.freeze({ error: suggestionDismissed, ok: false });
    case "conflict":
      return Object.freeze({ error: workspaceConflict, ok: false });
    case "invalid_request":
    case "replayed":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}

export type SetSourcingAnalysisSuggestionStatusCommand =
  SourcingWorkspaceActor &
    Readonly<{
      correlationId: string;
      roleId: string;
      status: "dismissed" | "pending";
      strategyId: string;
      suggestionId: string;
    }>;

export type SetSourcingAnalysisSuggestionStatusResult =
  | Readonly<{
      ok: true;
      status: "dismissed" | "pending";
      suggestionId: string;
    }>
  | Readonly<{
      error:
        | SourcingAnalysisSuggestionApplied
        | SourcingAnalysisSuggestionScopeError
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleBrainNotApproved;
      ok: false;
    }>;

/** Dismisses a pending suggestion, or undoes a dismissal. An applied
 * suggestion is a saved version and is refused. */
export async function setSourcingAnalysisSuggestionStatus(
  port: SourcingAnalysisPort,
  command: SetSourcingAnalysisSuggestionStatusCommand,
): Promise<SetSourcingAnalysisSuggestionStatusResult> {
  const result = await port.setSourcingAnalysisSuggestionStatus(command);
  switch (result.outcome) {
    case "updated":
    case "unchanged":
      if (
        result.suggestionId === null ||
        (result.status !== "dismissed" && result.status !== "pending")
      ) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
        ok: true,
        status: result.status,
        suggestionId: result.suggestionId,
      });
    case "suggestion_applied":
      return Object.freeze({ error: suggestionApplied, ok: false });
    case "suggestion_not_found":
      return Object.freeze({ error: suggestionNotFound, ok: false });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
    case "role_locked":
      return Object.freeze({ error: workspaceRoleLocked, ok: false });
    case "thread_archived":
      return Object.freeze({ error: workspaceThreadArchived, ok: false });
    case "thread_not_found":
      return Object.freeze({ error: workspaceThreadNotFound, ok: false });
    case "role_brain_not_approved":
      return Object.freeze({ error: workspaceRoleBrainNotApproved, ok: false });
    case "invalid_request":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}
