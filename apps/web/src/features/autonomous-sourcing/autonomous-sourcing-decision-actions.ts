"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  decideAutonomousSourcingResult,
  undoAutonomousSourcingReviewDecision,
  type DecideAutonomousSourcingResultResult,
  type UndoAutonomousSourcingReviewDecisionResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  autonomousSourcingDecideCardLeavesOutcomes,
  autonomousSourcingReviewDecisions,
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewQueueSorts,
  autonomousSourcingReviewReasonCodes,
  validateAutonomousSourcingOneClickReasons,
  type AutonomousSourcingDecideOutcome,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewQueueSort,
  type AutonomousSourcingReviewReasonCode,
  type AutonomousSourcingUndoOutcome,
} from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import {
  autonomousSourcingDecisionFormFields as fields,
  type AutonomousSourcingDecisionActionErrorCode,
  type AutonomousSourcingDecisionActionState,
  type AutonomousSourcingUndoActionErrorCode,
  type AutonomousSourcingUndoActionState,
} from "./autonomous-sourcing-decision-action-state";

const decideKeys = new Set([
  fields.roleId,
  fields.resultId,
  fields.decision,
  fields.judgementId,
  fields.willingnessReadId,
  fields.queueSort,
  fields.quickPicks,
  fields.note,
  fields.dwellMs,
  fields.idempotencyKey,
]);
const undoKeys = new Set([
  fields.roleId,
  fields.decisionId,
  fields.idempotencyKey,
]);

const idSchema = z.uuid();
/** An id the card may not have, posted as an empty field. */
const optionalIdSchema = z.union([z.literal(""), idSchema]);
/** Picks travel as one comma-joined field, because every field posts once. */
const picksSchema = z
  .string()
  .max(200)
  .refine((value) =>
    value === ""
      ? true
      : value
          .split(",")
          .every((pick) =>
            (autonomousSourcingReviewReasonCodes as readonly string[]).includes(
              pick,
            ),
          ),
  );
const dwellSchema = z
  .string()
  .regex(/^(?:\d{1,7})?$/u)
  .refine(
    (value) =>
      value === "" || Number(value) <= autonomousSourcingReviewDwellMaxMs,
  );
/** Ten times the note's limit leaves room for characters outside the BMP. */
const noteSchema = z.string().max(autonomousSourcingReviewNoteMaxLength * 10);
const decideSchema = z.strictObject({
  decision: z.enum(autonomousSourcingReviewDecisions),
  dwellMs: dwellSchema,
  idempotencyKey: idSchema,
  judgementId: idSchema,
  willingnessReadId: optionalIdSchema,
  note: noteSchema,
  queueSort: z.union([
    z.literal(""),
    z.enum(autonomousSourcingReviewQueueSorts),
  ]),
  quickPicks: picksSchema,
  resultId: idSchema,
  roleId: idSchema,
});
const undoSchema = z.strictObject({
  decisionId: idSchema,
  idempotencyKey: idSchema,
  roleId: idSchema,
});

const cardLeaves: ReadonlySet<string> = new Set(
  autonomousSourcingDecideCardLeavesOutcomes,
);

/** Every refusal the decide door can answer, mapped to what the page says. */
const decideRefusals: Readonly<
  Partial<
    Record<
      AutonomousSourcingDecideOutcome,
      AutonomousSourcingDecisionActionErrorCode
    >
  >
> = Object.freeze({
  already_decided: "already_decided",
  already_in_pipeline: "already_in_pipeline",
  employer_excluded: "employer_excluded",
  idempotency_conflict: "state_conflict",
  invalid_request: "invalid",
  mode_mismatch: "mode_mismatch",
  not_found: "not_found",
  not_reviewable: "not_reviewable",
  note_too_long: "note_too_long",
  reason_invalid: "reason_invalid",
  reason_required: "reason_required",
  role_inactive: "role_inactive",
  stale_card: "stale_card",
  state_conflict: "state_conflict",
  suppressed: "suppressed",
});
const undoRefusals: Readonly<
  Partial<
    Record<AutonomousSourcingUndoOutcome, AutonomousSourcingUndoActionErrorCode>
  >
> = Object.freeze({
  candidate_published: "candidate_published",
  idempotency_conflict: "state_conflict",
  invalid_request: "invalid",
  mode_mismatch: "mode_mismatch",
  not_decider: "not_decider",
  not_found: "not_found",
  not_undoable: "not_undoable",
  outreach_started: "outreach_started",
  role_inactive: "role_inactive",
  state_conflict: "state_conflict",
  superseded: "superseded",
  undo_window_closed: "undo_window_closed",
});

/**
 * Refreshes what a stored write changed. A failure here must not hide a write that is already
 * stored: the pages show the stored decision on their next load regardless.
 */
function revalidateDecisionPages(roleId: string): void {
  for (const [path, type] of [
    ["/v2/sourcing", undefined],
    [`/beta/autonomous-sourcing/${roleId}`, "layout"],
    [`/roles/${roleId}`, "layout"],
  ] as const) {
    try {
      if (type === undefined) revalidatePath(path);
      else revalidatePath(path, type);
    } catch {
      // The page reads the stored rows on its next load.
    }
  }
}

