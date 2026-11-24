import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { z } from "zod";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import { createMembersFixture } from "./outreach-members-fixture";

const outcomeSchema = z.object({ outcome: z.string() });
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
    application_name: "provena_e2e_linkedin_members",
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
async function expectOutcome(
  client: Client,
  sql: string,
  values: readonly unknown[],
  expected: string,
) {
  const result = await client.query<{ result: unknown }>(sql, [...values]);
  const parsed = outcomeSchema.parse(result.rows[0]?.result);
  if (parsed.outcome !== expected)
    throw new Error("Synthetic LinkedIn Members producer refused");
  return result.rows[0]?.result;
}
const stateSchema = z.object({
  outcome: z.literal("loaded"),
  snapshot: z.object({
    lockVersion: z.string().regex(/^[0-9]+$/),
    currentVersion: z.object({ id: z.uuid() }),
    sender: z.object({ id: z.uuid() }),
  }),
});

export async function createLinkedInMembersFixture(
  memberId: string,
  options: Readonly<{ activate: boolean }> = { activate: true },
) {
  const names = [
    "Synthetic queued candidate",
    "Synthetic acceptance candidate",
    "Synthetic pending stop candidate",
    "Synthetic stopped candidate",
  ] as const;
  const fixture = await createMembersFixture(
    memberId,
    names.map((name) => ({ name, status: "linkedin_only" as const })),
  );
  const providerId = randomUUID();
  const physicalSenderId = randomUUID();
  const senderAccountId = randomUUID();
  const authUserId = await withClient("owner", async (owner) => {
    // Provider verification has no offline runtime producer. Synthetic identity
    // facts match supabase/tests/319_linkedin_members_facts.test.sql.
    await owner.query(
      `insert into app.provider_connections
         (id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
       values($1,'heyreach','company',$2::uuid::text,$2,'Synthetic Members workspace','connected','{}','{}',now(),$3)`,
      [providerId, fixture.companyId, memberId],
    );
    await owner.query(
      "insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values($1,$2,'123','ready')",
      [fixture.companyId, providerId],
    );
    await owner.query(
      "insert into app.linkedin_physical_senders(id,normalized_profile_url) values($1,$2)",
      [
        physicalSenderId,
        `https://www.linkedin.com/in/synthetic-${physicalSenderId}/`,
      ],
    );
    await owner.query(
      `insert into app.linkedin_sender_accounts
         (id,company_id,provider_connection_id,physical_sender_id,provider_account_id,full_name,owner_member_id,verified_at)
       values($1,$2,$3,$4,'501','Taylor Example',$5,now())`,
      [
        senderAccountId,
        fixture.companyId,
        providerId,
        physicalSenderId,
        memberId,
      ],
    );
    await owner.query(
      `insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
       select person_id,'linkedin_url','https://www.linkedin.com/in/synthetic-'||person_id::text||'/',
         'linkedin.com/in/synthetic-'||person_id::text,true,now(),now()
       from app.campaign_memberships where id=any($1::uuid[])`,
      [fixture.membershipIds],
    );
    await owner.query(
      "update app.campaign_memberships set enrichment_completed_at=now() where id=any($1::uuid[])",
      [fixture.membershipIds],
    );
    const actor = await owner.query<{ auth_user_id: string }>(
      "select auth_user_id from app.members where id=$1",
      [memberId],
    );
    return z.uuid().parse(actor.rows[0]?.auth_user_id);
  });
  await withClient("web", async (web) => {
    await expectOutcome(
      web,
      "select private.attach_client_linkedin_sender($1,$2,$3,$4,$5,'Engineering lead',0,$6,$7) as result",
      [
        memberId,
        authUserId,
        fixture.companyId,
        fixture.roleId,
        senderAccountId,
        randomUUID(),
        randomUUID(),
      ],
      "accepted",
    );
    await expectOutcome(
      web,
      "select private.save_linkedin_sequence($1,$2,$3,1,null,'Hello {first_name}','About {role_title}',null,$4,$5) as result",
      [memberId, authUserId, fixture.roleId, randomUUID(), randomUUID()],
      "saved",
    );
    const read = async () => {
      const result = await web.query<{ result: unknown }>(
        "select private.load_linkedin_sequence($1,$2,$3) as result",
        [memberId, authUserId, fixture.roleId],
      );
      return stateSchema.parse(result.rows[0]?.result).snapshot;
    };
    const draft = await read();
    await expectOutcome(
      web,
      "select private.review_linkedin_sequence($1,$2,$3,$4,$5,$6) as result",
      [
        memberId,
        authUserId,
        fixture.roleId,
        draft.currentVersion.id,
        draft.lockVersion,
        draft.sender.id,
      ],
      "reviewed",
    );
    if (!options.activate) return;
    const reviewed = await read();
    await expectOutcome(
      web,
      "select private.activate_linkedin_role($1,$2,$3,$4,$5,$6,$7,$8) as result",
      [
        memberId,
        authUserId,
        fixture.roleId,
        reviewed.currentVersion.id,
        reviewed.sender.id,
        reviewed.lockVersion,
        randomUUID(),
        randomUUID(),
      ],
      "activated",
    );
  });
  if (!options.activate) return { ...fixture, names };
  await withClient("worker", async (worker) => {
    for (const membershipId of fixture.membershipIds)
      await expectOutcome(
        worker,
        "select private.admit_linkedin_candidate($1,$2) as result",
        [membershipId, randomUUID()],
        "admitted",
      );
  });
  await withClient("owner", async (owner) => {
    // Until PRO-616/617 observation producers exist, these are synthetic
    // confirmed facts, as in the 319 pgTAP fixture; no provider is contacted.
    await owner.query(
      `update app.linkedin_enrollment_actions action
          set state='confirmed',provider_attempted_at=now(),actual_sent_at=now()
         from app.sequence_enrollments enrollment
        where action.sequence_enrollment_id=enrollment.id and action.kind='request'
          and enrollment.campaign_membership_id=any($1::uuid[])`,
      [fixture.membershipIds.slice(1)],
    );
    for (const [index, status] of [
      [2, "stopping"],
      [3, "stopped"],
    ] as const)
      await owner.query(
        `update app.sequence_enrollments set status=$2::app.sequence_status,
           completed_at=case when $2='stopped' then now() else null end
         where campaign_membership_id=$1 and channel='linkedin'`,
        [fixture.membershipIds[index], status],
      );
    await owner.query(
      "update app.linkedin_sender_accounts set full_name='Replacement Display Name' where id=$1",
      [senderAccountId],
    );
  });
  return { ...fixture, names };
}

export async function readLinkedInMembersFixture(roleId: string) {
  return withClient("owner", async (owner) => {
    const result = await owner.query<{
      membership_id: string;
      enrollment_status: string;
      request_state: string;
      actual_sent_at: Date | null;
    }>(
      `select enrollment.campaign_membership_id as membership_id,enrollment.status::text as enrollment_status,
         action.state as request_state,action.actual_sent_at
       from app.sequence_enrollments enrollment
       join app.linkedin_enrollment_actions action on action.sequence_enrollment_id=enrollment.id and action.kind='request'
       join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
       join app.campaigns campaign on campaign.id=membership.campaign_id
       where campaign.role_id=$1 and enrollment.channel='linkedin'
       order by enrollment.campaign_membership_id`,
      [roleId],
    );
    return result.rows;
  });
}
