"use server";

import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import {
  toPublishReadyPool,
  type PublishReadyPool,
} from "./publish-selection-state";

const inputSchema = z.object({ roleId: z.uuid() }).strict();

/** Protected read only. PUB-10 owns mounting the dialog and its publication command. */
export async function loadReadyPoolAction(
  input: unknown,
): Promise<PublishReadyPool> {
  const actor = await requireActiveMember();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { outcome: "unavailable" };
  let database: Database | undefined;
  let forbidden = false;
  let view: PublishReadyPool = { outcome: "unavailable" };
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.loadReadyPool({
      roleId: parsed.data.roleId,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
    });
    forbidden = result.outcome === "actor_forbidden";
    view = toPublishReadyPool(result);
  } catch {
    // Unreadable operands never produce a selectable fallback pool.
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (forbidden) redirect("/not-authorized");
  return view;
}
