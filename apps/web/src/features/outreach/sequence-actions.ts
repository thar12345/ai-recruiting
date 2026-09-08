"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  loadCampaignSequence,
  loadCampaignSequenceHistory,
  loadCampaignSequenceVersion,
  requestCampaignCopyDraft,
  saveCampaignSequence,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  campaignBodyMaximumCharacters,
  campaignMaximumDayOffset,
  campaignMaximumStepCount,
  campaignMinimumStepCount,
  normalizeCampaignRedraftFeedback,
} from "@provena/domain";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  SequenceDraftErrorCode,
  SequenceDraftRequestState,
  SequenceHistoryState,
  SequenceMutationState,
} from "@/features/outreach/sequence-action-state";
import { toCampaignSequenceHistoryView } from "@/features/outreach/sequence-view-model";
import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * PRD V1-OUT-8/32/36. Save a Role's sequence, read its history, restore a
 * version from it.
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

function historyState(
  value: Exclude<SequenceHistoryState, { status: "idle" }>,
): SequenceHistoryState {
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

  const current = await executeSequenceCommand((database) =>
    loadCampaignSequence(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      input.data.roleId,
    ),
  );
  if (current === null) {
    return state({ code: "unavailable", status: "error" });
  }
  if (!current.ok) {
    if (current.error.code === "campaign_sequence_forbidden") {
      redirect("/not-authorized");
    }
    return state({ code: "not-found", status: "error" });
  }
  const sourceVersion = current.snapshot.currentVersion;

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
      // Human edits preserve the source pins of the copy they modify. The save
      // still compares the posted current pointer, so a concurrent edit cannot
      // attach these pins to a different version.
      provenance:
        sourceVersion === null
          ? null
          : Object.freeze({
              companyBrainVersionId: sourceVersion.companyBrainVersionId,
              jobDescriptionVersionId: sourceVersion.jobDescriptionVersionId,
              roleBrainVersionId: sourceVersion.roleBrainVersionId,
            }),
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
      return redirect("/not-authorized");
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
  // The campaign's identity and its new pointers cross back because the paused
  // card's one button resumes from exactly the version this save wrote, and a
  // resume against the pointers the page was rendered with would be refused as
  // the conflict it looks like.
  return state({
    campaignId: result.campaignId,
    code: result.outcome === "unchanged" ? "unchanged" : "saved",
    lockVersion: result.lockVersion.toString(),
    origin: "cpl_edited",
    status: "success",
    versionId: result.versionId,
    versionNumber: result.versionNumber,
  });
}

/**
 * PRD V1-OUT-36 and `screens.md` SC20. The Role's version history.
 *
 * It is a Server Function rather than a wider page loader because the history
 * carries the copy of every version, and a CPL who never opens the sheet should
 * not pay for it on every visit to the tab. It reads and writes nothing, so it
 * revalidates nothing.
 */
export async function loadCampaignSequenceHistoryAction(
  roleId: string,
): Promise<SequenceHistoryState> {
  const actor = await requireActiveMember();
  if (!z.uuid().safeParse(roleId).success) {
    return historyState({ code: "not-found", status: "error" });
  }

  const result = await executeSequenceCommand((database) =>
    loadCampaignSequenceHistory(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
    ),
  );
  if (result === null) {
    return historyState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) {
    if (result.error.code === "campaign_sequence_forbidden") {
      redirect("/not-authorized");
    }
    return historyState({ code: "not-found", status: "error" });
  }

  return historyState({
    history: toCampaignSequenceHistoryView(
      result.snapshot,
      new Date(),
      campaignBodySanitizer,
    ),
    status: "loaded",
  });
}

const restoreInputSchema = z
  .object({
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
    versionId: z.uuid(),
  })
  .strict();

