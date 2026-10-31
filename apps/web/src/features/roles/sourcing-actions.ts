"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  applySourcingAnalysisSuggestion,
  archiveSourcingChatThread,
  compileSourcingSearch,
  activateRoleForSourcing,
  createSourcingChatThread,
  loadSourcingWorkspace,
  projectSourcingChecklistScan,
  removeSourcingStrategyFilter,
  renameSourcingChatThread,
  requestSourcingChatTurn,
  requestSourcingRun,
  requestSourcingRunRescore,
  restoreSourcingChatThread,
  saveSourcingChecklistTuning,
  setSourcingAnalysisSuggestionStatus,
  setSourcingStrategyApproval,
  stopSourcingChatTurn,
  stopSourcingRun,
  type SourcingChecklistTuningEdit,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  isSourcingChecklistSpec,
  sourcingChatAnswersSchema,
  sourcingChecklistFundingStages,
  sourcingChatEstimatePeoplePagePriceMilli,
  sourcingRunBatchSizeSchema,
  sourcingRunDefaultCreditCapMilli,
  sourcingRunRequestedMatchCountSchema,
  sourcingSearchCriterionWeights,
  type SourcingChatAnswer,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { refresh } from "next/cache";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  SourcingActionState,
  SourcingActivationActionState,
  SourcingAnalysisActionState,
  SourcingAnalysisSuggestionActionState,
  SourcingApprovalActionState,
  SourcingChatActionState,
  SourcingChatAnswerActionState,
  SourcingChatStopActionState,
  SourcingChecklistTuningActionState,
  SourcingRunActionState,
  SourcingRescoreActionState,
  SourcingRunStopActionState,
  SourcingThreadActionState,
} from "@/features/roles/sourcing-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

/**
 * Remove one filter chip by hand.
 *
 * The browser posts identifiers only -- `roleId`, `chipKey`, the version and
 * lock it computed the chip list against, and an idempotency key -- and never
 * a spec: `removeSourcingStrategyFilter` re-reads the workspace, removes the
 * chip and re-validates in pure code, and only then calls the guarded save
 * door.
 */

const maximumPostgresBigint = BigInt("9223372036854775807");
const decimalLockSchema = z
  .string()
  .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
  .refine((value) => BigInt(value) <= maximumPostgresBigint);

const activationInputSchema = z
  .object({
    roleId: z.uuid(),
    roleLockVersion: decimalLockSchema,
    timeZone: z.string().min(1).max(255),
    companyId: z.uuid(),
    roleBrainVersionId: z.uuid(),
    companyBrainVersionId: z.union([z.literal(""), z.uuid()]),
    strategyId: z.uuid(),
    strategyVersionId: z.uuid(),
    strategyLockVersion: decimalLockSchema,
    idempotencyKey: z.uuid(),
  })
  .strict();

/** The posted view fence is passed unchanged to the protected transition. */
export async function activateRoleForSourcingAction(
  _previousState: SourcingActivationActionState,
  formData: FormData,
): Promise<SourcingActivationActionState> {
  const actor = await requireActiveMember();
  const input = activationInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "roleId",
        "roleLockVersion",
        "timeZone",
        "companyId",
        "roleBrainVersionId",
        "companyBrainVersionId",
        "strategyId",
        "strategyVersionId",
        "strategyLockVersion",
        "idempotencyKey",
      ]),
    ),
  );
  if (!input.success)
    return Object.freeze({ status: "error", code: "invalid-request" });
  const data = input.data;
  const result = await executeSourcingCommand((database) =>
    activateRoleForSourcing(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: data.roleId,
      expectedRoleLockVersion: BigInt(data.roleLockVersion),
      reviewedTimeZone: data.timeZone,
      expectedCompanyId: data.companyId,
      expectedRoleBrainVersionId: data.roleBrainVersionId,
      expectedCompanyBrainVersionId: data.companyBrainVersionId || null,
      expectedStrategyId: data.strategyId,
      expectedStrategyVersionId: data.strategyVersionId,
      expectedStrategyLockVersion: BigInt(data.strategyLockVersion),
      idempotencyKey: data.idempotencyKey,
      correlationId: randomUUID(),
    }),
  );
  if (result === null)
    return Object.freeze({ status: "error", code: "unavailable" });
  if (result.outcome === "actor_forbidden") return redirect("/not-authorized");
  if (result.outcome === "activated" || result.outcome === "replayed") {
    refresh();
    return Object.freeze({ status: "success" });
  }
  if (result.outcome === "conflict") {
    refresh();
  }
  const codes = {
    invalid_request: "invalid-request",
    conflict: "conflict",
    role_not_found: "not-found",
    role_inactive: "role-inactive",
    company_inactive: "company-inactive",
    time_zone_missing: "time-zone-missing",
    role_brain_not_approved: "role-brain-not-approved",
    strategy_not_approved: "strategy-not-approved",
    strategy_empty: "strategy-empty",
  } as const;
  return Object.freeze({ status: "error", code: codes[result.outcome] });
}
const maximumChipKeyLength = 600;

const removeChipInputSchema = z
  .object({
    chipKey: z.string().min(1).max(maximumChipKeyLength),
    /** Empty before a Role's strategy has been opened by anything. */
    currentVersionId: z.union([z.literal(""), z.uuid()]),
    idempotencyKey: z.uuid(),
    lockVersion: z.union([
      z.literal(""),
      z
        .string()
        .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
        .refine((value) => BigInt(value) <= maximumPostgresBigint),
    ]),
    roleId: z.uuid(),
    /** PRO-327. The chat the chip is removed from. */
    threadId: z.uuid(),
  })
  .strict();

function exactFormData(
  formData: FormData,
  expectedKeys: ReadonlySet<string>,
): Record<string, FormDataEntryValue> | null {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== expectedKeys.size ||
    keys.some(
      (key) => !expectedKeys.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }

  return Object.fromEntries(keys.map((key) => [key, formData.get(key)!]));
}

async function executeSourcingCommand<T>(
  operation: (database: Database) => Promise<T>,
): Promise<T | null> {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await operation(database);
    await database.close();
    return result;
  } catch {
    await database?.close().catch(() => undefined);
    return null;
  }
}

type SourcingSession = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

function state(
  value: Exclude<SourcingActionState, { status: "idle" }>,
): SourcingActionState {
  return Object.freeze(value);
}

export async function removeSourcingStrategyFilterAction(
  _previousState: SourcingActionState,
  formData: FormData,
): Promise<SourcingActionState> {
  const actor = await requireActiveMember();
  const input = removeChipInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "chipKey",
        "currentVersionId",
        "idempotencyKey",
        "lockVersion",
        "roleId",
        "threadId",
      ]),
    ),
  );
  if (!input.success) {
    return state({ code: "invalid-request", status: "error" });
  }

  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const result = await executeSourcingCommand(async (database) => {
    return removeSourcingStrategyFilter(database, {
      ...session,
      chipKey: input.data.chipKey,
      correlationId: randomUUID(),
      expectedCurrentVersionId:
        input.data.currentVersionId === "" ? null : input.data.currentVersionId,
      expectedLockVersion:
        input.data.lockVersion === "" ? null : BigInt(input.data.lockVersion),
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
    });
  });
  if (result === null) return state({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "sourcing_workspace_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_workspace_conflict":
        // A concurrent edit landed first: refresh so the CPL sees the chips
        // that are actually current rather than the ones this click was
        // computed against.
        refresh();
        return state({ code: "conflict", status: "error" });
      case "sourcing_workspace_role_locked":
        return state({ code: "role-locked", status: "error" });
      case "sourcing_workspace_role_brain_not_approved":
        return state({ code: "role-brain-not-approved", status: "error" });
      case "sourcing_workspace_role_not_found":
      case "sourcing_workspace_thread_not_found":
        return state({ code: "not-found", status: "error" });
      case "sourcing_workspace_thread_archived":
        refresh();
        return state({ code: "conflict", status: "error" });
      case "sourcing_workspace_filter_not_found":
        return state({ code: "not-found", status: "error" });
      case "sourcing_workspace_invalid_spec":
        return state({ code: "invalid-request", status: "error" });
    }
  }

  refresh();
  return state({
    lockVersion: result.lockVersion.toString(),
    status: "success",
    versionId: result.versionId,
    versionNumber: result.versionNumber,
  });
}

const maximumDefinitionNameLength = 80;
const maximumHeadcountGrowthPctPerYear = 500;
const maximumAllowanceMonths = 120;
const maximumRaisedWithinMonths = 120;
const definitionIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/u);
/** Requirement ids share the same stable, lowercase, hyphenated slug shape
 * `sourcingChecklistRequirementSchema` enforces. */
