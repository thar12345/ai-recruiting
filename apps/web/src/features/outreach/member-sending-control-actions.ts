"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import type {
  ResumeEnrollmentActionState,
  StopEnrollmentActionState,
} from "./member-sending-control-state";

const inputSchema = z
  .object({ roleId: z.uuid(), enrollmentId: z.uuid() })
  .strict();

function parseInput(formData: FormData) {
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== 2 ||
    keys.some((key) => formData.getAll(key).length !== 1)
  )
    return null;
  const input = inputSchema.safeParse(
    Object.fromEntries(keys.map((key) => [key, formData.get(key)])),
  );
  return input.success ? input.data : null;
}

async function close(database: Database | undefined) {
  await database?.close().catch(() => undefined);
}

export async function stopEnrollmentAction(
  _previous: StopEnrollmentActionState,
  formData: FormData,
): Promise<StopEnrollmentActionState> {
  const actor = await requireActiveMember();
  const input = parseInput(formData);
  if (input === null) return { status: "error", code: "invalid_request" };
  let database: Database | undefined;
  let result: Awaited<ReturnType<Database["stopEnrollment"]>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await database.stopEnrollment({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.roleId,
      enrollmentId: input.enrollmentId,
      correlationId: randomUUID(),
    });
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await close(database);
  }
  if (result.outcome !== "stop_requested") {
    return { status: "error", code: result.outcome };
  }
  try {
    revalidatePath(`/roles/${input.roleId}/outreach`);
  } catch {
    // A refresh failure cannot erase an accepted transition request.
  }
  return {
    status: "success",
    enrollmentId: result.enrollmentId,
    transitionId: result.transitionId,
  };
}

export async function resumeEnrollmentAction(
  _previous: ResumeEnrollmentActionState,
  formData: FormData,
): Promise<ResumeEnrollmentActionState> {
  const actor = await requireActiveMember();
  const input = parseInput(formData);
  if (input === null) return { status: "error", code: "invalid_request" };
  let database: Database | undefined;
  let result: Awaited<ReturnType<Database["resumeEnrollment"]>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await database.resumeEnrollment({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: input.roleId,
      enrollmentId: input.enrollmentId,
      correlationId: randomUUID(),
    });
  } catch {
    return { status: "error", code: "unavailable" };
  } finally {
    await close(database);
  }
  if (result.outcome !== "resume_requested") {
    return { status: "error", code: result.outcome };
  }
  try {
    revalidatePath(`/roles/${input.roleId}/outreach`);
  } catch {
    // A refresh failure cannot erase an accepted transition request.
  }
  return {
    status: "success",
    enrollmentId: result.enrollmentId,
    transitionId: result.transitionId,
  };
}