/**
 * PRD V1-OUT-36 and `screens.md` SC22. Restore an earlier version.
 *
 * Restoring appends. It writes the source version's copy as a new version on
 * top of the current one through `save_campaign_sequence` -- the same door
 * every other save goes through -- so it clears the client-review pointer the
 * same way, the earlier versions stay exactly where they are, and there is no
 * second write path that could disagree with the first about what a version is.
 *
 * The copy comes from the stored version read back here rather than from the
 * browser: the sheet posts which version to restore, never what it said.
 * Provenance travels with it, because the copy was written against those
 * Brains and a restored version that claimed newer ones would be lying about
 * what it was drafted from.
 */
export async function restoreCampaignSequenceVersionAction(
  _previousState: SequenceMutationState,
  formData: FormData,
): Promise<SequenceMutationState> {
  const actor = await requireActiveMember();
  const input = restoreInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "currentVersionId",
        "idempotencyKey",
        "lockVersion",
        "roleId",
        "versionId",
      ]),
    ),
  );
  if (!input.success)
    return state({ code: "invalid-request", status: "error" });

  const sourceResult = await executeSequenceCommand((database) =>
    loadCampaignSequenceVersion(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      input.data.roleId,
      input.data.versionId,
    ),
  );
  if (sourceResult === null)
    return state({ code: "unavailable", status: "error" });
  if (!sourceResult.ok) {
    if (sourceResult.error.code === "campaign_sequence_forbidden") {
      redirect("/not-authorized");
    }
    return state({
      code:
        sourceResult.error.code === "campaign_sequence_version_not_found"
          ? "restore-source-missing"
          : "not-found",
      status: "error",
    });
  }
  const source = sourceResult.version;
  if (source.steps.length === 0) {
    return state({ code: "restore-source-empty", status: "error" });
  }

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
      origin: "restored",
      provenance: Object.freeze({
        companyBrainVersionId: source.companyBrainVersionId,
        jobDescriptionVersionId: source.jobDescriptionVersionId,
        roleBrainVersionId: source.roleBrainVersionId,
      }),
      restoredFromVersionId: source.id,
      roleId: input.data.roleId,
      steps: source.steps.map((step) =>
        Object.freeze({
          body: step.body,
          dayOffset: step.dayOffset,
          subject: step.subject,
        }),
      ),
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });

  if (!result.ok) {
    if (result.error.code === "campaign_sequence_forbidden") {
      redirect("/not-authorized");
    }
    // A stored version whose copy the policy has since stopped accepting is
    // reported as the refusal it is rather than restored in a shape the
    // database would refuse anyway.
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
      case "invalid_sequence":
        return state({ code: "invalid-request", status: "error" });
    }
  }

  revalidatePath(`/roles/${input.data.roleId}/outreach`);
  // Revalidation makes the next route read fresh; refresh immediately requests
  // that new Server Component payload for the tab which submitted the action.
  refresh();
  return state({
    campaignId: result.campaignId,
    code: result.outcome === "unchanged" ? "unchanged" : "saved",
    lockVersion: result.lockVersion.toString(),
    origin: "restored",
    status: "success",
    versionId: result.versionId,
    versionNumber: result.versionNumber,
  });
}

/**
 * PRD V1-OUT-36/39. Ask the agent for a draft, or for a redraft.
 *
 * The complaint is posted here and stored by the command; it never reaches the
 * event, because a CPL's objection to copy quotes the copy and Inngest persists
 * what an event carries. What the browser posts is checked twice on the way in:
 * the domain normaliser refuses a redraft with no reason, and the command
 * refuses it again, because a hand-crafted post reaches only the second.
 */