const requirementIdSchema = definitionIdSchema;

const tuningCommonSchema = z.object({
  currentVersionId: z.union([z.literal(""), z.uuid()]),
  idempotencyKey: z.uuid(),
  lockVersion: z.union([
    z.literal(""),
    z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
      .refine((value) => BigInt(value) <= maximumPostgresBigint),
  ]),
  roleId: z.uuid(),
  /** PRO-327. The chat the edit is about. */
  threadId: z.uuid(),
});

const allowanceMonthsFieldSchema = z.union([
  z.literal(""),
  z
    .string()
    .regex(/^[0-9]{1,3}$/u)
    .refine((value) => Number(value) <= maximumAllowanceMonths),
]);

const tuningAllowanceSchema = tuningCommonSchema
  .extend({
    allowanceMax: allowanceMonthsFieldSchema,
    allowanceMin: allowanceMonthsFieldSchema,
    kind: z.literal("allowance"),
    requirementId: requirementIdSchema,
  })
  .strict();
const tuningAllowanceKeys = new Set([
  "allowanceMax",
  "allowanceMin",
  "currentVersionId",
  "idempotencyKey",
  "kind",
  "lockVersion",
  "requirementId",
  "roleId",
  "threadId",
]);

const tuningWeightSchema = tuningCommonSchema
  .extend({
    criterionKey: z.string().min(1).max(maximumChipKeyLength),
    kind: z.literal("weight"),
    weight: z.enum(sourcingSearchCriterionWeights),
  })
  .strict();
const tuningWeightKeys = new Set([
  "criterionKey",
  "currentVersionId",
  "idempotencyKey",
  "kind",
  "lockVersion",
  "roleId",
  "threadId",
  "weight",
]);

/** A headcount bound is a positive integer of at most seven digits; empty
 * means no limit. The contract allows 0, but a company with no people is never
 * what a recruiter means, so the form does not offer it. */
const headcountFieldSchema = z.union([
  z.literal(""),
  z.string().regex(/^[1-9][0-9]{0,6}$/u),
]);

/** A "raised within" window is 1 to 120 whole months; empty means no
 * condition. The contract re-checks the range. */
const raisedWithinMonthsFieldSchema = z.union([
  z.literal(""),
  z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/u)
    .refine((value) => Number(value) <= maximumRaisedWithinMonths),
]);

/** The ticked funding stages as one comma-joined field, because
 * `exactFormData` admits each key exactly once. Empty means any stage; an
 * unknown, repeated or empty-segment stage is refused. */
const fundingStagesFieldSchema = z.union([
  z.literal(""),
  z
    .string()
    .max(160)
    .refine((value) => {
      const parts = value.split(",");
      return (
        new Set(parts).size === parts.length &&
        parts.every((part) =>
          (sourcingChecklistFundingStages as readonly string[]).includes(part),
        )
      );
    }),
]);

const tuningDefinitionSchema = tuningCommonSchema
  .extend({
    definitionId: definitionIdSchema,
    foundedAfter: z.union([z.literal(""), z.string().regex(/^[0-9]{4}$/u)]),
    fundingStages: fundingStagesFieldSchema,
    kind: z.literal("definition"),
    maxHeadcount: headcountFieldSchema,
    measured: z.enum(["while_there", "today"]),
    minHeadcount: headcountFieldSchema,
    minHeadcountGrowthPctPerYear: z
      .string()
      .regex(/^[0-9]{1,3}$/u)
      .refine((value) => Number(value) <= maximumHeadcountGrowthPctPerYear),
    minTotalRaisedUsdMillions: z.string().regex(/^[0-9]{1,6}$/u),
    name: z.string().trim().min(1).max(maximumDefinitionNameLength),
    notAcquired: z.enum(["false", "true"]),
    notPublic: z.enum(["false", "true"]),
    raisedWithinMonths: raisedWithinMonthsFieldSchema,
  })
  .strict()
  .refine(
    (value) =>
      value.minHeadcount === "" ||
      value.maxHeadcount === "" ||
      Number(value.minHeadcount) <= Number(value.maxHeadcount),
  );
const tuningDefinitionKeys = new Set([
  "currentVersionId",
  "definitionId",
  "foundedAfter",
  "fundingStages",
  "idempotencyKey",
  "kind",
  "lockVersion",
  "maxHeadcount",
  "measured",
  "minHeadcount",
  "minHeadcountGrowthPctPerYear",
  "minTotalRaisedUsdMillions",
  "name",
  "notAcquired",
  "notPublic",
  "raisedWithinMonths",
  "roleId",
  "threadId",
]);

/**
 * S5a (PRO-303). Saves one checklist tuning edit -- a requirement's
 * allowance, a preference's weight, or a company-fact definition's predicate
 * (folding S3-2's own `saveSourcingDefinitionAction` in, since all three now
 * share the one `saveSourcingChecklistTuning` use case and its `run_active`
 * refusal). The browser posts the whole edit as a strict, `kind`-discriminated
 * form, never a partial patch: `saveSourcingChecklistTuning` re-reads the
 * workspace, applies exactly the named edit in pure code, re-derives safe
 * narrowing and re-validates before saving a new version. When the Role's
 * newest completed run belongs to a checklist lineage, the same database
 * transaction also requests a zero-cost rescore -- this action does not
 * itself wake the outbox for that rescore, because
 * `request_sourcing_checklist_rescore` returns no outbox event id to wake
 * with; the generic periodic dispatcher still drains it on its own cadence.
 */
function tuningState(
  value: Exclude<SourcingChecklistTuningActionState, { status: "idle" }>,
): SourcingChecklistTuningActionState {
  return Object.freeze(value);
}

export async function saveSourcingChecklistTuningAction(
  _previousState: SourcingChecklistTuningActionState,
  formData: FormData,
): Promise<SourcingChecklistTuningActionState> {
  const actor = await requireActiveMember();
  const kind = formData.get("kind");
  const schema =
    kind === "allowance"
      ? tuningAllowanceSchema
      : kind === "weight"
        ? tuningWeightSchema
        : kind === "definition"
          ? tuningDefinitionSchema
          : null;
  const keys =
    kind === "allowance"
      ? tuningAllowanceKeys
      : kind === "weight"
        ? tuningWeightKeys
        : kind === "definition"
          ? tuningDefinitionKeys
          : null;
  if (schema === null || keys === null) {
    return tuningState({ code: "invalid-request", status: "error" });
  }
  const input = schema.safeParse(exactFormData(formData, keys));
  if (!input.success) {
    return tuningState({ code: "invalid-request", status: "error" });
  }
  const data = input.data;

  const edit: SourcingChecklistTuningEdit =
    data.kind === "allowance"
      ? {
          kind: "allowance" as const,
          max: data.allowanceMax === "" ? null : Number(data.allowanceMax),
          min: data.allowanceMin === "" ? null : Number(data.allowanceMin),
          requirementId: data.requirementId,
        }
      : data.kind === "weight"
        ? {
            criterionKey: data.criterionKey,
            kind: "preference_weight" as const,
            weight: data.weight,
          }
        : {
            definitionId: data.definitionId,
            kind: "definition" as const,
            name: data.name,
            predicate: {
              foundedAfter:
                data.foundedAfter === "" ? null : Number(data.foundedAfter),
              fundingStages:
                data.fundingStages === ""
                  ? null
                  : sourcingChecklistFundingStages.filter((stage) =>
                      data.fundingStages.split(",").includes(stage),
                    ),
              maxHeadcount:
                data.maxHeadcount === "" ? null : Number(data.maxHeadcount),
              measured: data.measured,
              minHeadcount:
                data.minHeadcount === "" ? null : Number(data.minHeadcount),
              minHeadcountGrowthPctPerYear: Number(
                data.minHeadcountGrowthPctPerYear,
              ),
              minTotalRaisedUsd:
                Number(data.minTotalRaisedUsdMillions) * 1_000_000,
              notAcquired: data.notAcquired === "true",
              notPublic: data.notPublic === "true",
              raisedWithinMonths:
                data.raisedWithinMonths === ""
                  ? null
                  : Number(data.raisedWithinMonths),
            },
          };

  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const result = await executeSourcingCommand(async (database) => {
    return saveSourcingChecklistTuning(database, {
      ...session,
      correlationId: randomUUID(),
      edit,
      expectedCurrentVersionId:
        data.currentVersionId === "" ? null : data.currentVersionId,
      expectedLockVersion:
        data.lockVersion === "" ? null : BigInt(data.lockVersion),
      idempotencyKey: data.idempotencyKey,
      roleId: data.roleId,
      strategyId: data.threadId,
    });
  });
  if (result === null)
    return tuningState({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "sourcing_workspace_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_workspace_conflict":
        refresh();
        return tuningState({ code: "conflict", status: "error" });
      case "sourcing_workspace_role_locked":
        return tuningState({ code: "role-locked", status: "error" });
      case "sourcing_workspace_role_brain_not_approved":
        return tuningState({
          code: "role-brain-not-approved",
          status: "error",
        });
      case "sourcing_workspace_role_not_found":
      case "sourcing_workspace_thread_not_found":
      case "sourcing_workspace_definition_not_found":
      case "sourcing_workspace_requirement_not_found":
      case "sourcing_workspace_criterion_not_found":
        return tuningState({ code: "not-found", status: "error" });
      case "sourcing_workspace_thread_archived":
        refresh();
        return tuningState({ code: "conflict", status: "error" });
      case "sourcing_workspace_invalid_spec":
        return tuningState({ code: "invalid-request", status: "error" });
      case "sourcing_workspace_run_active":
        return tuningState({ code: "run-active", status: "error" });
    }
  }

  refresh();
  return tuningState({
    lockVersion: result.lockVersion.toString(),
    rescoreTriggered: result.rescoreRunId !== null,
    status: "success",
    versionId: result.versionId,
    versionNumber: result.versionNumber,
  });
}

