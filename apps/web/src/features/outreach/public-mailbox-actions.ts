"use server";

import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { PublicMailboxConnectionState } from "./client-mailbox-view";
import {
  clientMailboxTokenSchema,
  hashClientMailboxToken,
} from "./client-mailbox-token.server";

const schema = z.object({ token: clientMailboxTokenSchema }).strict();

/** The invite token is the capability: this entry point must never accept an
 * admin token, actor, email, Role or provider URL as a substitute. */
export async function requestPublicMailboxConnectionAction(
  _previous: PublicMailboxConnectionState,
  form: FormData,
): Promise<PublicMailboxConnectionState> {
  const keys = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== 1 ||
    keys[0] !== "token" ||
    form.getAll("token").length !== 1
  )
    return { status: "unavailable" };
  const parsed = schema.safeParse({ token: form.get("token") });
  if (!parsed.success) return { status: "unavailable" };
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await database.requestClientMailboxConnection(
      hashClientMailboxToken(parsed.data.token),
    );
    if (result.outcome !== "accepted" && result.outcome !== "pending")
      return { status: "unavailable" };
    try {
      revalidatePath(`/connect/email/${parsed.data.token}`);
    } catch {
      /* Durable work is already admitted. */
    }
    return { status: "pending" };
  } catch {
    return { status: "unavailable" };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
