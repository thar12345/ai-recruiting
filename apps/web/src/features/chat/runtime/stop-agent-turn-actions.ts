"use server";

import "server-only";

import { randomUUID } from "node:crypto";
import { stopAgentTurn } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type { StopAgentTurnActionState } from "./stop-agent-turn-action-state";

const schema = z.object({ turnId: z.uuid() }).strict();

/**
 * The Member's Stop for one of their own turns. The turn's runner sees the stop
 * at its next check, aborts the model call and writes nothing more.
 */
export async function stopAgentTurnAction(
  formData: FormData,
): Promise<StopAgentTurnActionState> {
  const actor = await requireActiveMember();
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== 1 ||
    submitted[0] !== "turnId" ||
    formData.getAll("turnId").length !== 1
  ) {
    return { status: "error", code: "invalid" };
  }
  const input = schema.safeParse({ turnId: formData.get("turnId") });
  if (!input.success) return { status: "error", code: "invalid" };

  let database: Database | undefined;
  let outcome: Awaited<ReturnType<typeof stopAgentTurn>>["outcome"];
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    ({ outcome } = await stopAgentTurn(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      turnId: input.data.turnId,
    }));
  } catch {
    // An uncertain command is never reported as stopped.
    return { status: "error", code: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  switch (outcome) {
    case "stopped":
    case "already_stopped":
      return { status: "stopped" };
    case "already_settled":
      return { status: "settled" };
    case "not_found":
      return { status: "error", code: "not_found" };
    case "actor_forbidden":
      return { status: "error", code: "forbidden" };
    case "invalid_request":
      return { status: "error", code: "invalid" };
    default:
      return { status: "error", code: "unavailable" };
  }
}
