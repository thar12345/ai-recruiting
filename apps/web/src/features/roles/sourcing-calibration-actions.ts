"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import { labelSourcingSample } from "@provena/application";
import {
  sourcingSampleCriterionVerdictsSchema,
  sourcingSampleLabelNoteMaxLength,
} from "@provena/contracts";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import {
  sourcingCalibrationFieldNames,
  type SourcingCalibrationActionState,
} from "@/features/roles/sourcing-calibration-action-state";

/**
 * PRO-351. Saves a Member's calibration label for one sampled profile: a
 * verdict for every judgement criterion, an overall would-approve answer and an
 * optional note. It stores exactly what `label_sourcing_sample` stores. A label
 * never creates a Candidacy or a state event and never changes a result, so
 * nothing here revalidates the page: the card confirms in place and the
 * counts refresh on the next load.
 *
 * The form carries no actor, company or scope. The Member comes from the
 * session and the database re-checks the sample against the Role.
 */

const keys = new Set<string>(Object.values(sourcingCalibrationFieldNames));
const schema = z
  .object({
    criterionVerdicts: z.string(),
    idempotencyKey: z.uuid(),
    note: z.string(),
    overallWouldApprove: z.enum(["true", "false"]),
    roleId: z.uuid(),
    sampleId: z.uuid(),
    strategyVersionId: z.uuid(),
  })
  .strict();

function parseCriterionVerdicts(value: string) {
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    return null;
  }
  const parsed = sourcingSampleCriterionVerdictsSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** A blank note is no note. A note over the limit is refused, not cut. */
function parseNote(value: string): string | null | undefined {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return Array.from(trimmed).length <= sourcingSampleLabelNoteMaxLength
    ? trimmed
    : undefined;
}

export async function labelSourcingSampleAction(
  _state: SourcingCalibrationActionState,
  formData: FormData,
): Promise<SourcingCalibrationActionState> {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  )
    return { status: "error", code: "invalid" };
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  if (!parsed.success) return { status: "error", code: "invalid" };
  const criterionVerdicts = parseCriterionVerdicts(
    parsed.data.criterionVerdicts,
  );
  const note = parseNote(parsed.data.note);
  if (criterionVerdicts === null || note === undefined)
    return { status: "error", code: "invalid" };

  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await labelSourcingSample(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      criterionVerdicts,
      idempotencyKey: parsed.data.idempotencyKey,
      note,
      overallWouldApprove: parsed.data.overallWouldApprove === "true",
      roleId: parsed.data.roleId,
      sampleId: parsed.data.sampleId,
      strategyVersionId: parsed.data.strategyVersionId,
    });
    switch (result.outcome) {
      case "labelled":
        return {
          labelCount: result.receipt.labelCount,
          sampleId: parsed.data.sampleId,
          status: "success",
        };
      case "actor_forbidden":
        return { status: "error", code: "forbidden" };
      case "invalid_request":
        return { status: "error", code: "invalid" };
      case "idempotency_conflict":
        return { status: "error", code: "conflict" };
      case "already_labelled":
        return { status: "error", code: "already_labelled" };
      case "suppressed":
        return { status: "error", code: "suppressed" };
      case "profile_redacted":
        return { status: "error", code: "expired" };
      case "criteria_mismatch":
        return { status: "error", code: "criteria_changed" };
      case "role_inactive":
      case "role_brain_not_approved":
        return { status: "error", code: "not_labellable" };
      default:
        return { status: "error", code: "unavailable" };
    }
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
