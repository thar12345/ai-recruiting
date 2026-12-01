import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWebDatabaseUrl } from "../../../scripts/local/environment.js";

type Inviter = Readonly<{ memberId: string; authUserId: string }>;

async function withClient<T>(
  kind: "owner" | "web",
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString:
      kind === "owner"
        ? resolveLocalDatabaseConnectionUrl()
        : localWebDatabaseUrl,
    application_name: "provena_e2e_client_connect",
    connectionTimeoutMillis: 10000,
    query_timeout: 10000,
  });
  try {
    await client.connect();
    await client.query("begin");
    if (kind === "owner") await client.query("set local role provena_migrator");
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

/** A fresh Company owned by the synthetic Member. */
export async function createClientConnectCompany(memberId: string) {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const name = `Connect Co ${suffix}`;
  await withClient("owner", async (client) => {
    await client.query(
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,$2,$3,'America/New_York',$4)`,
      [companyId, name, `connect-co-${suffix}`, memberId],
    );
  });
  return { companyId, name };
}

/**
 * Creates a link through the real web door with a token generated here, so the
 * raw token reaches the browser exactly as a Member would send it.
 */
export async function createClientConnectInvitationFixture(
  inviter: Inviter,
  options: Readonly<{
    companyId: string;
    contactEmail?: string;
    contactName?: string | null;
  }>,
) {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const receipt = await withClient("web", async (client) => {
    const result = await client.query<{ value: unknown }>(
      `select private.create_client_connect_invitation(
         $1::uuid,$2::uuid,$3::uuid,null,null,$4::text,$5::text,$6::text,$7::uuid,$8::uuid) as value`,
      [
        inviter.memberId,
        inviter.authUserId,
        options.companyId,
        options.contactEmail ??
          `client-${randomUUID().slice(0, 8)}@example.test`,
        options.contactName ?? null,
        tokenHash,
        randomUUID(),
        randomUUID(),
      ],
    );
    return z
      .object({
        outcome: z.literal("accepted"),
        invitationId: z.uuid(),
        expiresAt: z.string(),
        lockVersion: z.literal(0),
      })
      .parse(result.rows[0]?.value);
  });
  return { token, tokenHash, path: `/connect/mcp/${token}`, ...receipt };
}

export async function revokeClientConnectInvitationFixture(
  inviter: Inviter,
  invitationId: string,
) {
  await withClient("web", async (client) => {
    const result = await client.query<{ value: unknown }>(
      "select private.revoke_client_connect_invitation($1::uuid,$2::uuid,$3::uuid,$4::uuid) as value",
      [inviter.memberId, inviter.authUserId, invitationId, randomUUID()],
    );
    z.object({ outcome: z.literal("accepted") })
      .passthrough()
      .parse(result.rows[0]?.value);
  });
}

/**
 * No producer makes an expired link before its time, so this moves the whole
 * seven-day window into the past, which keeps the expiry check satisfied.
 */
export async function expireClientConnectInvitationFixture(
  invitationId: string,
) {
  await withClient("owner", async (client) => {
    await client.query(
      `update app.client_connect_invitations
       set created_at = created_at - interval '8 days',
         expires_at = expires_at - interval '8 days'
       where id = $1`,
      [invitationId],
    );
  });
}

export async function readClientConnectInvitation(invitationId: string) {
  return withClient("owner", async (client) => {
    const result = await client.query<{
      status: string;
      opened_at: Date | null;
      lock_version: string;
    }>(
      "select status, opened_at, lock_version::text from app.client_connect_invitations where id=$1",
      [invitationId],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Synthetic invitation missing");
    return {
      status: row.status,
      openedAt: row.opened_at,
      lockVersion: Number(row.lock_version),
    };
  });
}