const approvalInputSchema = z
  .object({
    approved: z.enum(["false", "true"]),
    lockVersion: z.union([
      z.literal(""),
      z
        .string()
        .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
        .refine((value) => BigInt(value) <= maximumPostgresBigint),
    ]),
    roleId: z.uuid(),
    /** PRO-327. The chat whose current version is approved or withdrawn. */
    threadId: z.uuid(),
    versionId: z.uuid(),
  })
  .strict();

function approvalState(
  value: Exclude<SourcingApprovalActionState, { status: "idle" }>,
): SourcingApprovalActionState {
  return Object.freeze(value);
}

/**
 * Approve, or withdraw approval of, the Role's exact current strategy
 * version.
 *
 * The button is one form with an inverted hidden `approved` field, so a
 * conflict -- someone else's edit or chat turn landed first -- refreshes
 * the page exactly like a chip removal's does, before the CPL is told
 * anything: the card they see next already reflects who actually won.
 */
export async function setSourcingStrategyApprovalAction(
  _previousState: SourcingApprovalActionState,
  formData: FormData,
): Promise<SourcingApprovalActionState> {
  const actor = await requireActiveMember();
  const input = approvalInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["approved", "lockVersion", "roleId", "threadId", "versionId"]),
    ),
  );
  if (!input.success) {
    return approvalState({ code: "invalid-request", status: "error" });
  }

  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const result = await executeSourcingCommand(async (database) => {
    return setSourcingStrategyApproval(database, {
      ...session,
      approved: input.data.approved === "true",
      correlationId: randomUUID(),
      expectedCurrentVersionId: input.data.versionId,
      expectedLockVersion:
        input.data.lockVersion === "" ? null : BigInt(input.data.lockVersion),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
    });
  });
  if (result === null)
    return approvalState({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "sourcing_workspace_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_workspace_conflict":
        // A concurrent edit or approval landed first: refresh so the CPL sees
        // the version and pointer that are actually current.
        refresh();
        return approvalState({ code: "conflict", status: "error" });
      case "sourcing_workspace_role_locked":
        return approvalState({ code: "role-locked", status: "error" });
      case "sourcing_workspace_role_brain_not_approved":
        return approvalState({
          code: "role-brain-not-approved",
          status: "error",
        });
      case "sourcing_workspace_role_not_found":
      case "sourcing_workspace_thread_not_found":
        return approvalState({ code: "not-found", status: "error" });
      case "sourcing_workspace_thread_archived":
        refresh();
        return approvalState({ code: "conflict", status: "error" });
      case "sourcing_workspace_strategy_empty":
        return approvalState({ code: "strategy-empty", status: "error" });
      case "sourcing_workspace_run_active":
        return approvalState({ code: "run-active", status: "error" });
      case "sourcing_workspace_invalid_spec":
        return approvalState({ code: "invalid-request", status: "error" });
    }
  }

  refresh();
  return approvalState({
    approved: result.outcome === "approved",
    status: "success",
  });
}

const maximumChatMessageLength = 4000;

const sendMessageInputSchema = z
  .object({
    idempotencyKey: z.uuid(),
    message: z.string().trim().min(1).max(maximumChatMessageLength),
    roleId: z.uuid(),
    /** PRO-327. The chat the message goes to; empty when the Role had no open
     * chat when the Member loaded the page, so the first message opens one. */
    threadId: z.union([z.literal(""), z.uuid()]),
  })
  .strict();

function chatState(
  value: Exclude<SourcingChatActionState, { status: "idle" }>,
): SourcingChatActionState {
  return Object.freeze(value);
}

function chatRefusal(
  code:
    | "role_locked"
    | "sourcing_chat_turn_forbidden"
    | "sourcing_chat_turn_role_not_found"
    | "sourcing_chat_turn_thread_not_found",
  kind: "conflict" | "forbidden" | "not_found",
) {
  return Object.freeze({
    error: Object.freeze({ code, kind }),
    ok: false as const,
  });
}

const chatThreadNotFound = chatRefusal(
  "sourcing_chat_turn_thread_not_found",
  "not_found",
);

/**
 * The thread a message goes to: the one the form names. An empty id means the
 * Role had no open chat when the Member loaded the page; a thread is created
 * before its first turn rather than by it, so the first message opens the
 * Role's first one -- or goes to the chat that has appeared since, never a
 * second. The creating key is derived from the message's own, so a retried
 * send finds the thread already there instead of opening another.
 */
async function threadForMessage(
  database: Database,
  session: SourcingSession,
  roleId: string,
  threadId: string,
  idempotencyKey: string,
  correlationId: string,
  openFirstThread: boolean,
) {
  if (threadId !== "") {
    return Object.freeze({ ok: true as const, strategyId: threadId });
  }
  if (!openFirstThread) return chatThreadNotFound;
  const existing = await loadSourcingWorkspace(database, session, roleId, null);
  if (!existing.ok) {
    switch (existing.error.code) {
      case "sourcing_workspace_forbidden":
        return chatRefusal("sourcing_chat_turn_forbidden", "forbidden");
      case "sourcing_workspace_role_not_found":
        return chatRefusal("sourcing_chat_turn_role_not_found", "not_found");
      default:
        return chatThreadNotFound;
    }
  }
  if (existing.snapshot.strategyId !== null) {
    return Object.freeze({
      ok: true as const,
      strategyId: existing.snapshot.strategyId,
    });
  }
  const created = await createSourcingChatThread(database, {
    ...session,
    correlationId,
    idempotencyKey: `thread:${idempotencyKey}`,
    roleId,
  });
  if (created.ok) {
    return Object.freeze({ ok: true as const, strategyId: created.strategyId });
  }
  switch (created.error.code) {
    case "sourcing_workspace_forbidden":
      return chatRefusal("sourcing_chat_turn_forbidden", "forbidden");
    case "sourcing_workspace_role_locked":
      return chatRefusal("role_locked", "conflict");
    case "sourcing_workspace_role_not_found":
      return chatRefusal("sourcing_chat_turn_role_not_found", "not_found");
    default:
      return chatThreadNotFound;
  }
}

/**
 * Send a sourcing chat message.
 *
 * The idempotency key is minted per submission in the client, following
 * `sourcing-strategy.tsx`'s chip removal: a key shared across retries would
 * let a lost response for one message replay as the answer to another.
 * Success schedules the same outbox wake `saveCampaignSequenceAction`'s
 * sibling drafting request uses and refreshes the page; the chat's own
 * poller picks up the persisted turn once the worker answers it.
 */
