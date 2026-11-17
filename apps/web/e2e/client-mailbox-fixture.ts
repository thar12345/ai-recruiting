import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import { createOutreachFixture } from "./outreach-fixture";

const syntheticWorkspaceId = "7646c55a-6b70-4fa1-8f97-5a1b7243a650";

async function withClient<T>(
  worker: boolean,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString: worker
      ? localWorkerDatabaseUrl
      : resolveLocalDatabaseConnectionUrl(),
    application_name: "provena_e2e_client_mailbox",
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

export async function createClientMailboxFixture(memberId: string) {
  const first = await createOutreachFixture("ready", memberId);
  const nextRoleId = randomUUID();
  await withClient(false, async (client) => {
    await client.query(
      `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
      values($1,$2,'Account Executive','active','America/New_York',$3)`,
      [nextRoleId, first.companyId, memberId],
    );
  });
  return {
    ...first,
    nextRoleId,
    nextRoleTitle: "Account Executive",
    email: `jamie-${randomUUID().slice(0, 8)}@example.test`,
  };
}

/** Provider-free responses enter through the same one-owner worker doors. Only
 * this synthetic session's due time is advanced; no provider or Google is used. */
export async function settleSyntheticClientMailbox(
  email: string,
  phase: "initialize" | "connected" | "wrong_email" | "disconnect",
) {
  const work = await withClient(false, async (client) => {
    const result = await client.query<{
      id: string;
      connection_id: string;
      workspace_json: string | null;
    }>(
      `select s.id, c.id as connection_id, (c.config_json->'workspace_id')::text as workspace_json
      from app.client_mailbox_oauth_sessions s
      join app.provider_connections c on c.id=s.provider_connection_id
      left join app.client_mailbox_invitations i on i.id=s.invitation_id
      left join app.sending_inboxes b on b.id=s.sending_inbox_id
      where coalesce(i.email,b.email::text)=$1 and s.status='pending' order by s.created_at desc limit 1`,
      [email],
    );
    const work = result.rows[0];
    if (work === undefined) throw new Error("Synthetic mailbox work missing");
    const bound = await client.query(
      `update app.provider_connections set config_json=jsonb_set(config_json,'{workspace_id}',to_jsonb($2::text),true)
       where id=$1 and provider='instantly' and scope_type='global' and scope_key='global'
         and company_id is null and status='connected' and revoked_at is null`,
      [work.connection_id, syntheticWorkspaceId],
    );
    if (bound.rowCount !== 1)
      throw new Error("Synthetic mailbox connection unavailable");
    await client.query(
      `update app.client_mailbox_oauth_sessions set next_attempt_at=now()-interval '1 hour' where id=$1`,
      [work.id],
    );
    return work;
  });
  try {
    await withClient(true, async (client) => {
      const result = await client.query<{ value: unknown }>(
        "select private.claim_client_mailbox_work() as value",
      );
      const claim = z
        .object({
          id: z.uuid(),
          claimToken: z.uuid(),
          providerConnectionId: z.literal(work.connection_id),
          providerWorkspaceId: z.literal(syntheticWorkspaceId),
          operation: z.enum(["initialize", "poll", "disconnect"]),
        })
        .passthrough()
        .parse(result.rows[0]?.value);
      if (
        claim.id !== work.id ||
        claim.operation !==
          (phase === "initialize"
            ? "initialize"
            : phase === "disconnect"
              ? "disconnect"
              : "poll")
      )
        throw new Error("Synthetic mailbox claim did not match");
      const value =
        phase === "initialize"
          ? {
              authorizationUrl:
                "https://accounts.google.com/o/oauth2/v2/auth?client_id=synthetic-fixture",
              sessionId: `synthetic-${randomUUID()}`,
              expiresAt: new Date(Date.now() + 3600000).toISOString(),
            }
          : phase === "disconnect"
            ? { status: "disconnected" }
            : {
                status: "connected",
                email: phase === "wrong_email" ? "wrong@example.test" : email,
              };
      await client.query(
        "select private.settle_client_mailbox_work($1,$2,$3::jsonb)",
        [
          claim.id,
          claim.claimToken,
          JSON.stringify({ outcome: "accepted", value }),
        ],
      );
    });
  } finally {
    await withClient(false, async (client) => {
      const restored = await client.query(
        `update app.provider_connections set config_json=case when $2::text is null
         then config_json-'workspace_id' else jsonb_set(config_json,'{workspace_id}',$2::jsonb,true) end
         where id=$1 and config_json->>'workspace_id'=$3`,
        [work.connection_id, work.workspace_json, syntheticWorkspaceId],
      );
      if (restored.rowCount !== 1)
        throw new Error("Synthetic mailbox workspace restoration failed");
    });
  }
}

export async function readSyntheticClientMailbox(email: string) {
  return withClient(false, async (client) => {
    const result = await client.query<{
      id: string;
      company_id: string;
      status: string;
      role_id: string | null;
      origin: string;
      effective_daily_cap: number;
      warmup_enabled: boolean;
      assignment_count: number;
      connection_count: number;
      launch_count: number;
    }>(
      `select b.id,b.company_id,b.client_connection_status status,a.role_id,b.origin,private.sending_inbox_daily_cap(b.id) effective_daily_cap,b.warmup_enabled,
      (select count(*)::integer from app.client_mailbox_assignments where sending_inbox_id=b.id) assignment_count,
      (select count(*)::integer from app.client_mailbox_oauth_sessions s join app.client_mailbox_invitations i on i.id=s.invitation_id where i.sending_inbox_id=b.id) connection_count,
      (select count(*)::integer from app.campaigns where company_id=b.company_id and launched_at is not null) launch_count
      from app.sending_inboxes b left join app.client_mailbox_assignments a on a.sending_inbox_id=b.id and a.ended_at is null where b.email=$1`,
      [email],
    );
    return result.rows[0] ?? null;
  });
}

/** Advance only this synthetic invitation's provider URL expiry so cleanup can
 * be attested after the real lifecycle guard has first refused it. */
export async function expireSyntheticClientMailboxAuthorization(email: string) {
  z.string()
    .regex(/^jamie-[a-f0-9]{8}@example\.test$/u)
    .parse(email);
  await withClient(false, async (client) => {
    const result = await client.query(
      `update app.client_mailbox_oauth_sessions s set provider_expires_at=now()-interval '1 second'
       from app.client_mailbox_invitations i where i.id=s.invitation_id and i.email=$1
       and s.provider_expires_at is not null`,
      [email],
    );
    if (result.rowCount !== 1)
      throw new Error("Synthetic mailbox expiry target missing");
  });
}
