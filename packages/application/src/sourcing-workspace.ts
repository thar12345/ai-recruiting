/**
 * A Role's chat-driven sourcing strategy: read the version it is on, and
 * remove one filter chip by hand.
 *
 * F2 proves database round-tripping with no AI: nothing here drafts a
 * strategy or calls a provider. Chat turns and the latest run are the
 * ticket's placeholders -- `turns` is always empty and `latestRun` is always
 * null until F3 and F6 give them a source. A Role with no strategy root reads
 * as an empty strategy rather than an error, because nothing creates one yet:
 * a human edit needs a base version, and F3's agent turn is the first writer.
 *
 * The server computes the new spec; the browser never posts one. Removing a
 * chip re-reads the workspace, removes the value in pure code, re-validates
 * the result against the same closed spec the agent will one day write
 * through, renders the stored audit text, and only then calls the save port
 * with compare-and-swap operands the database re-checks under lock.
 */

import {
  sourcingSearchSpecSchema,
  type SourcingSearchSpec,
} from "@provena/contracts";

import {
  describeSourcingSearchChips,
  type SourcingSearchChip,
} from "./sourcing-search-compiler.ts";
import type {
  SourcingChatTurnSnapshot,
  SourcingChatTurnStatus,
} from "./sourcing-chat-turn.ts";

export type SourcingWorkspaceActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export const sourcingStrategyVersionSources = Object.freeze([
  "brain_generated",
  "prompt_generated",
  "feedback_adjusted",
  "human_edit",
  "expansion",
] as const);
export type SourcingStrategyVersionSource =
  (typeof sourcingStrategyVersionSources)[number];

/** One stored version, as the loader read it back. */
export type SourcingStrategyVersionSnapshot = Readonly<{
  /** Non-null only for a `human_edit` version; the table enforces the pair. */
  changeReason: string | null;
  createdAt: Date;
  /** Null when the writer carries no display name, or wrote no Member at all. */
  createdByName: string | null;
  criteriaDisplayText: string;
  filtersDisplayText: string;
  id: string;
  source: SourcingStrategyVersionSource;
  spec: SourcingSearchSpec;
  versionNumber: number;
}>;

export type SourcingWorkspaceSnapshot = Readonly<{
  /** Null while the Role's strategy has not been opened by anything. */
  currentVersion: SourcingStrategyVersionSnapshot | null;
  currentVersionId: string | null;
  latestApprovedVersionId: string | null;
  /** F6's placeholder: no run exists until that feature lands. */
  latestRun: null;
  lockVersion: bigint | null;
  /** The A2 operand this door re-checks rather than trusts from a lock. */
  roleBrainApproved: boolean;
  strategyId: string | null;
  /** The newest twenty chat turns on this Role, oldest first. */
  turns: readonly SourcingChatTurnSnapshot[];
}>;

/** What the database handed back, before the spec has been parsed. */
export type SourcingWorkspacePortVersion = Readonly<{
  changeReason: string | null;
  createdAt: Date;
  createdByName: string | null;
  criteriaDisplayText: string;
  filtersDisplayText: string;
  id: string;
  source: string;
  spec: unknown;
  versionNumber: number;
}>;

/** One turn row as the database handed it back, before status is narrowed. */
export type SourcingWorkspacePortTurn = Readonly<{
  agentReply: string | null;
  /** Already an array of strings; the database function bounds it to eight. */
  assumptions: readonly string[];
  baseVersionId: string | null;
  completedAt: Date | null;
  createdAt: Date;
  errorCode: string | null;
  id: string;
  memberMessage: string;
  progressLabel: string;
  resultVersionId: string | null;
  status: string;
}>;

