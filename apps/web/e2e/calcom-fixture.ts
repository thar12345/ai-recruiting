import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";

async function withClient<T>(
  worker: boolean,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString: worker
      ? localWorkerDatabaseUrl
      : resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_e2e_calcom",
    connectionTimeoutMillis: 10000,
    query_timeout: 10000,
  });
  try {
    await client.connect();
    await client.query("begin");
    if (!worker) await client.query("set local role provena_migrator");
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

/** A fresh Company with one live Role naming a synthetic hiring manager. */
export async function createCalcomFixture(memberId: string) {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const roleId = randomUUID();
  const email = `manager-${suffix}@example.test`;
  await withClient(false, async (client) => {
    await client.query(
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,$2,$3,'America/New_York',$4)`,
      [companyId, `Booking Co ${suffix}`, `booking-co-${suffix}`, memberId],
    );
    await client.query(
      `insert into app.roles(id,company_id,title,status,time_zone,hiring_manager_email,created_by_member_id)
       values($1,$2,'Founding Engineer','active','America/New_York',$3,$4)`,
      [roleId, companyId, email, memberId],
    );
  });
  return { companyId, companySlug: `booking-co-${suffix}`, roleId, email };
}

const envelope = (tag: string) =>
  `v1.1.${"A".repeat(16)}.${tag.padEnd(22, "x")}`;

/**
 * Stands in for cal.com: the setup claim and settlement go through the same
 * worker doors setup-calcom-connection-v1 uses, so no provider is contacted.
 */
export async function settleSyntheticCalcom(
  email: string,
  outcome: "connected" | "torn_down",
) {
  const connectionId = await withClient(false, async (client) => {
    const result = await client.query<{ id: string }>(
      `select a.provider_connection_id as id from app.calcom_accounts a
       where a.hiring_manager_email=$1 and a.work_status='pending'`,
      [email],
    );
    const id = result.rows[0]?.id;
    if (id === undefined) throw new Error("Synthetic cal.com work missing");
    return id;
  });
  await withClient(true, async (client) => {
    const claimToken = randomUUID();
    const claimed = await client.query<{ value: unknown }>(
      "select private.claim_calcom_connection_work($1,$2) as value",
      [connectionId, claimToken],
    );
    z.object({
      connectionId: z.literal(connectionId),
      operation: z.enum(outcome === "connected" ? ["setup"] : ["teardown"]),
    })
      .passthrough()
      .parse(claimed.rows[0]?.value);
    const settlement =
      outcome === "connected"
        ? {
            outcome,
            accessTokenEnvelope: envelope("access"),
            refreshTokenEnvelope: null,
            accessTokenExpiresAt: null,
            calcomUserId: 4242,
            calcomEmail: email,
            webhookId: "4242",
            webhookSecretEnvelope: envelope("secret"),
          }
        : { outcome };
    const settled = await client.query<{ value: string }>(
      "select private.settle_calcom_connection_work($1,$2,$3::jsonb) as value",
      [connectionId, claimToken, JSON.stringify(settlement)],
    );
    if (settled.rows[0]?.value !== "settled")
      throw new Error("Synthetic cal.com settlement lost");
  });
}

export async function readSyntheticCalcom(email: string) {
  return withClient(false, async (client) => {
    const result = await client.query<{
      status: string;
      work: string;
      envelope_only: boolean;
    }>(
      `select c.status::text as status, a.work_status as work,
         coalesce(a.access_token_envelope, '') !~ '^cal_' as envelope_only
       from app.calcom_accounts a join app.provider_connections c on c.id=a.provider_connection_id
       where a.hiring_manager_email=$1`,
      [email],
    );
    return result.rows[0] ?? null;
  });
}