export async function sendSourcingMessageAction(
  _previousState: SourcingChatActionState,
  formData: FormData,
): Promise<SourcingChatActionState> {
  const actor = await requireActiveMember();
  const input = sendMessageInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["idempotencyKey", "message", "roleId", "threadId"]),
    ),
  );
  if (!input.success) {
    return chatState({ code: "invalid-request", status: "error" });
  }

  const correlationId = randomUUID();
  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const result = await executeSourcingCommand(async (database) => {
    const thread = await threadForMessage(
      database,
      session,
      input.data.roleId,
      input.data.threadId,
      input.data.idempotencyKey,
      correlationId,
      true,
    );
    if (!thread.ok) return thread;
    return requestSourcingChatTurn(database, {
      ...session,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      message: input.data.message,
      roleId: input.data.roleId,
      strategyId: thread.strategyId,
    });
  });
  if (result === null)
    return chatState({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "sourcing_chat_turn_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_chat_turn_conflict":
        return chatState({ code: "turn-in-flight", status: "error" });
      case "role_brain_not_approved":
        return chatState({ code: "role-brain-not-approved", status: "error" });
      case "role_locked":
        return chatState({ code: "role-locked", status: "error" });
      case "sourcing_chat_turn_role_not_found":
      case "sourcing_chat_turn_thread_not_found":
        return chatState({ code: "not-found", status: "error" });
      case "sourcing_chat_turn_thread_archived":
        return chatState({ code: "not-found", status: "error" });
      case "sourcing_chat_turn_unavailable":
        return chatState({ code: "unavailable", status: "error" });
      // S4 (PRO-304): this action never sends `questionTurnId`/`answers`
      // yet -- answering a question bundle is S4b's UI -- so these two
      // refusals cannot actually occur here today. Mapped to the existing
      // catch-all rather than left unhandled, so a future caller that does
      // supply them fails closed on a real state instead of falling through
      // to the `ok: true` branch below.
      case "sourcing_chat_turn_answers_invalid":
      case "sourcing_chat_turn_question_stale":
      // A message turn is never refused for an empty strategy or as a retired
      // analysis; only an analysis is. Fails closed like the two above.
      case "sourcing_chat_turn_analysis_retired":
      case "sourcing_chat_turn_strategy_empty":
      case "sourcing_chat_turn_strategy_not_checklist":
        return chatState({ code: "invalid-request", status: "error" });
    }
  }

  scheduleCommittedOutboxWake({
    correlationId,
    outboxEventId: result.turn.outboxEventId,
  });
  refresh();
  return chatState({ status: "sent" });
}

const stopMessageInputSchema = z
  .object({
    roleId: z.uuid(),
    threadId: z.uuid(),
    turnId: z.uuid(),
  })
  .strict();

function chatStopState(
  value: Exclude<SourcingChatStopActionState, { status: "idle" }>,
): SourcingChatStopActionState {
  return Object.freeze(value);
}

/**
 * PRO-454. Stop a message before the agent finishes it.
 *
 * The browser names the Role, the chat and the turn and nothing else; the door
 * checks that the turn belongs to that chat and Role and that the Member may
 * act on it. Success returns the Member's own words so the composer can put
 * them back, and refreshes the page so the turn leaves the conversation.
 * Pressing Stop on a turn that finished first is refused rather than undone;
 * the refresh then shows its answer.
 */
export async function stopSourcingMessageAction(
  _previousState: SourcingChatStopActionState,
  formData: FormData,
): Promise<SourcingChatStopActionState> {
  const actor = await requireActiveMember();
  const input = stopMessageInputSchema.safeParse(
    exactFormData(formData, new Set(["roleId", "threadId", "turnId"])),
  );
  if (!input.success) {
    return chatStopState({ code: "invalid-request", status: "error" });
  }

  const result = await executeSourcingCommand((database) =>
    stopSourcingChatTurn(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
      turnId: input.data.turnId,
    }),
  );
  if (result === null) {
    return chatStopState({ code: "unavailable", status: "error" });
  }

  if (!result.ok) {
    if (result.error.code === "sourcing_chat_turn_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_chat_turn_already_settled":
        refresh();
        return chatStopState({ code: "already-finished", status: "error" });
      case "sourcing_chat_turn_not_found":
        return chatStopState({ code: "not-found", status: "error" });
      case "role_locked":
        return chatStopState({ code: "role-locked", status: "error" });
      case "sourcing_chat_turn_invalid":
        return chatStopState({ code: "invalid-request", status: "error" });
    }
  }

  refresh();
  return chatStopState({
    memberMessage: result.memberMessage,
    status: "stopped",
  });
}

const analyzeInputSchema = z
  .object({
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
    threadId: z.uuid(),
  })
  .strict();

function analysisState(
  value: Exclude<SourcingAnalysisActionState, { status: "idle" }>,
): SourcingAnalysisActionState {
  return Object.freeze(value);
}

/**
 * PRO-467. Ask for an AI analysis of the chat's current strategy before the
 * Member approves it.
 *
 * The browser names the chat and a per-submission idempotency key and nothing
 * else: the analysis is a sourcing chat turn of kind `analysis`, so the words
 * of the turn are fixed in the database and no version is ever written. It
 * hands off exactly like `sendSourcingMessageAction` -- the persisted turn is
 * woken through the outbox -- but it is not conversation: the Sourcing tab's
 * poller follows it and the analysis dialog shows its progress and result.
 */
export async function analyzeSourcingStrategyAction(
  _previousState: SourcingAnalysisActionState,
  formData: FormData,
): Promise<SourcingAnalysisActionState> {
  const actor = await requireActiveMember();
  const input = analyzeInputSchema.safeParse(
    exactFormData(formData, new Set(["idempotencyKey", "roleId", "threadId"])),
  );
  if (!input.success) {
    return analysisState({ code: "invalid-request", status: "error" });
  }

  const correlationId = randomUUID();
  const result = await executeSourcingCommand((database) =>
    requestSourcingChatTurn(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      kind: "analysis",
      message: "",
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
    }),
  );
  if (result === null) {
    return analysisState({ code: "unavailable", status: "error" });
  }

  if (!result.ok) {
    if (result.error.code === "sourcing_chat_turn_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_chat_turn_conflict":
        return analysisState({ code: "turn-in-flight", status: "error" });
      case "role_brain_not_approved":
        return analysisState({
          code: "role-brain-not-approved",
          status: "error",
        });
      case "role_locked":
        return analysisState({ code: "role-locked", status: "error" });
      case "sourcing_chat_turn_strategy_empty":
        return analysisState({ code: "strategy-empty", status: "error" });
      case "sourcing_chat_turn_strategy_not_checklist":
        return analysisState({
          code: "strategy-not-checklist",
          status: "error",
        });
      case "sourcing_chat_turn_role_not_found":
      case "sourcing_chat_turn_thread_not_found":
      case "sourcing_chat_turn_thread_archived":
        return analysisState({ code: "not-found", status: "error" });
      case "sourcing_chat_turn_unavailable":
      case "sourcing_chat_turn_analysis_retired":
        return analysisState({ code: "unavailable", status: "error" });
      // An analysis posts neither a question turn nor answers, so these two
      // cannot occur; they fail closed rather than fall through to success.
      case "sourcing_chat_turn_answers_invalid":
      case "sourcing_chat_turn_question_stale":
        return analysisState({ code: "invalid-request", status: "error" });
    }
  }

  scheduleCommittedOutboxWake({
    correlationId,
    outboxEventId: result.turn.outboxEventId,
  });
  refresh();
  return analysisState({ status: "sent" });
}

const analysisSuggestionInputSchema = z
  .object({
    roleId: z.uuid(),
    suggestionId: z.uuid(),
    threadId: z.uuid(),
  })
  .strict();

function suggestionState(
  value: Exclude<SourcingAnalysisSuggestionActionState, { status: "idle" }>,
): SourcingAnalysisSuggestionActionState {
  return Object.freeze(value);
}

type SuggestionWorkspaceErrorCode =
  | "sourcing_analysis_suggestion_applied"
  | "sourcing_analysis_suggestion_dismissed"
  | "sourcing_analysis_suggestion_not_found"
  | "sourcing_analysis_suggestion_stale"
  | "sourcing_workspace_conflict"
  | "sourcing_workspace_forbidden"
  | "sourcing_workspace_invalid_spec"
  | "sourcing_workspace_role_brain_not_approved"
  | "sourcing_workspace_role_locked"
  | "sourcing_workspace_role_not_found"
  | "sourcing_workspace_thread_archived"
  | "sourcing_workspace_thread_not_found";

/** One place maps a refusal of either suggestion command, so the two cannot
 * disagree about what a Member is told. */
