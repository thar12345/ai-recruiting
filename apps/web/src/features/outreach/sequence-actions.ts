"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadCampaignSequence,
  saveCampaignSequence,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  campaignBodyMaximumCharacters,
  campaignMaximumStepCount,
} from "@provena/domain";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { SequenceMutationState } from "@/features/outreach/sequence-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * PRD V1-OUT-8/32. Save a Role's sequence.
 *
 * The editor is the convenience and this is the authority: what the browser
 * showed the CPL is never what gets stored. The posted body is the markup the
 * editor's document serialises to, and `saveCampaignSequence` parses and
 * sanitises it here before the command sees it, so a body the editor was happy
 * with and a body it refused travel the same path and are refused by the same
 * policy.
 */

// Wide enough that the policy's own bounds are always what refuses a body, so
// SC10 can name the token rather than reporting a size nobody typed on purpose.
// A body past this is not copy anyone wrote; it is a paste that got away.
const maximumPostedBodyLength = campaignBodyMaximumCharacters * 8;
const maximumSubjectLength = 2_000;
// The domain refuses anything outside day zero to fourteen and names both
// steps when it does. This bound only keeps a hostile post from carrying a
// number no arithmetic should meet.
const maximumPostedDayOffset = 365;
// One and four steps must reach the command, because `step_count_refused` is
// the refusal that names how many there were.
const maximumPostedStepCount = campaignMaximumStepCount * 3;
const maximumPostgresBigint = BigInt("9223372036854775807");

const stepDraftSchema = z
  .object({
    body: z.string().max(maximumPostedBodyLength),
    dayOffset: z
      .number()
      .int()
      .min(-maximumPostedDayOffset)
      .max(maximumPostedDayOffset),
    subject: z.string().max(maximumSubjectLength),
  })
  .strict();

/**
 * The steps arrive as one JSON field rather than parallel comma-joined ones,
 * following the setup dialog's mailbox rows: a body is arbitrary markup, and
 * parallel fields can lose their alignment, which would put one step's copy
 * under another step's day.
 */
const saveInputSchema = z
  .object({
    /** Empty before a Role's campaign has been opened by anything. */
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
    steps: z
      .string()
      .min(1)
      .max(maximumPostedStepCount * (maximumPostedBodyLength + 4_096))
      .transform((value, context) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          context.addIssue({ code: "custom", message: "steps must be JSON" });
          return z.NEVER;
        }
      })
      .pipe(z.array(stepDraftSchema).min(1).max(maximumPostedStepCount)),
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

async function executeSequenceCommand<T>(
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

function state(
  value: Exclude<SequenceMutationState, { status: "idle" }>,
): SequenceMutationState {
  return Object.freeze(value);
}

/**
 * SC12 names the person whose save landed first, which the refusal itself does
 * not carry: the command answers `conflict` and stops. Reading the sequence
 * back is a second, guarded read of the version now stored, and it fails soft —
 * a conflict nobody can be named for is still a conflict, and the copy says so
 * without inventing an author.
 */
async function conflictAuthorName(
  actorAuthUserId: string,
  actorMemberId: string,
  roleId: string,
): Promise<string | null> {
  const result = await executeSequenceCommand((database) =>
    loadCampaignSequence(database, { actorAuthUserId, actorMemberId }, roleId),
  );
  if (result === null || !result.ok) return null;
  return result.snapshot.currentVersion?.authorName ?? null;
}

export async function saveCampaignSequenceAction(
  _previousState: SequenceMutationState,
  formData: FormData,
): Promise<SequenceMutationState> {
  const actor = await requireActiveMember();
  const input = saveInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "currentVersionId",
        "idempotencyKey",
        "lockVersion",
        "roleId",
        "steps",
      ]),
    ),
  );
  if (!input.success)
    return state({ code: "invalid-request", status: "error" });

  const result = await executeSequenceCommand((database) =>
    saveCampaignSequence(database, campaignBodySanitizer, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedCurrentVersionId:
        input.data.currentVersionId === "" ? null : input.data.currentVersionId,
      expectedLockVersion:
        input.data.lockVersion === "" ? null : BigInt(input.data.lockVersion),
      idempotencyKey: input.data.idempotencyKey,
      // Nothing else writes a version yet, so every save from this editor is a
      // person editing. The agent and a restore carry their own origins.
      origin: "cpl_edited",
      // Provenance is what a draft was written against, and nothing drafts yet.
      provenance: null,
      restoredFromVersionId: null,
      roleId: input.data.roleId,
      steps: input.data.steps,
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });

  if (!result.ok) {
    // A Member who may not act on this Role is a door problem, not a refusal
    // the editor can render; a Brain nobody approved is one the card explains.
    if (result.error.code === "campaign_sequence_forbidden") {
      redirect("/not-authorized");
    }
    if ("shapeRefusals" in result.error) {
      return state({
        bodyRefusals: result.error.bodyRefusals,
        code: "refused",
        shapeRefusals: result.error.shapeRefusals,
        status: "error",
      });
    }
    switch (result.error.code) {
      case "campaign_sequence_conflict":
        return state({
          authorName: await conflictAuthorName(
            actor.authUserId,
            actor.id,
            input.data.roleId,
          ),
          code: "conflict",
          status: "error",
        });
      case "campaign_locked":
        return state({ code: "campaign-locked", status: "error" });
      case "role_brain_not_approved":
        return state({ code: "role-brain-not-approved", status: "error" });
      case "campaign_sequence_role_not_found":
        return state({ code: "not-found", status: "error" });
      // The database refused a shape this layer had already checked, which the
      // application layer reports without a refusal set to render.
      case "invalid_sequence":
        return state({ code: "invalid-request", status: "error" });
    }
  }

  revalidatePath(`/roles/${input.data.roleId}/outreach`);
  return state({
    code: result.outcome === "unchanged" ? "unchanged" : "saved",
    origin: "cpl_edited",
    status: "success",
    versionNumber: result.versionNumber,
  });
}
