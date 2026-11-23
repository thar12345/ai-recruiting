import { randomInt, randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";

/**
 * Provider-free LinkedIn sender incident setup. The Role binding is written by
 * the web attach door and every status change by the worker's fenced health
 * claim and settle, so the schema-447 trigger opens and resolves the incident
 * and its Task exactly as production does. Company, Role, workspace and the
 * verified sender account have no offline producer (provider verification
 * needs HeyReach), so they are written as the migrator, matching
 * `linkedin-members-fixture.ts` and supabase/tests/324_linkedin_sender_incident_tasks.test.sql.
 * Each fixture has its own Company and provider workspace id, so the worker
 * health claim can only ever reach this fixture's account.
 */
const outcomeSchema = z.object({ outcome: z.string() });
const claimsSchema = z.array(
  z.object({
    senderAccountId: z.uuid(),
    claimToken: z.uuid(),
    generation: z.number().int().positive(),
  }),
);

async function withClient<T>(
  kind: "owner" | "web" | "worker",
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString:
      kind === "owner"
        ? resolveLocalDatabaseConnectionUrl()
        : kind === "web"
          ? localWebDatabaseUrl
          : localWorkerDatabaseUrl,
    application_name: "provena_e2e_linkedin_sender_tasks",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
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

export type LinkedInSenderTaskFixture = Readonly<{
  companyId: string;
  companyName: string;
  companySlug: string;
  roleId: string;
  roleTitle: string;
  senderAccountId: string;
  senderName: string;
  workspaceId: string;
  profileUrl: string;
}>;

export async function createLinkedInSenderTaskFixture(
  memberId: string,
): Promise<LinkedInSenderTaskFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const roleId = randomUUID();
  const providerId = randomUUID();
  const physicalSenderId = randomUUID();
  const senderAccountId = randomUUID();
  const workspaceId = `${String(randomInt(1, 10))}${String(randomInt(0, 1e9)).padStart(9, "0")}${String(randomInt(0, 1e8)).padStart(8, "0")}`;
  const profileUrl = `https://www.linkedin.com/in/synthetic-${physicalSenderId}/`;
  const fixture: LinkedInSenderTaskFixture = {
    companyId,
    companyName: `Synthetic Sender Co ${suffix}`,
    companySlug: `synthetic-sender-co-${suffix}`,
    roleId,
    roleTitle: `Synthetic LinkedIn Engineer ${suffix}`,
    senderAccountId,
    senderName: `Synthetic Sender ${suffix}`,
    workspaceId,
    profileUrl,
  };
  const authUserId = await withClient("owner", async (owner) => {
    await owner.query("set constraints all deferred");
    await owner.query(
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,$2,$3::extensions.citext,'America/New_York',$4)`,
      [companyId, fixture.companyName, fixture.companySlug, memberId],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,assigned_member_id,created_by_member_id)
       values($1,$2,$3,'active','America/New_York',$4,$4)`,
      [roleId, companyId, fixture.roleTitle, memberId],
    );
    await owner.query(
      `insert into app.provider_connections
         (id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
       values($1,'heyreach','company',$2::uuid::text,$2,'Synthetic sender workspace','connected','{}','{}',now(),$3)`,
      [providerId, companyId, memberId],
    );
    await owner.query(
      "insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values($1,$2,$3,'ready')",
      [companyId, providerId, workspaceId],
    );
    await owner.query(
      "insert into app.linkedin_physical_senders(id,normalized_profile_url) values($1,$2)",
      [physicalSenderId, profileUrl],
    );
    await owner.query(
      `insert into app.linkedin_sender_accounts
         (id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
       values($1,$2,$3,$4,'501',$5,$6,now())`,
      [
        senderAccountId,
        companyId,
        providerId,
        physicalSenderId,
        fixture.senderName,
        memberId,
      ],
    );
    const actor = await owner.query<{ auth_user_id: string }>(
      "select auth_user_id from app.members where id=$1",
      [memberId],
    );
    return z.uuid().parse(actor.rows[0]?.auth_user_id);
  });
  await withClient("web", async (web) => {
    const result = await web.query<{ result: unknown }>(
      "select private.attach_client_linkedin_sender($1,$2,$3,$4,$5,'Engineering lead',0,$6,$7) as result",
      [
        memberId,
        authUserId,
        companyId,
        roleId,
        senderAccountId,
        randomUUID(),
        randomUUID(),
      ],
    );
    if (outcomeSchema.parse(result.rows[0]?.result).outcome !== "accepted")
      throw new Error("Synthetic LinkedIn sender attach refused.");
  });
  return fixture;
}

/**
 * One worker health observation through the real fenced claim and settle.
 * Only the due time is moved by the migrator: the 15-minute schedule has no
 * producer a test can wait on.
 */
export async function observeLinkedInSenderHealth(
  fixture: LinkedInSenderTaskFixture,
  status: "disconnected" | "connected",
): Promise<void> {
  await withClient("owner", (owner) =>
    owner.query(
      "update app.linkedin_sender_accounts set next_health_check_at=now()-interval '1 second' where id=$1",
      [fixture.senderAccountId],
    ),
  );
  await withClient("worker", async (worker) => {
    const claimed = await worker.query<{ result: unknown }>(
      "select private.claim_linkedin_account_health($1,10) as result",
      [fixture.workspaceId],
    );
    const claims = claimsSchema.parse(claimed.rows[0]?.result);
    const claim = claims[0];
    if (
      claims.length !== 1 ||
      claim === undefined ||
      claim.senderAccountId !== fixture.senderAccountId
    )
      throw new Error("Synthetic LinkedIn health claim missed the fixture.");
    const settled = await worker.query<{ result: string }>(
      "select private.settle_linkedin_account_health($1,$2,$3,$4,$5) as result",
      [
        claim.senderAccountId,
        claim.claimToken,
        claim.generation,
        status,
        status === "connected" ? fixture.profileUrl : null,
      ],
    );
    if (settled.rows[0]?.result !== "settled")
      throw new Error("Synthetic LinkedIn health settle refused.");
  });
}

const storedSchema = z.object({
  sender_status: z.string(),
  role_sender_count: z.number().int(),
  incidents: z.array(
    z.object({
      episode: z.number().int(),
      resolved: z.boolean(),
      owner_is_member: z.boolean(),
      task_status: z.string().nullable(),
    }),
  ),
});

/** The stored incident footprint the screen must agree with. */
export async function readLinkedInSenderTaskFixture(
  fixture: LinkedInSenderTaskFixture,
  memberId: string,
) {
  return withClient("owner", async (owner) => {
    const result = await owner.query<{ result: unknown }>(
      `select pg_catalog.jsonb_build_object(
         'sender_status',(select status from app.linkedin_sender_accounts where id=$1),
         'role_sender_count',(select pg_catalog.count(*)::integer from app.linkedin_role_senders where sender_account_id=$1),
         'incidents',coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
             'episode',incident.episode,'resolved',incident.resolved_at is not null,
             'owner_is_member',incident.owner_member_id=$2,'task_status',task.status)
             order by incident.episode)
           from app.linkedin_sender_incidents incident
           left join app.operator_tasks task on task.linkedin_sender_incident_id=incident.id
           where incident.sender_account_id=$1),'[]'::jsonb)) as result`,
      [fixture.senderAccountId, memberId],
    );
    return storedSchema.parse(result.rows[0]?.result);
  });
}
