import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

async function withFixtureClient<T>(
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: "provena_e2e_linkedin_sequence",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    await client.query("begin");
    await client.query("set local role provena_migrator");
    const result = await operation(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function readLinkedInVersions(roleId: string) {
  return withFixtureClient(async (client) => {
    const result = await client.query<{
      id: string;
      version_number: number;
      connection_note: string;
      recruiting_message: string;
      restored_from_version_id: string | null;
    }>(
      `select v.id, v.version_number, v.connection_note, v.recruiting_message,
               v.restored_from_version_id
          from app.linkedin_sequence_versions v
          join app.campaigns c on c.id = v.campaign_id
         where c.role_id = $1::uuid order by v.version_number`,
      [roleId],
    );
    return result.rows;
  });
}

// Verified account installation has no runtime producer until PRO-612.
// This matches the synthetic sender setup in the authoring pgTAP suite.
export async function installSyntheticLinkedInSender(
  roleId: string,
): Promise<void> {
  await withFixtureClient(async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into app.linkedin_sequence_sender_contexts
        (campaign_id, physical_sender_id, first_name, title)
       select id, $2::uuid, 'Jordan', 'Hiring manager'
         from app.campaigns where role_id = $1::uuid returning id`,
      [roleId, randomUUID()],
    );
    const sender = result.rows[0];
    if (!sender) throw new Error("Synthetic LinkedIn campaign missing");
    await client.query(
      `update app.linkedin_sequence_states
          set current_sender_context_id = $2::uuid, lock_version = lock_version + 1
        where campaign_id = (select id from app.campaigns where role_id = $1::uuid)`,
      [roleId, sender.id],
    );
  });
}