export type LoadSourcingWorkspacePortResult =
  | Readonly<{
      currentVersion: SourcingWorkspacePortVersion | null;
      currentVersionId: string | null;
      latestApprovedVersionId: string | null;
      lockVersion: bigint | null;
      outcome: "loaded";
      roleBrainApproved: boolean;
      strategyId: string | null;
      turns: readonly SourcingWorkspacePortTurn[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

export type SaveSourcingStrategyEditPortCommand = SourcingWorkspaceActor &
  Readonly<{
    changeReason: string;
    correlationId: string;
    criteriaDisplayText: string;
    expectedCurrentVersionId: string | null;
    expectedLockVersion: bigint | null;
    filtersDisplayText: string;
    idempotencyKey: string;
    roleId: string;
    spec: SourcingSearchSpec;
  }>;

export type SaveSourcingStrategyEditPortResult = Readonly<{
  lockVersion: bigint | null;
  outcome:
    | "actor_forbidden"
    | "conflict"
    | "invalid_request"
    | "replayed"
    | "role_brain_not_approved"
    | "role_locked"
    | "role_not_found"
    | "saved";
  strategyId: string | null;
  versionId: string | null;
  versionNumber: number | null;
}>;

export interface SourcingWorkspacePort {
  readonly loadSourcingWorkspace: (
    actor: SourcingWorkspaceActor,
    roleId: string,
  ) => Promise<LoadSourcingWorkspacePortResult>;
  readonly saveSourcingStrategyEdit: (
    command: SaveSourcingStrategyEditPortCommand,
  ) => Promise<SaveSourcingStrategyEditPortResult>;
}

export type SourcingWorkspaceForbidden = Readonly<{
  code: "sourcing_workspace_forbidden";
  kind: "forbidden";
}>;

export type SourcingWorkspaceRoleNotFound = Readonly<{
  code: "sourcing_workspace_role_not_found";
  kind: "not_found";
}>;

export type SourcingWorkspaceConflict = Readonly<{
  code: "sourcing_workspace_conflict";
  kind: "conflict";
}>;

export type SourcingWorkspaceRoleLocked = Readonly<{
  code: "sourcing_workspace_role_locked";
  kind: "conflict";
}>;

export type SourcingWorkspaceRoleBrainNotApproved = Readonly<{
  code: "sourcing_workspace_role_brain_not_approved";
  kind: "forbidden";
}>;

export type SourcingWorkspaceFilterNotFound = Readonly<{
  code: "sourcing_workspace_filter_not_found";
  kind: "not_found";
}>;

export type SourcingWorkspaceInvalidSpec = Readonly<{
  code: "sourcing_workspace_invalid_spec";
  kind: "validation";
}>;

const workspaceForbidden = Object.freeze({
  code: "sourcing_workspace_forbidden",
  kind: "forbidden",
} as const satisfies SourcingWorkspaceForbidden);

const workspaceRoleNotFound = Object.freeze({
  code: "sourcing_workspace_role_not_found",
  kind: "not_found",
} as const satisfies SourcingWorkspaceRoleNotFound);

const workspaceConflict = Object.freeze({
  code: "sourcing_workspace_conflict",
  kind: "conflict",
} as const satisfies SourcingWorkspaceConflict);

const workspaceRoleLocked = Object.freeze({
  code: "sourcing_workspace_role_locked",
  kind: "conflict",
} as const satisfies SourcingWorkspaceRoleLocked);

const workspaceRoleBrainNotApproved = Object.freeze({
  code: "sourcing_workspace_role_brain_not_approved",
  kind: "forbidden",
} as const satisfies SourcingWorkspaceRoleBrainNotApproved);

const workspaceInvalidSpec = Object.freeze({
  code: "sourcing_workspace_invalid_spec",
  kind: "validation",
} as const satisfies SourcingWorkspaceInvalidSpec);

function readSource(value: string): SourcingStrategyVersionSource {
  if (!(sourcingStrategyVersionSources as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing strategy version source: ${value}`);
  }
  return value as SourcingStrategyVersionSource;
}

const chatTurnStatuses = Object.freeze([
  "pending",
  "processing",
  "succeeded",
  "failed",
  "dead_lettered",
] as const);

function readTurnStatus(value: string): SourcingChatTurnStatus {
  if (!(chatTurnStatuses as readonly string[]).includes(value)) {
    throw new Error(`Unknown sourcing chat turn status: ${value}`);
  }
  return value as SourcingChatTurnStatus;
}

function toTurnSnapshot(
  turn: SourcingWorkspacePortTurn,
): SourcingChatTurnSnapshot {
  return Object.freeze({
    agentReply: turn.agentReply,
    assumptions: turn.assumptions,
    baseVersionId: turn.baseVersionId,
    completedAt: turn.completedAt,
    createdAt: turn.createdAt,
    errorCode: turn.errorCode,
    id: turn.id,
    memberMessage: turn.memberMessage,
    progressLabel: turn.progressLabel,
    resultVersionId: turn.resultVersionId,
    status: readTurnStatus(turn.status),
  });
}

/**
 * The stored spec is parsed against the same closed schema the agent will one
 * day write through. A stored document this schema refuses is a read failure
 * -- thrown, not folded into the empty state a Role with no strategy at all
 * shows -- because the two mean different things: one Role has never been
 * touched, and the other has a row this deployable can no longer describe.
 */
function toSnapshot(
  result: Extract<LoadSourcingWorkspacePortResult, { outcome: "loaded" }>,
): SourcingWorkspaceSnapshot {
  return Object.freeze({
    currentVersion:
      result.currentVersion === null
        ? null
        : Object.freeze({
            changeReason: result.currentVersion.changeReason,
            createdAt: result.currentVersion.createdAt,
            createdByName: result.currentVersion.createdByName,
            criteriaDisplayText: result.currentVersion.criteriaDisplayText,
            filtersDisplayText: result.currentVersion.filtersDisplayText,
            id: result.currentVersion.id,
            source: readSource(result.currentVersion.source),
            spec: sourcingSearchSpecSchema.parse(result.currentVersion.spec),
            versionNumber: result.currentVersion.versionNumber,
          }),
    currentVersionId: result.currentVersionId,
    latestApprovedVersionId: result.latestApprovedVersionId,
    latestRun: null,
    lockVersion: result.lockVersion,
    roleBrainApproved: result.roleBrainApproved,
    strategyId: result.strategyId,
    turns: Object.freeze(result.turns.map(toTurnSnapshot)),
  });
}

export type LoadSourcingWorkspaceResult =
  | Readonly<{ ok: true; snapshot: SourcingWorkspaceSnapshot }>
  | Readonly<{
      error: SourcingWorkspaceForbidden | SourcingWorkspaceRoleNotFound;
      ok: false;
    }>;

export async function loadSourcingWorkspace(
  port: SourcingWorkspacePort,
  actor: SourcingWorkspaceActor,
  roleId: string,
): Promise<LoadSourcingWorkspaceResult> {
  const result = await port.loadSourcingWorkspace(actor, roleId);
  switch (result.outcome) {
    case "loaded":
      return Object.freeze({ ok: true, snapshot: toSnapshot(result) });
    case "actor_forbidden":
      return Object.freeze({ error: workspaceForbidden, ok: false });
    case "role_not_found":
      return Object.freeze({ error: workspaceRoleNotFound, ok: false });
  }
}

export type RemoveSourcingSearchChipResult =
  | Readonly<{
      ok: true;
      removedChip: SourcingSearchChip;
      spec: SourcingSearchSpec;
    }>
  | Readonly<{
      error: Readonly<{ code: "filter_not_found"; kind: "not_found" }>;
      ok: false;
    }>;

/**
 * Drop one chip's value from the spec that produced it, in pure code. A
 * multi-value filter (text, set, enum, company) loses one value from its
 * array, or the whole filter when that value was its last one; every other
 * format is one chip per filter, so removing it drops the filter outright.
 *
 * The chip key is `field|mode|value`, computed by
 * `describeSourcingSearchChips` and stable across a spec's own history, which
 * is what lets a browser hold a key across a round trip without knowing the
 * compiler's internals.
 */
export function removeSourcingSearchChip(
  spec: SourcingSearchSpec,
  chipKey: string,
): RemoveSourcingSearchChipResult {
  const chips = describeSourcingSearchChips(spec);
  const target = chips.find((chip) => chip.key === chipKey);
  if (target === undefined) {
    return Object.freeze({
      error: Object.freeze({
        code: "filter_not_found" as const,
        kind: "not_found" as const,
      }),
      ok: false,
    });
  }

  const filters = spec.filters.flatMap((filter) => {
    if (filter.field !== target.field || filter.mode !== target.mode) {
      return [filter];
    }
    if (target.format !== "value") {
      // range, months, radius and flag are one chip per filter.
      return [];
    }
    if (filter.values === null) return [filter];
    const removedIndex = filter.values.indexOf(target.value ?? "");
    if (removedIndex === -1) return [filter];
    const remainingValues = filter.values.filter(
      (_, index) => index !== removedIndex,
    );
    if (remainingValues.length === 0) return [];
    if (filter.companyIds === null) {
      return [Object.freeze({ ...filter, values: remainingValues })];
    }
    // Company filters carry `companyIds` and `values` as parallel arrays of
    // the same length, so the id at the value's own index is the one to drop.
    const remainingCompanyIds = filter.companyIds.filter(
      (_, index) => index !== removedIndex,
    );
    return [
      Object.freeze({
        ...filter,
        companyIds: remainingCompanyIds,
        values: remainingValues,
      }),
    ];
  });

  return Object.freeze({
    ok: true,
    removedChip: target,
    spec: Object.freeze({
      ...spec,
      filters: Object.freeze(filters),
    }) as SourcingSearchSpec,
  });
}

function fieldLabel(field: string): string {
  return field.replaceAll("_", " ");
}

/**
 * Stored audit and agent-facing text, not UI copy: `en.json` renders chips
 * for the Member. This is what a redraft or a review of `app.strategy_versions`
 * reads without joining back to the compiler.
 */
export function renderSourcingStrategyText(
  spec: SourcingSearchSpec,
): Readonly<{ criteriaDisplayText: string; filtersDisplayText: string }> {
  const filtersDisplayText =
    spec.filters.length === 0
      ? "No filters selected."
      : spec.filters
          .map((filter) => {
            const label = fieldLabel(filter.field);
            const verb = filter.mode === "include" ? "includes" : "excludes";
            if (filter.values !== null && filter.values.length > 0) {
              return `${label} ${verb} ${filter.values.join(", ")}`;
            }
            if (filter.min !== null || filter.max !== null) {
              if (filter.min !== null && filter.max !== null) {
                return `${label} between ${String(filter.min)} and ${String(filter.max)}`;
              }
              return filter.min !== null
                ? `${label} at least ${String(filter.min)}`
                : `${label} at most ${String(filter.max)}`;
            }
            if (filter.radiusKm !== null) {
              const location = filter.values?.[0] ?? "an unnamed location";
              return `${label} within ${String(filter.radiusKm)}km of ${location}`;
            }
            return `${label} ${verb}`;
          })
          .join("; ");

  const criteriaDisplayText =
    spec.ranking.length === 0
      ? "No ranking criteria yet."
      : spec.ranking
          .map((criterion) =>
            criterion.kind === "signal"
              ? `${fieldLabel(criterion.signal ?? "")} (${criterion.weight})`
              : `${criterion.text ?? ""} (${criterion.weight})`,
          )
          .join("; ");

  return Object.freeze({ criteriaDisplayText, filtersDisplayText });
}

/** The stored `change_reason` a removal writes; a human edit refuses without one. */
export function describeRemovedChip(chip: SourcingSearchChip): string {
  const label = fieldLabel(chip.field);
  switch (chip.format) {
    case "value":
      return `Removed ${label}: ${chip.value ?? ""}`;
    case "range":
      return `Removed the ${label} range`;
    case "months":
      return `Removed ${label}`;
    case "radius":
      return `Removed ${label}: ${chip.value ?? ""}`;
    case "flag":
      return `Removed ${label}`;
  }
}

export type RemoveSourcingStrategyFilterCommand = SourcingWorkspaceActor &
  Readonly<{
    chipKey: string;
    correlationId: string;
    expectedCurrentVersionId: string | null;
    expectedLockVersion: bigint | null;
    idempotencyKey: string;
    roleId: string;
  }>;

export type RemoveSourcingStrategyFilterResult =
  | Readonly<{
      lockVersion: bigint;
      ok: true;
      strategyId: string;
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{
      error:
        | SourcingWorkspaceConflict
        | SourcingWorkspaceFilterNotFound
        | SourcingWorkspaceForbidden
        | SourcingWorkspaceInvalidSpec
        | SourcingWorkspaceRoleBrainNotApproved
        | SourcingWorkspaceRoleLocked
        | SourcingWorkspaceRoleNotFound;
      ok: false;
    }>;

/**
 * Remove one filter chip and save the result as a new immutable version.
 *
 * The browser never posts a spec: this re-reads the workspace, checks the
 * caller's version and lock against what is actually current before doing any
 * work, removes the chip in pure code, re-validates and re-renders, and only
 * then calls the save port -- which re-checks the same compare-and-swap under
 * lock, so a race lost here is refused again rather than trusted.
 */
export async function removeSourcingStrategyFilter(
  port: SourcingWorkspacePort,
  command: RemoveSourcingStrategyFilterCommand,
): Promise<RemoveSourcingStrategyFilterResult> {
  const loaded = await loadSourcingWorkspace(
    port,
    {
      actorAuthUserId: command.actorAuthUserId,
      actorMemberId: command.actorMemberId,
    },
    command.roleId,
  );
  if (!loaded.ok) return Object.freeze({ error: loaded.error, ok: false });

  const snapshot = loaded.snapshot;
  if (
    snapshot.currentVersion === null ||
    snapshot.currentVersionId !== command.expectedCurrentVersionId ||
    (command.expectedLockVersion !== null &&
      snapshot.lockVersion !== command.expectedLockVersion)
  ) {
    return Object.freeze({ error: workspaceConflict, ok: false });
  }

  const removed = removeSourcingSearchChip(
    snapshot.currentVersion.spec,
    command.chipKey,
  );
  if (!removed.ok) {
    return Object.freeze({
      error: Object.freeze({
        code: "sourcing_workspace_filter_not_found" as const,
        kind: "not_found" as const,
      }),
      ok: false,
    });
  }

  const parsed = sourcingSearchSpecSchema.safeParse(removed.spec);
  if (!parsed.success) {
    return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }

  const texts = renderSourcingStrategyText(parsed.data);
  const changeReason = describeRemovedChip(removed.removedChip);

  const result = await port.saveSourcingStrategyEdit({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    changeReason,
    correlationId: command.correlationId,
    criteriaDisplayText: texts.criteriaDisplayText,
    expectedCurrentVersionId: command.expectedCurrentVersionId,
    expectedLockVersion: command.expectedLockVersion,
    filtersDisplayText: texts.filtersDisplayText,
    idempotencyKey: command.idempotencyKey,
    roleId: command.roleId,
    spec: parsed.data,
  });

  switch (result.outcome) {
    case "replayed":
    case "saved":
      if (
        result.strategyId === null ||
        result.versionId === null ||
        result.versionNumber === null ||
        result.lockVersion === null
      ) {
        return Object.freeze({ error: workspaceInvalidSpec, ok: false });
      }
      return Object.freeze({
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
    case "conflict":
      return Object.freeze({ error: workspaceConflict, ok: false });
    case "invalid_request":
      return Object.freeze({ error: workspaceInvalidSpec, ok: false });
  }
}
