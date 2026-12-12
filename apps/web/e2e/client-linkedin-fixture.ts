import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { createOutreachFixture } from "./outreach-fixture";
import { localWebDatabaseUrl } from "../../../scripts/local/environment.js";

async function withClient<T>(
  kind: "owner" | "web",
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString:
      kind === "owner"
        ? resolveLocalDatabaseConnectionUrl()
        : localWebDatabaseUrl,
    application_name: "provena_e2e_linkedin_connection",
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
export async function createClientLinkedInFixture(memberId: string) {
  const role = await createOutreachFixture("ready", memberId);
  const token = randomBytes(32).toString("base64url"),
    tokenHash = createHash("sha256").update(token).digest("hex");
  const providerId = randomUUID();
  const authUserId = await withClient("owner", async (client) => {
    // Verified workspace facts have no offline provider producer; this mirrors
    // supabase/tests/314_client_linkedin_connection.test.sql.
    await client.query(
      `insert into app.provider_connections(id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id) values($1,'heyreach','company',$2::uuid::text,$2::uuid,'Synthetic LinkedIn workspace','connected','{}','{}',pg_catalog.transaction_timestamp(),$3)`,
      [providerId, role.companyId, memberId],
    );
    await client.query(
      `insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values($1,$2,'123','ready')`,
      [role.companyId, providerId],
    );
    const actor = await client.query<{ auth_user_id: string }>(
      "select auth_user_id from app.members where id=$1",
      [memberId],
    );
    return z.uuid().parse(actor.rows[0]?.auth_user_id);
  });
  await withClient("web", async (client) => {
    const result = await client.query<{ result: unknown }>(
      "select private.command_client_linkedin_invitation($1,$2,$3::jsonb) as result",
      [
        memberId,
        authUserId,
        JSON.stringify({
          action: "invite",
          companyId: role.companyId,
          roleId: role.roleId,
          invitationId: null,
          expectedLockVersion: 0,
          expectedProfileUrl: "https://www.linkedin.com/in/synthetic-manager/",
          senderTitle: "Hiring manager",
          proxyCountryCode: "CA",
          tokenHash,
          idempotencyKey: randomUUID(),
          correlationId: randomUUID(),
        }),
      ],
    );
    z.object({ outcome: z.literal("accepted") }).parse(result.rows[0]?.result);
  });
  return { ...role, token, tokenHash };
}
async function recordClientLinkedInConnectOutcome(
  tokenHash: string,
  observation:
    | Readonly<{ status: "connecting"; providerAccountId: string }>
    | Readonly<{ status: "rejected"; failureCode: "provider_unavailable" }>,
) {
  await withClient("web", async (client) => {
    const loaded = await client.query<{ result: unknown }>(
      "select private.load_client_linkedin_invitation($1) as result",
      [tokenHash],
    );
    const snapshot = z
      .object({
        outcome: z.literal("loaded"),
        canConnect: z.literal(true),
        attemptId: z.uuid().nullable(),
        lockVersion: z.number().int().nonnegative().safe(),
      })
      .parse(loaded.rows[0]?.result);
    const claim = await client.query<{ result: unknown }>(
      "select private.claim_client_linkedin_attempt($1,'connect',$2,$3) as result",
      [tokenHash, snapshot.attemptId, snapshot.lockVersion],
    );
    const record = z
      .object({
        outcome: z.literal("claimed"),
        attemptId: z.uuid(),
        claimToken: z.uuid(),
        generation: z.number().int().positive().safe(),
      })
      .parse(claim.rows[0]?.result);
    const settled = await client.query<{ result: unknown }>(
      "select private.settle_client_linkedin_attempt($1,$2,$3,$4::jsonb) as result",
      [
        record.attemptId,
        record.claimToken,
        record.generation,
        JSON.stringify(observation),
      ],
    );
    z.object({ outcome: z.literal("settled") }).parse(settled.rows[0]?.result);
  });
}
export async function markClientLinkedInRejected(tokenHash: string) {
  await recordClientLinkedInConnectOutcome(tokenHash, {
    status: "rejected",
    failureCode: "provider_unavailable",
  });
}
export async function markClientLinkedInAwaitingVerification(
  tokenHash: string,
) {
  await recordClientLinkedInConnectOutcome(tokenHash, {
    status: "connecting",
    providerAccountId: "123",
  });
}
export async function readClientLinkedInFixture(tokenHash: string) {
  return withClient("owner", async (client) => {
    const result = await client.query<{
      status: string;
      attempt_count: string;
      account_count: string;
      credential_columns: number;
    }>(
      `select invitation.status,(select count(*)::text from app.client_linkedin_attempts attempt where attempt.invitation_id=invitation.id) as attempt_count,(select count(*)::text from app.linkedin_sender_accounts account where account.company_id=invitation.company_id) as account_count,(select count(*)::integer from pg_catalog.pg_attribute where attrelid in ('app.client_linkedin_attempts'::regclass,'app.client_linkedin_invitations'::regclass) and not attisdropped and attname in ('password','pin','cookie','two_factor_secret')) as credential_columns from app.client_linkedin_invitations invitation where token_hash=$1`,
      [tokenHash],
    );
    return z
      .object({
        status: z.string(),
        attempt_count: z.string(),
        account_count: z.string(),
        credential_columns: z.number().int().nonnegative(),
      })
      .parse(result.rows[0]);
  });
}
