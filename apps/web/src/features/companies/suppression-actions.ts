"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  addManualCompanySuppression,
  LinkedInControlInventoryIncompleteError,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  type SuppressionErrorCode,
  type SuppressionMutationState,
} from "@/features/companies/suppression-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const maximumFieldLength = 2_048;

/**
 * PRD V1-OUT-25. The form is an untrusted boundary, so it is parsed before
 * anything looks at it, and the domain owns what "the same person" means -
 * this action neither normalizes nor matches.
 */
const addInputSchema = z.object({
  companyId: z.uuid(),
  companySlug: z.string().min(1).max(maximumFieldLength),
  displayName: z.string().min(1).max(maximumFieldLength),
  email: z.string().max(maximumFieldLength),
  linkedInUrl: z.string().max(maximumFieldLength),
  reasonNote: z.string().max(maximumFieldLength),
});

function failed(code: SuppressionErrorCode): SuppressionMutationState {
  return Object.freeze({ code, status: "error" });
}

export async function addCompanySuppressionAction(
  _previous: SuppressionMutationState,
  formData: FormData,
): Promise<SuppressionMutationState> {
  const input = addInputSchema.safeParse({
    companyId: formData.get("companyId"),
    companySlug: formData.get("companySlug"),
    displayName: formData.get("displayName"),
    email: formData.get("email") ?? "",
    linkedInUrl: formData.get("linkedInUrl") ?? "",
    reasonNote: formData.get("reasonNote") ?? "",
  });
  if (!input.success) return failed("name-required");

  const actor = await requireActiveMember();
  let database: Database | undefined;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      suppressionActor: { authUserId: actor.authUserId, memberId: actor.id },
    });
    const result = await addManualCompanySuppression(
      database,
      {
        companyId: input.data.companyId,
        correlationId: randomUUID(),
        memberId: actor.id,
        occurredAt: new Date(),
      },
      {
        displayName: input.data.displayName,
        email: input.data.email === "" ? null : input.data.email,
        linkedInUrl:
          input.data.linkedInUrl === "" ? null : input.data.linkedInUrl,
        reasonNote: input.data.reasonNote === "" ? null : input.data.reasonNote,
      },
    );
    if (!result.ok) {
      switch (result.error.code) {
        case "invalid_suppression_email":
          return failed("invalid-email");
        case "invalid_suppression_linkedin_url":
          return failed("invalid-linkedin-url");
        case "invalid_suppression_name":
        case "invalid_suppression_note":
          return failed("name-required");
        case "suppression_identifier_required":
        case "suppression_subject_required":
          return failed("identifier-required");
        case "company_not_found":
          return failed("company-not-found");
        case "company_suppression_forbidden":
          return failed("forbidden");
        default:
          return failed("unavailable");
      }
    }

    // The card is server-rendered from the stored list, so the new entry has to
    // come from a re-read rather than from client state that could disagree.
    try {
      revalidatePath(`/companies/${input.data.companySlug}`);
    } catch {
      /* A refresh failure cannot erase the committed suppression. */
    }

    return Object.freeze({
      identifierKinds: result.suppression.identifierKinds,
      outcome: result.outcome,
      status: "success",
      stoppedSequenceMemberCount: result.suppression.stoppedSequenceMemberCount,
    });
  } catch (error) {
    if (error instanceof LinkedInControlInventoryIncompleteError)
      return failed("linkedin-control-incomplete");
    return failed("unavailable");
  } finally {
    await database?.close().catch(() => undefined);
  }
}
