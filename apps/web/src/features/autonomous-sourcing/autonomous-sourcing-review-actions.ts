"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  approveAutonomousSourcingResult,
  recordAutonomousSourcingResultShown,
  rejectAutonomousSourcingResult,
  type ApproveAutonomousSourcingResultOutcome,
  type RejectAutonomousSourcingResultOutcome,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  autonomousSourcingReviewDwellMaxMs,
  autonomousSourcingReviewNoteMaxLength,
  autonomousSourcingReviewReasonCodes,
  validateAutonomousSourcingReviewReasons,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewReasonCode,
} from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import { autonomousSourcingReviewFormFields as fields } from "./autonomous-sourcing-review-contract";
import type {
  AutonomousSourcingReviewActionErrorCode,
  AutonomousSourcingReviewActionState,
} from "./autonomous-sourcing-review-action-state";

const approveKeys = new Set([
  fields.roleId,
  fields.resultId,
  fields.expectedDecisionId,
  fields.quickPicks,
  fields.note,
  fields.dwellMs,
  fields.idempotencyKey,
]);
const rejectKeys = new Set(
  [...approveKeys].filter((key) => key !== fields.expectedDecisionId),
);
const shownKeys = new Set([fields.roleId, fields.resultId]);

const idSchema = z.uuid();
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
const commonShape = {
  dwellMs: dwellSchema,
  idempotencyKey: idSchema,
  note: noteSchema,
  quickPicks: picksSchema,
  resultId: idSchema,
  roleId: idSchema,
};
const approveSchema = z.strictObject({
  ...commonShape,
  expectedDecisionId: z.union([z.literal(""), idSchema]),
});
const rejectSchema = z.strictObject(commonShape);
const shownSchema = z.strictObject({ resultId: idSchema, roleId: idSchema });

type ErrorCode = AutonomousSourcingReviewActionErrorCode;

/** Every refusal the database can answer, mapped to what the page says. */
const approveRefusals: Readonly<
  Partial<Record<ApproveAutonomousSourcingResultOutcome, ErrorCode>>
> = Object.freeze({
  already_approved: "already_decided",
  already_in_pipeline: "already_in_pipeline",
  idempotency_conflict: "state_conflict",
  invalid_request: "invalid",
  not_found: "not_found",
  not_reviewable: "not_reviewable",
  note_too_long: "note_too_long",
  reason_invalid: "reason_invalid",
  reason_required: "reason_required",
  role_inactive: "role_inactive",
  state_conflict: "state_conflict",
  suppressed: "suppressed",
});
const rejectRefusals: Readonly<
  Partial<Record<RejectAutonomousSourcingResultOutcome, ErrorCode>>
> = Object.freeze({
  already_decided: "already_decided",
  idempotency_conflict: "state_conflict",
  invalid_request: "invalid",
  not_found: "not_found",
  not_reviewable: "not_reviewable",
  note_too_long: "note_too_long",
  reason_invalid: "reason_invalid",
  reason_required: "reason_required",
  role_inactive: "role_inactive",
});

/** Refusals about the request itself leave nothing on the page to refresh. */
const refreshlessCodes: ReadonlySet<ErrorCode> = new Set([
  "invalid",
  "not_found",
  "note_too_long",
  "reason_invalid",
  "reason_required",
  "unavailable",
]);

