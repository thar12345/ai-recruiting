import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

/**
 * Turns the chat for every active Member on or off through the operator door,
 * as `pnpm members:chat-rollout` does against the local database. It is the one
 * switch every server and spec shares, so only the suite that owns it calls it.
 */
export async function setChatRolloutEveryone(everyone: boolean): Promise<void> {
  const owner = new Client({
    application_name: "provena_e2e_chat_rollout",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await owner.query(
        "select outcome from private.set_chat_rollout($1::boolean)",
        [everyone],
      );
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  } finally {
    await owner.end().catch(() => undefined);
  }
}
