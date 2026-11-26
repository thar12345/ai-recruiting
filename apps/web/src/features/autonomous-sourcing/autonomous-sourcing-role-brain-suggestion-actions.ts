"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { resolveAutonomousSourcingRoleBrainSuggestion } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { autonomousSourcingRoleBrainSuggestionResolutions } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  AutonomousSourcingRoleBrainSuggestionActionErrorCode,
  AutonomousSourcingRoleBrainSuggestionActionState,
} from "./autonomous-sourcing-role-brain-suggestion-action-state";

const lockVersionSchema = z.string().regex(/^(0|[1-9]\d{0,17})$/u);
const fieldsSchema = z
  .object({
    expectedLockVersion: lockVersionSchema,
    idempotencyKey: z.uuid(),
    resolution: z.enum(autonomousSourcingRoleBrainSuggestionResolutions),
    roleId: z.uuid(),
    suggestionId: z.uuid(),
  })
  .strict();
const keys = new Set([
  "roleId",
  "suggestionId",
  "resolution",
  "expectedLockVersion",
  "idempotencyKey",
]);

function learningsPath(roleId: string): string {
  return `/beta/autonomous-sourcing/${roleId}/learnings`;
}

function revalidateLearnings(roleId: string): void {
  // A failure here must not hide a write that is already stored.
  try {
    revalidatePath(learningsPath(roleId));
  } catch {
    // The page shows the stored suggestions on its next load regardless.
  }
}

/**
 * Framework fields ($ACTION_*) are not part of the contract. Everything else must
 * be exactly the expected keys, each posted once, so a client cannot add an actor
 * id or any other field the command did not ask for.
 */
function readForm(formData: FormData) {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return null;
  }
  const parsed = fieldsSchema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  return parsed.success ? parsed.data : null;
}

const error = (
  code: AutonomousSourcingRoleBrainSuggestionActionErrorCode,
): AutonomousSourcingRoleBrainSuggestionActionState => ({
  code,
  status: "error",
});

type Answer = Awaited<
  ReturnType<typeof resolveAutonomousSourcingRoleBrainSuggestion>
>;

/** Words an answer: closed as asked, refused for a reason the Member can act on, or unknown. */
function stateOf(
  answer: Answer,
  resolution: "dismissed" | "done",
): AutonomousSourcingRoleBrainSuggestionActionState {
  switch (answer.outcome) {
    case "resolved":
    case "replayed":
      return { resolution, status: "success" };
    case "stale":
      return error("stale");
    case "already_resolved":
      return error("already_resolved");
    case "out_of_date":
      return error("out_of_date");
    case "idempotency_conflict":
      return error("conflict");
    case "invalid_request":
      return error("invalid");
    case "not_found":
    case "role_not_found":
      return error("not_found");
    default:
      // An outcome this build does not know is never success.
      return error("unavailable");
  }
}

/**
 * Closes one Role Brain suggestion as dismissed or done. It changes nothing else: the
 * Role Brain is edited on the Role Overview. A refusal that means the suggestion moved
 * on refreshes the page, so the Member sees where it went.
 */
export async function resolveAutonomousSourcingRoleBrainSuggestionAction(
  _state: AutonomousSourcingRoleBrainSuggestionActionState,
  formData: FormData,
): Promise<AutonomousSourcingRoleBrainSuggestionActionState> {
  const fields = readForm(formData);
  if (fields === null) return error("invalid");
  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();

  let database: Database | undefined;
  let answer: Answer;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    answer = await resolveAutonomousSourcingRoleBrainSuggestion(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      idempotencyKey: fields.idempotencyKey,
      resolution: fields.resolution,
      roleId: fields.roleId,
      suggestionId: fields.suggestionId,
    });
  } catch {
    return error("unavailable");
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (answer.outcome === "actor_forbidden") redirect("/not-authorized");
  const state = stateOf(answer, fields.resolution);
  if (
    state.status === "success" ||
    answer.outcome === "stale" ||
    answer.outcome === "already_resolved" ||
    answer.outcome === "out_of_date"
  ) {
    revalidateLearnings(fields.roleId);
  }
  return state;
}
