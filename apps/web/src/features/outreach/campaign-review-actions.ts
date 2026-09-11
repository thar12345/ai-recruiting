"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  pauseCampaign,
  resumeCampaign,
  setCampaignClientReview,
  type CampaignReviewError,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type {
  CampaignReviewErrorCode,
  CampaignReviewMutationState,
} from "@/features/outreach/campaign-review-action-state";
import { campaignReleaseRuntimeAvailable } from "@/features/outreach/campaign-runtime-availability.server";
import { requireActiveMember } from "@/lib/auth/require-member";

/**
 * PRD V1-OUT-28 and V1-OUT-12. Tick the client-review attestation, pause a live
 * campaign to edit it, and resume.
 *
 * Nothing here clears a tick. A save appends a version and the attestation
 * stops naming the current one, which is the whole design; an action that
 * cleared it would be a second, disagreeing authority over the same fact.
 *
 * Every version pointer the CPL saw crosses back on the form, so a save that
 * landed between the render and the click is a conflict rather than an
 * attestation of copy nobody read.
 */

const maximumPostgresBigint = BigInt("9223372036854775807");

const lockVersionSchema = z.union([
  z.literal(""),
  z
    .string()
    .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
    .refine((value) => BigInt(value) <= maximumPostgresBigint),
]);

const reviewInputSchema = z
  .object({
    lockVersion: lockVersionSchema,
    reviewed: z.enum(["false", "true"]),
    roleId: z.uuid(),
    versionId: z.union([z.literal(""), z.uuid()]),
  })
  .strict();

const pauseInputSchema = z
  .object({
    campaignId: z.uuid(),
    lockVersion: lockVersionSchema,
    roleId: z.uuid(),
  })
  .strict();

const resumeInputSchema = z
  .object({
    campaignId: z.uuid(),
    clientReviewed: z.enum(["false", "true"]),
    lockVersion: lockVersionSchema,
    roleId: z.uuid(),
    versionId: z.union([z.literal(""), z.uuid()]),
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

async function executeReviewCommand<T>(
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
  value: Exclude<CampaignReviewMutationState, { status: "idle" }>,
): CampaignReviewMutationState {
  return Object.freeze(value);
}

function optionalBigInt(value: string): bigint | null {
  return value === "" ? null : BigInt(value);
}

/**
 * A Member who may not act on this Role is a door problem rather than a
 * refusal a card can render, so it leaves for the same page every other
 * outreach action sends them to.
 */
function reviewErrorCode(error: CampaignReviewError): CampaignReviewErrorCode {
  switch (error.code) {
    case "campaign_review_forbidden":
      return redirect("/not-authorized");
    case "campaign_archived":
      return "campaign-archived";
    case "campaign_live":
      return "campaign-live";
    case "campaign_not_found":
    case "role_not_found":
      return "not-found";
    case "campaign_not_launched":
      return "not-launched";
    case "campaign_not_paused":
      return "not-paused";
    case "campaign_review_conflict":
      return "conflict";
    case "client_review_required":
      return "client-review-required";
    case "sequence_not_sendable":
      return "sequence-not-sendable";
    case "campaign_review_invalid":
      return "invalid-request";
  }
}

export async function setCampaignClientReviewAction(
  _previousState: CampaignReviewMutationState,
  formData: FormData,
): Promise<CampaignReviewMutationState> {
  const actor = await requireActiveMember();
  const input = reviewInputSchema.safeParse(
    exactFormData(
      formData,
      new Set(["lockVersion", "reviewed", "roleId", "versionId"]),
    ),
  );
  if (!input.success)
    return state({ code: "invalid-request", status: "error" });

  const result = await executeReviewCommand((database) =>
    setCampaignClientReview(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: optionalBigInt(input.data.lockVersion),
      expectedVersionId:
        input.data.versionId === "" ? null : input.data.versionId,
      reviewed: input.data.reviewed === "true",
      roleId: input.data.roleId,
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });
  if (!result.ok) {
    return state({ code: reviewErrorCode(result.error), status: "error" });
  }

  revalidatePath(`/roles/${input.data.roleId}/outreach`);
  return state({ code: result.outcome, status: "success" });
}

export async function pauseCampaignAction(
  _previousState: CampaignReviewMutationState,
  formData: FormData,
): Promise<CampaignReviewMutationState> {
  const actor = await requireActiveMember();
  const input = pauseInputSchema.safeParse(
    exactFormData(formData, new Set(["campaignId", "lockVersion", "roleId"])),
  );
  if (!input.success)
    return state({ code: "invalid-request", status: "error" });

  if (!campaignReleaseRuntimeAvailable()) {
    return state({ code: "unavailable", status: "error" });
  }

  const result = await executeReviewCommand((database) =>
    pauseCampaign(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      campaignId: input.data.campaignId,
      correlationId: randomUUID(),
      expectedLockVersion: optionalBigInt(input.data.lockVersion),
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });
  if (!result.ok) {
    return state({ code: reviewErrorCode(result.error), status: "error" });
  }

  revalidatePath(`/roles/${input.data.roleId}/outreach`);
  return state({ code: "paused", status: "success" });
}

export async function resumeCampaignAction(
  _previousState: CampaignReviewMutationState,
  formData: FormData,
): Promise<CampaignReviewMutationState> {
  const actor = await requireActiveMember();
  const input = resumeInputSchema.safeParse(
    exactFormData(
      formData,
      new Set([
        "campaignId",
        "clientReviewed",
        "lockVersion",
        "roleId",
        "versionId",
      ]),
    ),
  );
  if (!input.success)
    return state({ code: "invalid-request", status: "error" });

  if (!campaignReleaseRuntimeAvailable()) {
    return state({ code: "unavailable", status: "error" });
  }

  const result = await executeReviewCommand((database) =>
    resumeCampaign(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      campaignId: input.data.campaignId,
      clientReviewed: input.data.clientReviewed === "true",
      correlationId: randomUUID(),
      expectedLockVersion: optionalBigInt(input.data.lockVersion),
      expectedVersionId:
        input.data.versionId === "" ? null : input.data.versionId,
    }),
  );
  if (result === null) return state({ code: "unavailable", status: "error" });
  if (!result.ok) {
    return state({ code: reviewErrorCode(result.error), status: "error" });
  }

  revalidatePath(`/roles/${input.data.roleId}/outreach`);
  return state({ code: "resumed", status: "success" });
}
