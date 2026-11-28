"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { LinkedInRemoteControlReadPort } from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import { loadWebServerConfig } from "@provena/config/web-server";
import { revalidatePath } from "next/cache";
import { requireActiveMember } from "@/lib/auth/require-member";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import type {
  LinkedInActivateActionState,
  LinkedInControlActionState,
  LinkedInResumeActionState,
} from "./linkedin-control-action-state";

const generation = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,15})$/u)
  .transform(Number)
  .refine(Number.isSafeInteger);
const pauseSchema = z
  .object({
    roleId: z.uuid(),
    expectedGeneration: generation,
    idempotencyKey: z.uuid(),
  })
  .strict();
const stopSchema = z
  .object({
    roleId: z.uuid(),
    enrollmentId: z.uuid(),
    expectedStatus: z.enum(["pending", "active", "paused"]),
    idempotencyKey: z.uuid(),
  })
  .strict();
const resumeSchema = z
  .object({
    roleId: z.uuid(),
    expectedGeneration: generation,
    reviewFingerprint: z
      .string()
      .min(1)
      .max(256)
      .regex(/^[A-Za-z0-9:_+/=-]+$/u),
    idempotencyKey: z.uuid(),
    reviewed: z.literal("true"),
  })
  .strict();
const activateSchema = z
  .object({
    roleId: z.uuid(),
    versionId: z.uuid(),
    senderContextId: z.uuid(),
    lockVersion: z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
      .refine((value) => BigInt(value) <= BigInt("9223372036854775807")),
    idempotencyKey: z.uuid(),
  })
  .strict();