/** The posted fields, or null unless they are exactly the expected keys, each posted once. */
function readFields(
  formData: FormData,
  expected: ReadonlySet<string>,
): Record<string, string> | null {
  // Framework fields ($ACTION_*) are not part of the contract. Everything else
  // must be exactly the expected keys, each posted once, so a client cannot add
  // an actor id or any other field the command did not ask for.
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== expected.size ||
    submitted.some(
      (key) => !expected.has(key) || formData.getAll(key).length !== 1,
    )
  ) {
    return null;
  }
  const values: Record<string, string> = {};
  for (const key of submitted) {
    const value = formData.get(key);
    if (typeof value !== "string") return null;
    values[key] = value;
  }
  return values;
}

/**
 * Decides one card in one action: an approval needs no reason and a rejection exactly one. The
 * reason rules the database applies are applied first, so a form the Member can fix is refused
 * without a round trip. Nothing here sends anything.
 */
export async function decideAutonomousSourcingResultAction(
  _state: AutonomousSourcingDecisionActionState,
  formData: FormData,
): Promise<AutonomousSourcingDecisionActionState> {
  const submitted = readFields(formData, decideKeys);
  const parsed = submitted === null ? null : decideSchema.safeParse(submitted);
  if (parsed === null || !parsed.success) {
    return { cardLeaves: false, code: "invalid", status: "error" };
  }
  const decision: AutonomousSourcingReviewDecision = parsed.data.decision;
  const picks =
    parsed.data.quickPicks === "" ? [] : parsed.data.quickPicks.split(",");
  const note = parsed.data.note === "" ? null : parsed.data.note;
  const early = validateAutonomousSourcingOneClickReasons({
    decision,
    note,
    picks,
  });
  if (early !== "ok") {
    return { cardLeaves: false, code: early, status: "error" };
  }

  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: DecideAutonomousSourcingResultResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await decideAutonomousSourcingResult(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      decision,
      dwellMs: parsed.data.dwellMs === "" ? null : Number(parsed.data.dwellMs),
      idempotencyKey: parsed.data.idempotencyKey,
      judgementId: parsed.data.judgementId,
      willingnessReadId:
        parsed.data.willingnessReadId === ""
          ? null
          : parsed.data.willingnessReadId,
      note,
      queueSort:
        parsed.data.queueSort === ""
          ? null
          : (parsed.data.queueSort satisfies AutonomousSourcingReviewQueueSort),
      quickPicks: picks as readonly AutonomousSourcingReviewReasonCode[],
      resultId: parsed.data.resultId,
      roleId: parsed.data.roleId,
    });
  } catch {
    return { cardLeaves: false, code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (result.outcome === "approved" || result.outcome === "rejected") {
    // The database names a decision for every decision it stores, and a candidacy for each approval.
    if (
      result.decisionId === null ||
      result.outcome !== decision ||
      (result.outcome === "approved") !== (result.candidacyId !== null)
    ) {
      return { cardLeaves: false, code: "unavailable", status: "error" };
    }
    revalidateDecisionPages(parsed.data.roleId);
    return {
      candidacyId: result.candidacyId,
      decision: result.outcome,
      decisionId: result.decisionId,
      status: "success",
      wasReplayed: result.wasReplayed,
    };
  }
  const code = decideRefusals[result.outcome];
  if (code === undefined) {
    return { cardLeaves: false, code: "unavailable", status: "error" };
  }
  // A refusal that changes what the page should show refreshes it; one about the request or the
  // reason leaves nothing new to read.
  if (
    cardLeaves.has(result.outcome) ||
    code === "stale_card" ||
    code === "state_conflict"
  ) {
    revalidateDecisionPages(parsed.data.roleId);
  }
  return {
    cardLeaves: cardLeaves.has(result.outcome),
    code,
    ...(result.outcome === "already_decided" && result.decisionId !== null
      ? { decisionId: result.decisionId }
      : {}),
    status: "error",
  };
}

/** Takes a decision back while the policy's window is open. The Member who decided is the only one who can. */
export async function undoAutonomousSourcingReviewDecisionAction(
  _state: AutonomousSourcingUndoActionState,
  formData: FormData,
): Promise<AutonomousSourcingUndoActionState> {
  const submitted = readFields(formData, undoKeys);
  const parsed = submitted === null ? null : undoSchema.safeParse(submitted);
  if (parsed === null || !parsed.success) {
    return { code: "invalid", status: "error" };
  }

  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: UndoAutonomousSourcingReviewDecisionResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await undoAutonomousSourcingReviewDecision(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      decisionId: parsed.data.decisionId,
      idempotencyKey: parsed.data.idempotencyKey,
      roleId: parsed.data.roleId,
    });
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (result.outcome === "undone") {
    if (result.undoDecisionId === null) {
      return { code: "unavailable", status: "error" };
    }
    revalidateDecisionPages(parsed.data.roleId);
    return {
      status: "success",
      undoDecisionId: result.undoDecisionId,
      wasReplayed: result.wasReplayed,
    };
  }
  const code = undoRefusals[result.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  // A refusal about the decision's state shows the card as it is now.
  if (
    code === "superseded" ||
    code === "candidate_published" ||
    code === "outreach_started" ||
    code === "undo_window_closed" ||
    code === "state_conflict"
  ) {
    revalidateDecisionPages(parsed.data.roleId);
  }
  return { code, status: "error" };
}