function suggestionRefusal(
  code: SuggestionWorkspaceErrorCode,
): SourcingAnalysisSuggestionActionState {
  switch (code) {
    case "sourcing_workspace_forbidden":
      return redirect("/not-authorized");
    case "sourcing_analysis_suggestion_stale":
      // The checklist moved since the analysis: refresh so the Member sees
      // the version that is actually current.
      refresh();
      return suggestionState({ code: "stale", status: "error" });
    case "sourcing_workspace_conflict":
    case "sourcing_workspace_thread_archived":
      refresh();
      return suggestionState({ code: "conflict", status: "error" });
    case "sourcing_analysis_suggestion_dismissed":
      refresh();
      return suggestionState({ code: "dismissed", status: "error" });
    case "sourcing_analysis_suggestion_applied":
      refresh();
      return suggestionState({ code: "applied", status: "error" });
    case "sourcing_analysis_suggestion_not_found":
    case "sourcing_workspace_role_not_found":
    case "sourcing_workspace_thread_not_found":
      return suggestionState({ code: "not-found", status: "error" });
    case "sourcing_workspace_role_locked":
      return suggestionState({ code: "role-locked", status: "error" });
    case "sourcing_workspace_role_brain_not_approved":
      return suggestionState({
        code: "role-brain-not-approved",
        status: "error",
      });
    case "sourcing_workspace_invalid_spec":
      return suggestionState({ code: "invalid-request", status: "error" });
  }
}

/**
 * PRO-467. Apply one suggestion of an analysis to the chat's strategy.
 *
 * The browser names the Role, the chat and the suggestion and nothing else:
 * `applySourcingAnalysisSuggestion` re-reads the workspace, re-derives the
 * change onto the version that is current now, validates it as a chat turn's
 * spec is validated, and saves it as a new version through the edit door.
 * Applying to an approved strategy withdraws the approval, as any edit does.
 */
export async function applySourcingAnalysisSuggestionAction(
  _previousState: SourcingAnalysisSuggestionActionState,
  formData: FormData,
): Promise<SourcingAnalysisSuggestionActionState> {
  const actor = await requireActiveMember();
  const input = analysisSuggestionInputSchema.safeParse(
    exactFormData(formData, new Set(["roleId", "suggestionId", "threadId"])),
  );
  if (!input.success) {
    return suggestionState({ code: "invalid-request", status: "error" });
  }

  const result = await executeSourcingCommand((database) =>
    applySourcingAnalysisSuggestion(
      database,
      { now: () => new Date() },
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId: randomUUID(),
        roleId: input.data.roleId,
        strategyId: input.data.threadId,
        suggestionId: input.data.suggestionId,
      },
    ),
  );
  if (result === null) {
    return suggestionState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return suggestionRefusal(result.error.code);

  refresh();
  return suggestionState({
    result: "applied",
    status: "success",
    versionNumber: result.versionNumber,
  });
}

const analysisSuggestionStatusInputSchema = z
  .object({
    roleId: z.uuid(),
    status: z.enum(["dismissed", "pending"]),
    suggestionId: z.uuid(),
    threadId: z.uuid(),
  })
  .strict();

/**
 * PRO-467. Dismiss one suggestion of an analysis, or undo a dismissal. A
 * dismissed suggestion changes nothing in the strategy; it only stops asking.
 */
export async function setSourcingAnalysisSuggestionStatusAction(
  _previousState: SourcingAnalysisSuggestionActionState,
  formData: FormData,
): Promise<SourcingAnalysisSuggestionActionState> {
  const actor = await requireActiveMember();
  const input = analysisSuggestionStatusInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["roleId", "status", "suggestionId", "threadId"]),
    ),
  );
  if (!input.success) {
    return suggestionState({ code: "invalid-request", status: "error" });
  }

  const result = await executeSourcingCommand((database) =>
    setSourcingAnalysisSuggestionStatus(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
      status: input.data.status,
      strategyId: input.data.threadId,
      suggestionId: input.data.suggestionId,
    }),
  );
  if (result === null) {
    return suggestionState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return suggestionRefusal(result.error.code);

  refresh();
  return suggestionState({
    result: result.status === "dismissed" ? "dismissed" : "restored",
    status: "success",
  });
}

// Three answers of the longest typed text, with the escaping that text may need.
const maximumAnswersJsonLength = 4_000;

const answerQuestionsInputSchema = z
  .object({
    /** JSON-encoded `SourcingChatAnswer[]`, re-validated against
     * `sourcingChatAnswersSchema` below rather than trusted from this shape
     * alone -- the browser posts a bounded string, never a typed field, so
     * `exactFormData` can keep treating every action's fields as plain form
     * values. */
    answers: z.string().min(1).max(maximumAnswersJsonLength),
    idempotencyKey: z.uuid(),
    questionTurnId: z.uuid(),
    roleId: z.uuid(),
    /** PRO-327. The chat the question was asked in. */
    threadId: z.uuid(),
  })
  .strict();

function chatAnswerState(
  value: Exclude<SourcingChatAnswerActionState, { status: "idle" }>,
): SourcingChatAnswerActionState {
  return Object.freeze(value);
}

/**
 * Answer a bundled clarifying question the agent asked instead of guessing.
 *
 * The browser posts the exact question turn it is answering and its chosen
 * option ids only, JSON-encoded and re-validated here against
 * `sourcingChatAnswersSchema`: `private.request_sourcing_chat_turn`'s
 * answering overload is the one place that resolves an option id back to its
 * stored prompt and label text, so a stale or malformed answer set is refused
 * rather than trusted from the browser's own render of the bundle.
 */
export async function answerSourcingChatQuestionsAction(
  _previousState: SourcingChatAnswerActionState,
  formData: FormData,
): Promise<SourcingChatAnswerActionState> {
  const actor = await requireActiveMember();
  const input = answerQuestionsInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "answers",
        "idempotencyKey",
        "questionTurnId",
        "roleId",
        "threadId",
      ]),
    ),
  );
  if (!input.success) {
    return chatAnswerState({ code: "invalid-request", status: "error" });
  }

  let parsedAnswers: readonly SourcingChatAnswer[];
  try {
    const decoded = sourcingChatAnswersSchema.safeParse(
      JSON.parse(input.data.answers),
    );
    if (!decoded.success) {
      return chatAnswerState({ code: "answers-invalid", status: "error" });
    }
    parsedAnswers = decoded.data;
  } catch {
    return chatAnswerState({ code: "answers-invalid", status: "error" });
  }

  const correlationId = randomUUID();
  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  const result = await executeSourcingCommand(async (database) => {
    // Answering responds to a turn that already lives on a thread.
    const thread = await threadForMessage(
      database,
      session,
      input.data.roleId,
      input.data.threadId,
      input.data.idempotencyKey,
      correlationId,
      false,
    );
    if (!thread.ok) return thread;
    const strategyId = thread.strategyId;
    return requestSourcingChatTurn(database, {
      ...session,
      answers: parsedAnswers,
      correlationId,
      idempotencyKey: input.data.idempotencyKey,
      message: "",
      questionTurnId: input.data.questionTurnId,
      roleId: input.data.roleId,
      strategyId,
    });
  });
  if (result === null)
    return chatAnswerState({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "sourcing_chat_turn_forbidden") {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_chat_turn_conflict":
        return chatAnswerState({ code: "turn-in-flight", status: "error" });
      case "role_brain_not_approved":
        return chatAnswerState({
          code: "role-brain-not-approved",
          status: "error",
        });
      case "role_locked":
        return chatAnswerState({ code: "role-locked", status: "error" });
      case "sourcing_chat_turn_role_not_found":
      case "sourcing_chat_turn_thread_not_found":
        return chatAnswerState({ code: "not-found", status: "error" });
      case "sourcing_chat_turn_thread_archived":
        return chatAnswerState({ code: "not-found", status: "error" });
      case "sourcing_chat_turn_unavailable":
        return chatAnswerState({ code: "unavailable", status: "error" });
      case "sourcing_chat_turn_question_stale":
        return chatAnswerState({
          code: "question-turn-stale",
          status: "error",
        });
      case "sourcing_chat_turn_answers_invalid":
        return chatAnswerState({ code: "answers-invalid", status: "error" });
      // Only an analysis is refused for an empty strategy or as retired; an
      // answer always follows a turn that asked, so this cannot occur. Fails
      // closed.
      case "sourcing_chat_turn_analysis_retired":
      case "sourcing_chat_turn_strategy_empty":
      case "sourcing_chat_turn_strategy_not_checklist":
        return chatAnswerState({ code: "invalid-request", status: "error" });
    }
  }

  scheduleCommittedOutboxWake({
    correlationId,
    outboxEventId: result.turn.outboxEventId,
  });
  refresh();
  return chatAnswerState({ status: "sent" });
}

const runInputSchema = z
  .object({
    /** S4 (PRO-304). Present only when the CPL confirmed the Run dialog's
     * "will likely stop at the cap" acknowledgement; the server, not the
     * browser, decides whether that acknowledgement was actually required. */
    acknowledgeCreditCap: z.literal("1").optional(),
    batchSize: z.coerce.number().pipe(sourcingRunBatchSizeSchema).optional(),
    idempotencyKey: z.uuid(),
    requestedMatchCount: z.coerce
      .number()
      .pipe(sourcingRunRequestedMatchCountSchema)
      .optional(),
    roleId: z.uuid(),
    /** PRO-327. The chat whose current version is searched. */
    threadId: z.uuid(),
  })
  .strict();