const draftInputSchema = z
  .object({
    /** Empty for a whole-sequence draft; a step's position for a redraft. */
    baseStepPosition: z.union([z.literal(""), z.enum(["1", "2", "3"])]),
    /** Empty for the first draft, which has no copy to object to. */
    baseVersionId: z.union([z.literal(""), z.uuid()]),
    complaints: z
      .string()
      .max(512)
      .transform((value, context) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          context.addIssue({
            code: "custom",
            message: "complaints must be JSON",
          });
          return z.NEVER;
        }
      })
      .pipe(z.array(z.string().max(64)).max(6)),
    dayOffsets: z
      .string()
      .max(64)
      .transform((value, context) => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          context.addIssue({
            code: "custom",
            message: "dayOffsets must be JSON",
          });
          return z.NEVER;
        }
      })
      .pipe(
        z
          .array(z.number().int().min(0).max(campaignMaximumDayOffset))
          .min(campaignMinimumStepCount)
          .max(campaignMaximumStepCount),
      ),
    idempotencyKey: z.uuid(),
    // Wide enough that the domain's own bound is always what refuses a
    // complaint, so the CPL is told the limit rather than that the post failed.
    note: z.string().max(8_000),
    roleId: z.uuid(),
    scope: z.enum(["sequence", "step"]),
    wanted: z.string().max(8_000),
  })
  .strict();

const draftErrors = {
  campaign_copy_draft_conflict: "conflict",
  campaign_copy_draft_role_not_found: "not-found",
  campaign_copy_draft_unavailable: "unavailable",
  campaign_locked: "campaign-locked",
  company_brain_pending: "company-brain-pending",
  role_brain_not_approved: "role-brain-not-approved",
} as const satisfies Readonly<Record<string, SequenceDraftErrorCode>>;

function draftState(
  value: Exclude<SequenceDraftRequestState, { status: "idle" }>,
): SequenceDraftRequestState {
  return Object.freeze(value);
}

export async function requestCampaignCopyDraftAction(
  _previousState: SequenceDraftRequestState,
  formData: FormData,
): Promise<SequenceDraftRequestState> {
  const actor = await requireActiveMember();
  const input = draftInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "baseStepPosition",
        "baseVersionId",
        "complaints",
        "dayOffsets",
        "idempotencyKey",
        "note",
        "roleId",
        "scope",
        "wanted",
      ]),
    ),
  );
  if (!input.success) {
    return draftState({ code: "invalid-request", status: "error" });
  }

  const baseVersionId =
    input.data.baseVersionId === "" ? null : input.data.baseVersionId;
  const hasComplaint =
    input.data.complaints.length > 0 ||
    input.data.note.trim() !== "" ||
    input.data.wanted.trim() !== "";
  // A first draft carries no complaint, and a redraft carries one. Neither
  // direction is repaired here: a post that disagrees with itself is one no
  // form produces.
  if (baseVersionId === null && hasComplaint) {
    return draftState({ code: "invalid-request", status: "error" });
  }

  let feedback = null;
  if (baseVersionId !== null) {
    const normalized = normalizeCampaignRedraftFeedback({
      complaints: input.data.complaints,
      note: input.data.note,
      wanted: input.data.wanted,
    });
    if (!normalized.ok) {
      return draftState({
        code:
          normalized.refusal.code === "reason_missing"
            ? "reason-required"
            : "invalid-request",
        status: "error",
      });
    }
    feedback = normalized.feedback;
  }

  const result = await executeSequenceCommand((database) =>
    requestCampaignCopyDraft(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      baseStepPosition:
        input.data.baseStepPosition === ""
          ? null
          : Number(input.data.baseStepPosition),
      baseVersionId,
      correlationId: randomUUID(),
      feedback,
      idempotencyKey: input.data.idempotencyKey,
      requestedDayOffsets: input.data.dayOffsets,
      roleId: input.data.roleId,
      scope: input.data.scope,
      // Approving a Role Brain queues the automatic one; every request that
      // reaches this action is a person pressing a button.
      triggerKind: "manual",
    }),
  );
  if (result === null) {
    return draftState({ code: "unavailable", status: "error" });
  }
  if (!result.ok) {
    if (result.error.code === "campaign_copy_draft_forbidden") {
      redirect("/not-authorized");
    }
    return draftState({
      code: draftErrors[result.error.code],
      status: "error",
    });
  }

  revalidatePath(`/roles/${input.data.roleId}/outreach`);
  return draftState({ status: "requested" });
}