function input(form: FormData) {
  const keys = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  return keys.some((key) => form.getAll(key).length !== 1)
    ? null
    : Object.fromEntries(keys.map((key) => [key, form.get(key)]));
}
function outcome(
  value: string,
  kind: "pause" | "stop",
): LinkedInControlActionState {
  if (
    (kind === "pause" && value === "paused") ||
    (kind === "stop" && (value === "stopping" || value === "stopped"))
  )
    return { status: "success", outcome: value };
  if (value === "actor_forbidden")
    return { status: "error", code: "forbidden" };
  if (value === "invalid_request") return { status: "error", code: "invalid" };
  if (
    value === "not_found" ||
    value === "not_activated" ||
    value === "conflict" ||
    value === "incomplete"
  )
    return { status: "error", code: value };
  return { status: "error", code: "unavailable" };
}
export async function pauseLinkedInRoleAction(
  _previous: LinkedInControlActionState,
  form: FormData,
): Promise<LinkedInControlActionState> {
  const actor = await requireActiveMember();
  const parsed = pauseSchema.safeParse(input(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  const workspace = await loadRoleWorkspaceData(parsed.data.roleId);
  if (workspace.status !== "ready")
    return {
      status: "error",
      code: workspace.status === "not_found" ? "not_found" : "unavailable",
    };
  let database: Database | undefined;
  let result: LinkedInControlActionState;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const command = await database.pauseLinkedInRole(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        ...parsed.data,
        companyId: workspace.view.companyId,
        correlationId: randomUUID(),
      },
    );
    result = outcome(command.outcome, "pause");
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (result.status === "success") {
    try {
      revalidatePath(`/roles/${parsed.data.roleId}/outreach`);
    } catch {
      /* Stored local control remains accepted even when refresh fails. */
    }
  }
  return result;
}
export async function stopLinkedInEnrollmentAction(
  _previous: LinkedInControlActionState,
  form: FormData,
): Promise<LinkedInControlActionState> {
  const actor = await requireActiveMember();
  const parsed = stopSchema.safeParse(input(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  const workspace = await loadRoleWorkspaceData(parsed.data.roleId);
  if (workspace.status !== "ready")
    return {
      status: "error",
      code: workspace.status === "not_found" ? "not_found" : "unavailable",
    };
  let database: Database | undefined;
  let result: LinkedInControlActionState;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const command = await database.stopLinkedInEnrollment(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        ...parsed.data,
        companyId: workspace.view.companyId,
        correlationId: randomUUID(),
      },
    );
    result = outcome(command.outcome, "stop");
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (result.status === "success") {
    try {
      revalidatePath(`/roles/${parsed.data.roleId}/outreach`);
    } catch {
      /* Stored local control remains accepted even when refresh fails. */
    }
  }
  return result;
}
function resumeOutcome(
  result: Readonly<{ outcome: string; generation?: unknown }>,
): LinkedInResumeActionState {
  if (result.outcome === "resumed")
    return typeof result.generation === "number" &&
      Number.isSafeInteger(result.generation)
      ? { status: "success", generation: result.generation }
      : { status: "error", code: "unavailable" };
  if (result.outcome === "actor_forbidden")
    return { status: "error", code: "forbidden" };
  if (result.outcome === "invalid_request")
    return { status: "error", code: "invalid" };
  if (
    result.outcome === "not_found" ||
    result.outcome === "conflict" ||
    result.outcome === "not_resumable" ||
    result.outcome === "controls_in_flight" ||
    result.outcome === "review_stale" ||
    result.outcome === "incomplete"
  )
    return { status: "error", code: result.outcome };
  return { status: "error", code: "unavailable" };
}
/**
 * Explicit, reviewed Resume. It reopens Provena's own LinkedIn activation and
 * makes no HeyReach call: paused campaigns stay paused and nothing is sent.
 */
export async function resumeLinkedInRoleAction(
  _previous: LinkedInResumeActionState,
  form: FormData,
): Promise<LinkedInResumeActionState> {
  const actor = await requireActiveMember();
  const parsed = resumeSchema.safeParse(input(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  const workspace = await loadRoleWorkspaceData(parsed.data.roleId);
  if (workspace.status !== "ready")
    return {
      status: "error",
      code: workspace.status === "not_found" ? "not_found" : "unavailable",
    };
  let database: Database | undefined;
  let result: LinkedInResumeActionState;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const port: LinkedInRemoteControlReadPort = database;
    const command = await port.resumeLinkedInRole(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        companyId: workspace.view.companyId,
        roleId: parsed.data.roleId,
        expectedGeneration: parsed.data.expectedGeneration,
        reviewFingerprint: parsed.data.reviewFingerprint,
        idempotencyKey: parsed.data.idempotencyKey,
        correlationId: randomUUID(),
      },
    );
    result = resumeOutcome(command);
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (result.status === "success") {
    try {
      revalidatePath(`/roles/${parsed.data.roleId}/outreach`);
    } catch {
      /* The committed Resume stands even when refresh fails. */
    }
  }
  return result;
}
function activateOutcome(value: string): LinkedInActivateActionState {
  if (value === "activated" || value === "replayed")
    return { status: "success" };
  if (value === "actor_forbidden")
    return { status: "error", code: "forbidden" };
  if (value === "invalid_request") return { status: "error", code: "invalid" };
  if (
    value === "not_found" ||
    value === "conflict" ||
    value === "review_required" ||
    value === "sender_unavailable" ||
    value === "role_unavailable"
  )
    return { status: "error", code: value };
  return { status: "error", code: "unavailable" };
}
/**
 * The CPL's deliberate start of LinkedIn outreach for a Role. It binds the
 * exact reviewed sequence version and sender the page showed and only queues
 * candidates for admission; every HeyReach effect stays behind delivery
 * authority.
 */
export async function activateLinkedInRoleAction(
  _previous: LinkedInActivateActionState,
  form: FormData,
): Promise<LinkedInActivateActionState> {
  const actor = await requireActiveMember();
  const parsed = activateSchema.safeParse(input(form));
  if (!parsed.success) return { status: "error", code: "invalid" };
  let database: Database | undefined;
  let result: LinkedInActivateActionState;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const command = await database.activateLinkedInRole(
      { actorMemberId: actor.id, actorAuthUserId: actor.authUserId },
      {
        roleId: parsed.data.roleId,
        expectedVersionId: parsed.data.versionId,
        expectedSenderContextId: parsed.data.senderContextId,
        expectedLockVersion: BigInt(parsed.data.lockVersion),
        idempotencyKey: parsed.data.idempotencyKey,
        correlationId: randomUUID(),
      },
    );
    result = activateOutcome(command.outcome);
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (result.status === "success") {
    try {
      revalidatePath(`/roles/${parsed.data.roleId}/outreach`);
    } catch {
      /* The committed activation stands even when refresh fails. */
    }
  }
  return result;
}