function runState(
  value: Exclude<SourcingRunActionState, { status: "idle" }>,
): SourcingRunActionState {
  return Object.freeze(value);
}

const runBatchSizeKeys = [
  "batchSize",
  "idempotencyKey",
  "roleId",
  "threadId",
] as const;
const runMatchCountKeys = [
  "idempotencyKey",
  "requestedMatchCount",
  "roleId",
  "threadId",
] as const;

/**
 * Request one bounded sourcing search.
 *
 * The browser posts identifiers and the chosen batch size only, never a
 * spec: this action re-reads the workspace fresh -- the same door the tab
 * itself reads through -- and compiles `providerQuery` from that read's
 * current version, so a stale browser pointer can never smuggle an outdated
 * or fabricated filter set into `request_sourcing_run`. The worker recompiles
 * the pinned spec again at claim time and is the actual authority; this
 * compile exists only so the durable request row carries the query it asked
 * for.
 *
 * S4 (PRO-304). For a checklist version, the server re-projects the chosen
 * "Matches to find" count from the workspace's own `latestEstimate` -- never
 * a posted figure -- and refuses `credit-cap-acknowledgement-required` when
 * that projection exceeds the run's fixed credit cap and the request carries
 * no acknowledgement. The Run confirmation dialog exists to supply exactly
 * that acknowledgement; the cap itself never moves.
 */
export async function runSourcingSearchAction(
  _previousState: SourcingRunActionState,
  formData: FormData,
): Promise<SourcingRunActionState> {
  const actor = await requireActiveMember();
  const input = runInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([...runBatchSizeKeys, "acknowledgeCreditCap"]),
    ) ??
      exactFormData(formData, new Set(runBatchSizeKeys)) ??
      exactFormData(
        formData,
        new Set([...runMatchCountKeys, "acknowledgeCreditCap"]),
      ) ??
      exactFormData(formData, new Set(runMatchCountKeys)),
  );
  if (!input.success) {
    return runState({ code: "invalid-request", status: "error" });
  }

  const correlationId = randomUUID();
  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };

  const result = await executeSourcingCommand(async (database) => {
    const workspace = await loadSourcingWorkspace(
      database,
      session,
      input.data.roleId,
      input.data.threadId,
    );
    if (!workspace.ok) return workspace;
    if (
      workspace.snapshot.currentVersion === null ||
      workspace.snapshot.strategyId === null
    ) {
      return Object.freeze({
        error: Object.freeze({
          code: "sourcing_strategy_not_approved" as const,
          kind: "forbidden" as const,
        }),
        ok: false as const,
      });
    }

    const compiled = compileSourcingSearch(
      workspace.snapshot.currentVersion.spec,
      {
        asOfDateUtc: new Date().toISOString().slice(0, 10),
      },
    );
    if (!compiled.ok) {
      return Object.freeze({
        error: Object.freeze({
          code: "sourcing_run_spec_invalid" as const,
          kind: "validation" as const,
        }),
        ok: false as const,
      });
    }

    // The re-read current version's own kind decides the branch -- never the
    // posted field, which a stale or mismatched client render could get
    // wrong.
    const isChecklist = isSourcingChecklistSpec(
      workspace.snapshot.currentVersion.spec,
    );
    if (isChecklist && input.data.requestedMatchCount === undefined) {
      return Object.freeze({
        error: Object.freeze({
          code: "sourcing_run_conflict" as const,
          kind: "conflict" as const,
        }),
        ok: false as const,
      });
    }
    if (!isChecklist && input.data.batchSize === undefined) {
      return Object.freeze({
        error: Object.freeze({
          code: "sourcing_run_conflict" as const,
          kind: "conflict" as const,
        }),
        ok: false as const,
      });
    }

    // S4 (PRO-304). Only a checklist version's own scan has a credit cap to
    // acknowledge; a legacy batch-size run is unaffected. An estimate that
    // found zero matches projects nothing (`projectSourcingChecklistScan`
    // returns null for a zero rate), so there is nothing to acknowledge.
    if (isChecklist && workspace.snapshot.latestEstimate !== null) {
      const estimate = workspace.snapshot.latestEstimate;
      const matchesPer100 =
        estimate.sampleSize > 0
          ? (estimate.matchCount * 100) / estimate.sampleSize
          : 0;
      const projection = projectSourcingChecklistScan({
        companyCreditsPerPageMilli: estimate.companyCreditsMilli,
        matchesPer100,
        pageCreditsMilli: sourcingChatEstimatePeoplePagePriceMilli,
        requestedMatchCount: input.data.requestedMatchCount!,
      });
      if (
        projection !== null &&
        projection.creditsMilli > sourcingRunDefaultCreditCapMilli &&
        input.data.acknowledgeCreditCap !== "1"
      ) {
        return Object.freeze({
          error: Object.freeze({
            code: "sourcing_run_credit_cap_acknowledgement_required" as const,
            kind: "conflict" as const,
          }),
          ok: false as const,
        });
      }
    }

    return requestSourcingRun(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      batchSize: isChecklist ? 100 : input.data.batchSize!,
      correlationId,
      creditCapMilli: isChecklist ? sourcingRunDefaultCreditCapMilli : null,
      idempotencyKey: input.data.idempotencyKey,
      // S5a (PRO-303): a fresh root run always compiles at today's own
      // UTC date -- only a continuation (never requested by this action)
      // inherits an older pinned date.
      poolAsOfDateUtc: new Date().toISOString().slice(0, 10),
      providerQuery: compiled.value,
      requestedMatchCount: isChecklist
        ? (input.data.requestedMatchCount ?? null)
        : null,
      roleId: input.data.roleId,
      strategyId: workspace.snapshot.strategyId,
      versionId: workspace.snapshot.currentVersionId!,
      versionLockVersion: workspace.snapshot.lockVersion,
    });
  });
  if (result === null)
    return runState({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (
      result.error.code === "sourcing_workspace_forbidden" ||
      result.error.code === "sourcing_run_forbidden"
    ) {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_run_conflict":
        refresh();
        return runState({ code: "conflict", status: "error" });
      case "sourcing_run_not_approved":
      case "sourcing_strategy_not_approved":
        return runState({ code: "strategy-not-approved", status: "error" });
      case "sourcing_run_role_not_found":
      case "sourcing_workspace_role_not_found":
      case "sourcing_workspace_thread_not_found":
      case "sourcing_run_thread_not_found":
        return runState({ code: "not-found", status: "error" });
      case "sourcing_run_thread_archived":
        refresh();
        return runState({ code: "conflict", status: "error" });
      case "sourcing_run_spec_invalid":
        return runState({ code: "invalid-request", status: "error" });
      case "sourcing_run_credit_cap_acknowledgement_required":
        return runState({
          code: "credit-cap-acknowledgement-required",
          status: "error",
        });
      case "role_brain_not_approved":
        return runState({ code: "role-brain-not-approved", status: "error" });
      case "role_locked":
        return runState({ code: "role-locked", status: "error" });
      case "run_active":
        return runState({ code: "run-active", status: "error" });
      // S5a (PRO-303): unreachable through this action -- it never posts a
      // `parentRunId`, so the door's continuation branch never runs. Find N
      // more's own action (S5b) is what can actually reach these.
      case "sourcing_run_continuation_unavailable":
      case "sourcing_run_pool_changed":
        return runState({ code: "conflict", status: "error" });
      // PRO-485: only an Exa run can be refused these; this action requests a
      // Crust run, and the Exa actions are PRO-488 and PRO-489.
      case "sourcing_run_plan_missing":
      case "sourcing_run_plan_exhausted":
        return runState({ code: "conflict", status: "error" });
    }
  }

  // A replay's request already had its outbox row dispatched or is already
  // due its own periodic sweep; there is nothing fresh to wake.
  if (result.run.outboxEventId !== null) {
    scheduleCommittedOutboxWake({
      correlationId,
      outboxEventId: result.run.outboxEventId,
    });
  }
  refresh();
  return runState({ status: "queued" });
}

const findMoreInputSchema = z
  .object({
    acknowledgeCreditCap: z.literal("1").optional(),
    idempotencyKey: z.uuid(),
    requestedMatchCount: z.coerce
      .number()
      .pipe(sourcingRunRequestedMatchCountSchema),
    roleId: z.uuid(),
    /** PRO-327. The chat whose newest completed run is continued. */
    threadId: z.uuid(),
  })
  .strict();

