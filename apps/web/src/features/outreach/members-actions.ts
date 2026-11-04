"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { acknowledgeCampaignBounces } from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import { parseCampaignPublicationRequest } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import type {
  BounceAcknowledgementState,
  MembersDismissalState,
} from "./members-action-state";
import type { PublishConfirmationResult } from "./publish-selection-state";

const inputSchema = z.object({ roleId: z.uuid(), batchId: z.uuid() }).strict();
const bounceInputSchema = z
  .object({ roleId: z.uuid(), token: z.string().regex(/^[0-9a-f]{64}$/u) })
  .strict();

/**
 * The public Publish command. The protected M2 function remains the sole
 * authority for authorization, suppression, review, lifecycle and replay; this
 * action adds no gate of its own and contacts no provider.
 *
 * The three failure answers are deliberately distinct. `invalid_request` and
 * `precommit_unavailable` are only used where nothing was issued, so the caller
 * may safely treat them as "nothing happened". Anything else — including a lost
 * response — is `outcome_unknown`, because a response we did not read cannot
 * prove the transaction did not commit. The dialog keeps its exact request and
 * idempotency key on that answer, so retrying replays the original intent.
 */
export async function publishCampaignMembersAction(
  input: unknown,
): Promise<PublishConfirmationResult> {
  // Left uncaught: revocation redirects, and an unreadable session must not be
  // reported as a proven pre-commit failure.
  const actor = await requireActiveMember();
  const request = parseCampaignPublicationRequest(input);
  if (request === null) return { outcome: "invalid_request" };
  let database: Database;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
  } catch {
    return { outcome: "precommit_unavailable" };
  }
  let result: PublishConfirmationResult;
  try {
    result = await database.publishCampaignMembers({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      ...request,
      correlationId: randomUUID(),
    });
  } catch {
    result = { outcome: "outcome_unknown" };
  } finally {
    await database.close().catch(() => undefined);
  }
  if (result.outcome === "published" || result.outcome === "replayed") {
    try {
      // Publication removes rows from the Role-wide Ready pool shown in both
      // Review and Outreach, so invalidate the shared Role layout once.
      revalidatePath(`/roles/${request.roleId}`, "layout");
    } catch {
      // A refresh failure cannot erase an already-committed publication.
    }
  }
  return result;
}

/** A per-Member presentation acknowledgement, never a publication or sending command. */
export async function dismissMembersBatchAction(
  _previous: MembersDismissalState,
  formData: FormData,
): Promise<MembersDismissalState> {
  const actor = await requireActiveMember();
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== 2 ||
    keys.some((key) => formData.getAll(key).length !== 1)
  )
    return { status: "error", code: "invalid_request" };
  const input = inputSchema.safeParse(
    Object.fromEntries(keys.map((key) => [key, formData.get(key)])),
  );
  if (!input.success) return { status: "error", code: "invalid_request" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const actorPair = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    const result = await database.loadCampaignMembersSnapshot({
      ...actorPair,
      roleId: input.data.roleId,
      offset: 0,
      limit: 1,
    });
    if (result.outcome === "actor_forbidden")
      return { status: "error", code: "actor_forbidden" };
    if (result.outcome === "role_not_found")
      return { status: "error", code: "not_found" };
    if (
      result.outcome !== "loaded" ||
      result.snapshot.batches.kind !== "available"
    )
      return { status: "error", code: "unavailable" };
    if (result.snapshot.base.roleArchived)
      return { status: "error", code: "archived" };
    if (
      !result.snapshot.batches.value.some(
        (batch) => batch.batchId === input.data.batchId,
      )
    )
      return { status: "error", code: "not_found" };
    const dismissal = await database.dismissPublicationBatchSummary({
      ...actorPair,
      batchId: input.data.batchId,
    });
    if (
      dismissal.outcome === "not_found" ||
      dismissal.outcome === "actor_forbidden"
    )
      return { status: "error", code: dismissal.outcome };
    revalidatePath(`/roles/${input.data.roleId}/outreach`);
    return { status: "success", batchId: input.data.batchId };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}

/**
 * A Role-wide presentation acknowledgement of the bounces one rendered card
 * named. It changes no membership, campaign or sending state. A stale token
 * refreshes the card so a newer bounce is shown rather than hidden.
 */
export async function acknowledgeBouncesAction(
  _previous: BounceAcknowledgementState,
  formData: FormData,
): Promise<BounceAcknowledgementState> {
  const actor = await requireActiveMember();
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== 2 ||
    keys.some((key) => formData.getAll(key).length !== 1)
  )
    return { status: "error", code: "invalid_request" };
  const input = bounceInputSchema.safeParse(
    Object.fromEntries(keys.map((key) => [key, formData.get(key)])),
  );
  if (!input.success) return { status: "error", code: "invalid_request" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await acknowledgeCampaignBounces(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.data.roleId,
      token: input.data.token,
      correlationId: randomUUID(),
    });
    const settled =
      result.outcome === "acknowledged" ||
      result.outcome === "already_acknowledged";
    if (settled || result.outcome === "stale") {
      try {
        revalidatePath(`/roles/${input.data.roleId}/outreach`);
      } catch {
        // A refresh failure cannot undo a committed acknowledgement.
      }
    }
    return settled
      ? { status: "success" }
      : { status: "error", code: result.outcome };
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