function revalidateReviewPages(roleId: string, readyPool: boolean): void {
  try {
    // A failure here must not hide a write that is already stored.
    revalidatePath(`/beta/autonomous-sourcing/${roleId}`, "layout");
  } catch {
    // The page shows the stored decision on its next load regardless.
  }
  if (!readyPool) return;
  try {
    revalidatePath(`/roles/${roleId}`, "layout");
  } catch {
    // The Role's Ready pool reads the stored candidacy on its next load.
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

type ReviewFields = Readonly<{
  roleId: string;
  resultId: string;
  quickPicks: readonly AutonomousSourcingReviewReasonCode[];
  note: string | null;
  dwellMs: number | null;
  idempotencyKey: string;
}>;

/**
 * The reason rules the database applies, applied first, so a form the Member can
 * fix is refused without a round trip.
 */
function refusedReasons(
  decision: AutonomousSourcingReviewDecision,
  picks: readonly string[],
  note: string | null,
): ErrorCode | null {
  const result = validateAutonomousSourcingReviewReasons({
    decision,
    note,
    picks,
  });
  return result === "ok" ? null : result;
}

function toReviewFields(
  parsed: z.infer<typeof rejectSchema>,
): ReviewFields & Readonly<{ picks: readonly string[] }> {
  const picks = parsed.quickPicks === "" ? [] : parsed.quickPicks.split(",");
  return {
    dwellMs: parsed.dwellMs === "" ? null : Number(parsed.dwellMs),
    idempotencyKey: parsed.idempotencyKey,
    note: parsed.note === "" ? null : parsed.note,
    picks,
    quickPicks: picks as readonly AutonomousSourcingReviewReasonCode[],
    resultId: parsed.resultId,
    roleId: parsed.roleId,
  };
}

export async function approveAutonomousSourcingResultAction(
  _state: AutonomousSourcingReviewActionState,
  formData: FormData,
): Promise<AutonomousSourcingReviewActionState> {
  const submitted = readFields(formData, approveKeys);
  const parsed = submitted === null ? null : approveSchema.safeParse(submitted);
  if (parsed === null || !parsed.success) {
    return { code: "invalid", status: "error" };
  }
  const review = toReviewFields(parsed.data);
  const early = refusedReasons("approved", review.picks, review.note);
  if (early !== null) return { code: early, status: "error" };

  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof approveAutonomousSourcingResult>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await approveAutonomousSourcingResult(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      dwellMs: review.dwellMs,
      expectedDecisionId:
        parsed.data.expectedDecisionId === ""
          ? null
          : parsed.data.expectedDecisionId,
      idempotencyKey: review.idempotencyKey,
      note: review.note,
      quickPicks: review.quickPicks,
      resultId: review.resultId,
      roleId: review.roleId,
    });
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (result.outcome === "approved" || result.outcome === "replayed") {
    revalidateReviewPages(review.roleId, true);
    return { decision: "approved", status: "success" };
  }
  const code = approveRefusals[result.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  if (!refreshlessCodes.has(code)) revalidateReviewPages(review.roleId, false);
  return { code, status: "error" };
}

export async function rejectAutonomousSourcingResultAction(
  _state: AutonomousSourcingReviewActionState,
  formData: FormData,
): Promise<AutonomousSourcingReviewActionState> {
  const submitted = readFields(formData, rejectKeys);
  const parsed = submitted === null ? null : rejectSchema.safeParse(submitted);
  if (parsed === null || !parsed.success) {
    return { code: "invalid", status: "error" };
  }
  const review = toReviewFields(parsed.data);
  const early = refusedReasons("rejected", review.picks, review.note);
  if (early !== null) return { code: early, status: "error" };

  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof rejectAutonomousSourcingResult>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await rejectAutonomousSourcingResult(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      dwellMs: review.dwellMs,
      idempotencyKey: review.idempotencyKey,
      note: review.note,
      quickPicks: review.quickPicks,
      resultId: review.resultId,
      roleId: review.roleId,
    });
  } catch {
    return { code: "unavailable", status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (result.outcome === "actor_forbidden") redirect("/not-authorized");
  if (result.outcome === "rejected" || result.outcome === "replayed") {
    revalidateReviewPages(review.roleId, false);
    return { decision: "rejected", status: "success" };
  }
  const code = rejectRefusals[result.outcome];
  if (code === undefined) return { code: "unavailable", status: "error" };
  if (!refreshlessCodes.has(code)) revalidateReviewPages(review.roleId, false);
  return { code, status: "error" };
}

/**
 * Records that the card became the current one, the first time only: the
 * database keeps the earliest sight and a repeat changes nothing. The browser
 * calls it as a side effect of showing a card, so it answers nothing and a
 * failure never stops a decision. It does not refresh the page.
 */
export async function recordAutonomousSourcingResultShownAction(
  formData: FormData,
): Promise<void> {
  const submitted = readFields(formData, shownKeys);
  const parsed = submitted === null ? null : shownSchema.safeParse(submitted);
  if (parsed === null || !parsed.success) return;

  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    await recordAutonomousSourcingResultShown(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      parsed.data.roleId,
      parsed.data.resultId,
    );
  } catch {
    // A card that was shown and not recorded is only a missing measurement.
  } finally {
    await database?.close().catch(() => undefined);
  }
}