/**
 * S5a (PRO-303). Continues the chat's newest completed checklist run's own
 * stored provider cursor into a child run ("Find N more"). Like `run
 * SourcingSearchAction`, the browser posts identifiers and the chosen match
 * count only: this re-reads the workspace fresh, compiles the current spec
 * at the lineage's own pinned `lineageScanPoolAsOfDate` (never today's date,
 * unlike a fresh root run -- a continuation's cursor describes that exact
 * query), and applies the same credit-cap acknowledgement rule Run does. The
 * request door itself is the authority on whether the parent still qualifies
 * (its newest-run, cursor and stopped-paged-ancestor checks) and on whether
 * the compiled query still matches the lineage's own paged query byte for
 * byte (`pool_changed`); this action's own guard below only covers the
 * simpler case of there being no completed run to continue at all.
 */
export async function findMoreSourcingMatchesAction(
  _previousState: SourcingRunActionState,
  formData: FormData,
): Promise<SourcingRunActionState> {
  const actor = await requireActiveMember();
  const input = findMoreInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "acknowledgeCreditCap",
        "idempotencyKey",
        "requestedMatchCount",
        "roleId",
        "threadId",
      ]),
    ) ??
      exactFormData(
        formData,
        new Set([
          "idempotencyKey",
          "requestedMatchCount",
          "roleId",
          "threadId",
        ]),
      ),
  );
  if (!input.success) {
    return runState({ code: "invalid-request", status: "error" });
  }

  const correlationId = randomUUID();
  const session = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };

  const result = await executeSourcingCommand(async (database) => {
    const workspace = await loadSourcingWorkspace(
      database,
      session,
      input.data.roleId,
      input.data.threadId,
    );
    if (!workspace.ok) return workspace;
    const currentVersion = workspace.snapshot.currentVersion;
    const latestRun = workspace.snapshot.latestRun;
    const strategyId = workspace.snapshot.strategyId;
    if (
      strategyId === null ||
      currentVersion === null ||
      latestRun === null ||
      !isSourcingChecklistSpec(currentVersion.spec)
    ) {
      return Object.freeze({
        error: Object.freeze({
          code: "sourcing_run_continuation_unavailable" as const,
          kind: "conflict" as const,
        }),
        ok: false as const,
      });
    }

    // The continuation inherits the lineage's own pinned compile date
    // (never today's), so its cursor keeps describing the same query; the
    // request door overrides whatever is posted here with the parent's own
    // stored date regardless, but a real date is still required to pass its
    // shape checks.
    const poolAsOfDateUtc =
      latestRun.lineageScanPoolAsOfDate ??
      new Date().toISOString().slice(0, 10);
    const compiled = compileSourcingSearch(currentVersion.spec, {
      asOfDateUtc: poolAsOfDateUtc,
    });
    if (!compiled.ok) {
      return Object.freeze({
        error: Object.freeze({
          code: "sourcing_run_spec_invalid" as const,
          kind: "validation" as const,
        }),
        ok: false as const,
      });
    }

    // S4 (PRO-304)'s own credit-cap acknowledgement rule, reused here: an
    // estimate that cannot be projected (none yet, or a zero-match sample)
    // never blocks Find N more.
    if (workspace.snapshot.latestEstimate !== null) {
      const estimate = workspace.snapshot.latestEstimate;
      const matchesPer100 =
        estimate.sampleSize > 0
          ? (estimate.matchCount * 100) / estimate.sampleSize
          : 0;
      const projection = projectSourcingChecklistScan({
        companyCreditsPerPageMilli: estimate.companyCreditsMilli,
        matchesPer100,
        pageCreditsMilli: sourcingChatEstimatePeoplePagePriceMilli,
        requestedMatchCount: input.data.requestedMatchCount,
      });
      if (
        projection !== null &&
        projection.creditsMilli > sourcingRunDefaultCreditCapMilli &&
        input.data.acknowledgeCreditCap !== "1"
      ) {
        return Object.freeze({
          error: Object.freeze({
            code: "sourcing_run_credit_cap_acknowledgement_required" as const,
            kind: "conflict" as const,
          }),
          ok: false as const,
        });
      }
    }

    return requestSourcingRun(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      batchSize: 100,
      correlationId,
      creditCapMilli: sourcingRunDefaultCreditCapMilli,
      idempotencyKey: input.data.idempotencyKey,
      parentRunId: latestRun.id,
      poolAsOfDateUtc,
      providerQuery: compiled.value,
      requestedMatchCount: input.data.requestedMatchCount,
      roleId: input.data.roleId,
      strategyId,
      versionId: workspace.snapshot.currentVersionId!,
      versionLockVersion: workspace.snapshot.lockVersion,
    });
  });
  if (result === null)
    return runState({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (
      result.error.code === "sourcing_workspace_forbidden" ||
      result.error.code === "sourcing_run_forbidden"
    ) {
      return redirect("/not-authorized");
    }
    switch (result.error.code) {
      case "sourcing_run_conflict":
        refresh();
        return runState({ code: "conflict", status: "error" });
      case "sourcing_run_not_approved":
      case "sourcing_strategy_not_approved":
        return runState({ code: "strategy-not-approved", status: "error" });
      case "sourcing_run_role_not_found":
      case "sourcing_workspace_role_not_found":
      case "sourcing_workspace_thread_not_found":
      case "sourcing_run_thread_not_found":
        return runState({ code: "not-found", status: "error" });
      case "sourcing_run_thread_archived":
        refresh();
        return runState({ code: "conflict", status: "error" });
      case "sourcing_run_spec_invalid":
        return runState({ code: "invalid-request", status: "error" });
      case "sourcing_run_credit_cap_acknowledgement_required":
        return runState({
          code: "credit-cap-acknowledgement-required",
          status: "error",
        });
      case "role_brain_not_approved":
        return runState({ code: "role-brain-not-approved", status: "error" });
      case "role_locked":
        return runState({ code: "role-locked", status: "error" });
      case "run_active":
        return runState({ code: "run-active", status: "error" });
      case "sourcing_run_continuation_unavailable":
      case "sourcing_run_plan_exhausted":
        return runState({ code: "continuation-unavailable", status: "error" });
      case "sourcing_run_plan_missing":
        return runState({ code: "invalid-request", status: "error" });
      case "sourcing_run_pool_changed":
        return runState({ code: "pool-changed", status: "error" });
    }
  }

  if (result.run.outboxEventId !== null) {
    scheduleCommittedOutboxWake({
      correlationId,
      outboxEventId: result.run.outboxEventId,
    });
  }
  refresh();
  return runState({ status: "queued" });
}

const rescoreInputSchema = z
  .object({
    expectedEvaluationJobId: z.union([z.literal(""), z.uuid()]),
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
    runId: z.uuid(),
  })
  .strict();

/** Repair only the exact run's missing evaluations; the search is never repeated. */
export async function requestSourcingRunRescoreAction(
  _previousState: SourcingRescoreActionState,
  formData: FormData,
): Promise<SourcingRescoreActionState> {
  const actor = await requireActiveMember();
  const input = rescoreInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["expectedEvaluationJobId", "idempotencyKey", "roleId", "runId"]),
    ),
  );
  if (!input.success)
    return Object.freeze({ status: "error", code: "invalid-request" });

  const correlationId = randomUUID();
  const result = await executeSourcingCommand((database) =>
    requestSourcingRunRescore(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId,
      expectedEvaluationJobId: input.data.expectedEvaluationJobId || null,
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
      runId: input.data.runId,
    }),
  );
  if (result === null)
    return Object.freeze({ status: "error", code: "unavailable" });
  if (result.outcome === "actor_forbidden") return redirect("/not-authorized");
  if (result.outcome === "created" && result.outboxEventId !== null) {
    scheduleCommittedOutboxWake({
      correlationId,
      outboxEventId: result.outboxEventId,
    });
  }
  if (
    result.outcome === "created" ||
    result.outcome === "replayed" ||
    result.outcome === "completed" ||
    result.outcome === "already_complete"
  ) {
    refresh();
    if (result.outcome === "created" || result.outcome === "replayed") {
      return result.jobId === null
        ? Object.freeze({ status: "error", code: "unavailable" })
        : Object.freeze({
            status: "queued",
            jobId: result.jobId,
            runId: input.data.runId,
            expectedEvaluationJobId: input.data.expectedEvaluationJobId || null,
          });
    }
    return Object.freeze({ status: "complete" });
  }
  const codes = {
    invalid_request: "invalid-request",
    role_not_found: "not-found",
    role_inactive: "not-repairable",
    run_not_found: "not-found",
    run_active: "run-active",
    source_unavailable: "source-unavailable",
    not_repairable: "not-repairable",
    conflict: "conflict",
  } as const;
  return Object.freeze({ status: "error", code: codes[result.outcome] });
}

const stopRunInputSchema = z
  .object({ roleId: z.uuid(), runId: z.uuid() })
  .strict();

function runStopState(
  value: Exclude<SourcingRunStopActionState, { status: "idle" }>,
): SourcingRunStopActionState {
  return Object.freeze(value);
}

/**
 * PRO-454. Stop a search before it finishes, to save the provider credits the
 * rest of it would spend.
 *
 * The browser names the Role and the run; the door checks that the run belongs
 * to the Role and that the Member may act on it. A search that finished first
 * is refused rather than undone, and the refresh then shows its results.
 */
export async function stopSourcingRunAction(
  _previousState: SourcingRunStopActionState,
  formData: FormData,
): Promise<SourcingRunStopActionState> {
  const actor = await requireActiveMember();
  const input = stopRunInputSchema.safeParse(
    exactFormData(formData, new Set(["roleId", "runId"])),
  );
  if (!input.success) {
    return runStopState({ code: "invalid-request", status: "error" });
  }

  const result = await executeSourcingCommand((database) =>
    stopSourcingRun(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
      runId: input.data.runId,
    }),
  );
  if (result === null) {
    return runStopState({ code: "unavailable", status: "error" });
  }

  if (!result.ok) {
    switch (result.error.code) {
      case "sourcing_run_forbidden":
        return redirect("/not-authorized");
      case "sourcing_run_already_finished":
        refresh();
        return runStopState({ code: "already-finished", status: "error" });
      case "sourcing_run_not_found":
        return runStopState({ code: "not-found", status: "error" });
      case "sourcing_run_not_stoppable":
        return runStopState({ code: "not-stoppable", status: "error" });
      case "role_locked":
        return runStopState({ code: "role-locked", status: "error" });
      case "sourcing_run_invalid":
        return runStopState({ code: "invalid-request", status: "error" });
    }
  }

  refresh();
  return runStopState({ status: "stopped" });
}

// ---------------------------------------------------------------------------
// PRO-327: the chat selector's commands
// ---------------------------------------------------------------------------

function threadState(
  value: Exclude<SourcingThreadActionState, { status: "idle" }>,
): SourcingThreadActionState {
  return Object.freeze(value);
}

type SourcingThreadRefusalCode =
  | "sourcing_workspace_conflict"
  | "sourcing_workspace_forbidden"
  | "sourcing_workspace_invalid_spec"
  | "sourcing_workspace_role_locked"
  | "sourcing_workspace_role_not_found"
  | "sourcing_workspace_run_active"
  | "sourcing_workspace_thread_archived"
  | "sourcing_workspace_thread_limit"
  | "sourcing_workspace_thread_not_found"
  | "sourcing_workspace_turn_in_flight";

/** The one mapping from a thread door's refusal to what the chat selector reads. */
function threadRefusal(
  code: SourcingThreadRefusalCode,
): SourcingThreadActionState {
  if (code === "sourcing_workspace_forbidden") {
    return redirect("/not-authorized");
  }
  switch (code) {
    case "sourcing_workspace_conflict":
    case "sourcing_workspace_thread_archived":
      // Another Member's rename or archive landed first: show the chat list as it
      // is now, so the Member sees who won before being told they lost.
      refresh();
      return threadState({ code: "conflict", status: "error" });
    case "sourcing_workspace_invalid_spec":
      return threadState({ code: "invalid-request", status: "error" });
    case "sourcing_workspace_role_locked":
      return threadState({ code: "role-locked", status: "error" });
    case "sourcing_workspace_role_not_found":
    case "sourcing_workspace_thread_not_found":
      return threadState({ code: "not-found", status: "error" });
    case "sourcing_workspace_run_active":
      return threadState({ code: "run-active", status: "error" });
    case "sourcing_workspace_thread_limit":
      return threadState({ code: "thread-limit", status: "error" });
    case "sourcing_workspace_turn_in_flight":
      return threadState({ code: "turn-in-flight", status: "error" });
  }
}

function sourcingThreadHref(roleId: string, threadId: string | ""): Route {
  return (
    threadId === ""
      ? `/roles/${roleId}/sourcing`
      : `/roles/${roleId}/sourcing?thread=${threadId}`
  ) as Route;
}

const createThreadInputSchema = z
  .object({ idempotencyKey: z.uuid(), roleId: z.uuid() })
  .strict();

/**
 * Open a blank chat and land on it. Each press carries its own key, minted in
 * the client, so a lost response replays the chat it made rather than opening
 * a second.
 */
export async function createSourcingChatThreadAction(
  _previousState: SourcingThreadActionState,
  formData: FormData,
): Promise<SourcingThreadActionState> {
  const actor = await requireActiveMember();
  const input = createThreadInputSchema.safeParse(
    exactFormData(formData, new Set(["idempotencyKey", "roleId"])),
  );
  if (!input.success) {
    return threadState({ code: "invalid-request", status: "error" });
  }
  const result = await executeSourcingCommand((database) =>
    createSourcingChatThread(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      idempotencyKey: input.data.idempotencyKey,
      roleId: input.data.roleId,
    }),
  );
  if (result === null) {
    return threadState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return threadRefusal(result.error.code);
  refresh();
  return redirect(sourcingThreadHref(input.data.roleId, result.strategyId));
}

const renameThreadInputSchema = z
  .object({
    lockVersion: decimalLockSchema,
    roleId: z.uuid(),
    threadId: z.uuid(),
    // The database trims, bounds and rejects control characters; this only
    // keeps an absurd body out of the request.
    title: z.string().max(400),
  })
  .strict();

/** Rename an open chat on the lock the Member read it with. */
export async function renameSourcingChatThreadAction(
  _previousState: SourcingThreadActionState,
  formData: FormData,
): Promise<SourcingThreadActionState> {
  const actor = await requireActiveMember();
  const input = renameThreadInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["lockVersion", "roleId", "threadId", "title"]),
    ),
  );
  if (!input.success) {
    return threadState({ code: "invalid-request", status: "error" });
  }
  const result = await executeSourcingCommand((database) =>
    renameSourcingChatThread(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(input.data.lockVersion),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
      title: input.data.title,
    }),
  );
  if (result === null) {
    return threadState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return threadRefusal(result.error.code);
  refresh();
  return threadState({ status: "success" });
}

const archiveThreadInputSchema = z
  .object({
    /** The chat to land on afterwards; empty for none. */
    landOnThreadId: z.union([z.literal(""), z.uuid()]),
    roleId: z.uuid(),
    threadId: z.uuid(),
  })
  .strict();

/**
 * Close a chat's tab: archive it, refused while it has a turn or a search in
 * flight. On success the Member lands on the chat the selector chose, which is
 * the one they were already on when they closed a different tab.
 */
export async function archiveSourcingChatThreadAction(
  _previousState: SourcingThreadActionState,
  formData: FormData,
): Promise<SourcingThreadActionState> {
  const actor = await requireActiveMember();
  const input = archiveThreadInputSchema.safeParse(
    exactFormData(formData, new Set(["landOnThreadId", "roleId", "threadId"])),
  );
  if (!input.success) {
    return threadState({ code: "invalid-request", status: "error" });
  }
  const result = await executeSourcingCommand((database) =>
    archiveSourcingChatThread(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
    }),
  );
  if (result === null) {
    return threadState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return threadRefusal(result.error.code);
  refresh();
  return redirect(
    sourcingThreadHref(input.data.roleId, input.data.landOnThreadId),
  );
}

const restoreThreadInputSchema = z
  .object({ roleId: z.uuid(), threadId: z.uuid() })
  .strict();

/** Reopen an archived chat, refused above ten open chats, and land on it. */
export async function restoreSourcingChatThreadAction(
  _previousState: SourcingThreadActionState,
  formData: FormData,
): Promise<SourcingThreadActionState> {
  const actor = await requireActiveMember();
  const input = restoreThreadInputSchema.safeParse(
    exactFormData(formData, new Set(["roleId", "threadId"])),
  );
  if (!input.success) {
    return threadState({ code: "invalid-request", status: "error" });
  }
  const result = await executeSourcingCommand((database) =>
    restoreSourcingChatThread(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      roleId: input.data.roleId,
      strategyId: input.data.threadId,
    }),
  );
  if (result === null) {
    return threadState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) return threadRefusal(result.error.code);
  refresh();
  return redirect(sourcingThreadHref(input.data.roleId, input.data.threadId));
}
