import { randomInt, randomUUID } from "node:crypto";

import { Client } from "pg";
import { z } from "zod";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import { createMembersFixture } from "./outreach-members-fixture";
import { acceptReplies } from "./triage-fixture";

/**
 * One LinkedIn message held for review in Triage's Unmatched tab, written
 * through the real producers in the order
 * `supabase/tests/325_linkedin_reply_capture.test.sql` uses: the web doors
 * attach the sender and activate the Role, the worker admits the candidate,
 * claims and settles the inbox reads and runs the reducer. The candidate's
 * message carries an unproven sender marker (not `CORRESPONDENT`), so it is
 * quarantined (`direction_unproven`): outreach is held and stopped, and no
 * Triage thread exists until a Member links it.
 *
 * Three facts have no offline producer and are written as the migrator, as
 * in `linkedin-members-fixture.ts`: the provider connection and verified
 * sender, the person's LinkedIn identifier, and the confirmed invite that
 * opens the inbox boundary. The workspace id is unique to this fixture, so
 * the poll claim can only ever pick this fixture's conversation. Nothing
 * contacts a provider.
 */

type Login = "owner" | "web" | "worker";

async function withClient<T>(
  login: Login,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString:
      login === "owner"
        ? resolveLocalDatabaseConnectionUrl()
        : login === "web"
          ? localWebDatabaseUrl
          : localWorkerDatabaseUrl,
    application_name: "provena_e2e_triage_linkedin_review",
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    await client.query("begin");
    if (login === "owner")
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

async function call(
  client: Client,
  sql: string,
  values: readonly unknown[],
): Promise<Readonly<Record<string, unknown>>> {
  const result = await client.query<{ result: unknown }>(sql, [...values]);
  return z.record(z.string(), z.unknown()).parse(result.rows[0]?.result);
}

async function expectOutcome(
  client: Client,
  sql: string,
  values: readonly unknown[],
  expected: string,
) {
  const result = await call(client, sql, values);
  if (result.outcome !== expected) {
    throw new Error(
      `Synthetic LinkedIn review producer refused: ${String(result.outcome)}`,
    );
  }
  return result;
}

const sequenceSchema = z.object({
  outcome: z.literal("loaded"),
  snapshot: z.object({
    lockVersion: z.string().regex(/^[0-9]+$/u),
    currentVersion: z.object({ id: z.uuid() }),
    sender: z.object({ id: z.uuid() }),
  }),
});

const claimSchema = z.object({
  outcome: z.literal("claimed"),
  pollId: z.uuid(),
  claimToken: z.uuid(),
  generation: z.number().int(),
  mode: z.string(),
  profileUrl: z.string(),
});

export type TriageLinkedInReviewFixture = Readonly<{
  candidateName: string;
  companyId: string;
  companyName: string;
  enrollmentId: string;
  messageBody: string;
  observationId: string;
  roleId: string;
  roleTitle: string;
}>;

export async function createTriageLinkedInReviewFixture(
  memberId: string,
): Promise<TriageLinkedInReviewFixture> {
  const candidateName = "Synthetic LinkedIn Reviewer";
  const fixture = await createMembersFixture(memberId, [
    { name: candidateName, status: "linkedin_only" },
  ]);
  const membershipId = z.uuid().parse(fixture.membershipIds[0]);
  const workspaceId = String(randomInt(100_000_000, 999_999_999));
  const providerAccountId = String(randomInt(100_000_000, 999_999_999));
  const providerId = randomUUID();
  const physicalSenderId = randomUUID();
  const senderAccountId = randomUUID();
  const messageBody = `Thanks, happy to talk next week ${randomUUID().slice(0, 8)}`;

  const authUserId = await withClient("owner", async (owner) => {
    await owner.query(
      `insert into app.provider_connections
         (id,provider,scope_type,scope_key,company_id,display_name,status,config_json,capabilities_json,connected_at,created_by_member_id)
       values($1,'heyreach','company',$2::uuid::text,$2,'Synthetic review workspace','connected','{}','{}',now(),$3)`,
      [providerId, fixture.companyId, memberId],
    );
    await owner.query(
      "insert into app.linkedin_company_workspaces(company_id,provider_connection_id,provider_workspace_id,status) values($1,$2,$3,'ready')",
      [fixture.companyId, providerId, workspaceId],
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
       values($1,$2,$3,$4,$5,'Taylor Example',$6,now())`,
      [
        senderAccountId,
        fixture.companyId,
        providerId,
        physicalSenderId,
        providerAccountId,
        memberId,
      ],
    );
    await owner.query(
      `insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at)
       select person_id,'linkedin_url','https://www.linkedin.com/in/synthetic-'||person_id::text||'/',
         'linkedin.com/in/synthetic-'||person_id::text,true,now(),now()
       from app.campaign_memberships where id=$1`,
      [membershipId],
    );
    await owner.query(
      "update app.campaign_memberships set enrichment_completed_at=now() where id=$1",
      [membershipId],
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
    const read = async () =>
      sequenceSchema.parse(
        await call(
          web,
          "select private.load_linkedin_sequence($1,$2,$3) as result",
          [memberId, authUserId, fixture.roleId],
        ),
      ).snapshot;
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

  const enrollmentId = await withClient("worker", async (worker) => {
    const admitted = await expectOutcome(
      worker,
      "select private.admit_linkedin_candidate($1,$2) as result",
      [membershipId, randomUUID()],
      "admitted",
    );
    return z.uuid().parse(admitted.enrollmentId);
  });

  // The confirmed invite opens the inbox boundary ten minutes ago, by the
  // database clock, as the 325 fixture does.
  const times = await withClient("owner", async (owner) => {
    await owner.query(
      `update app.linkedin_enrollment_actions
          set state='confirmed',provider_attempted_at=now()-interval '10 minutes',actual_sent_at=now()-interval '10 minutes'
        where sequence_enrollment_id=$1 and kind='request'`,
      [enrollmentId],
    );
    const result = await owner.query<{ managed: Date; reply: Date }>(
      "select now()-interval '9 minutes' as managed, now()-interval '8 minutes' as reply",
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Synthetic clock unread");
    return row;
  });

  const pollId = await withClient("worker", async (worker) => {
    const claim = async () =>
      claimSchema.parse(
        await call(
          worker,
          "select private.claim_linkedin_inbox_poll($1) as result",
          [workspaceId],
        ),
      );
    const conversation = (profileUrl: string, total: number) => ({
      conversationId: `thread-${enrollmentId}`,
      lastMessageAt: null,
      profileUrl,
      reportedTotalMessages: total,
      senderAccountId: providerAccountId,
    });
    const discovery = await claim();
    await expectOutcome(
      worker,
      "select private.settle_linkedin_inbox_discovery($1,$2,$3,$4) as result",
      [
        discovery.pollId,
        discovery.claimToken,
        discovery.generation,
        JSON.stringify({
          absenceProof: false,
          conversations: [conversation(discovery.profileUrl, 1)],
          nextCursor: null,
          outcome: "observed",
          reportedTotalCount: 1,
          timeBounds: "advisory",
        }),
      ],
      "persisted",
    );
    const thread = await claim();
    if (thread.mode !== "thread") {
      throw new Error("Synthetic LinkedIn thread read was not claimed");
    }
    const message = (id: string, at: Date, marker: string, body: string) => ({
      body,
      direction: marker === "ME" ? "outbound" : "unknown",
      isInMail: false,
      kind: "text",
      messageId: id,
      occurredAt: at.toISOString(),
      postLink: null,
      providerType: null,
      senderMarker: marker,
      subject: null,
    });
    const messages = [
      message("managed-1", times.managed, "ME", "Hello from the role"),
      message("reply-1", times.reply, "CANDIDATE", messageBody),
    ];
    await expectOutcome(
      worker,
      "select private.settle_linkedin_inbox_thread($1,$2,$3,$4) as result",
      [
        thread.pollId,
        thread.claimToken,
        thread.generation,
        JSON.stringify({
          boundaryAmbiguousCount: 0,
          conversation: conversation(thread.profileUrl, messages.length),
          excludedBeforeBoundaryCount: 0,
          historyCoverage: "reported_count_matches",
          messages,
          sourceMessageCount: messages.length,
        }),
      ],
      "held",
    );
    return thread.pollId;
  });

  // The reducer is bounded per call; run it until this poll is settled.
  const reduced = await withClient("worker", async (worker) => {
    for (let pass = 0; pass < 25; pass += 1) {
      const result = await call(
        worker,
        "select private.reduce_linkedin_inbound_observation($1) as result",
        [randomUUID()],
      );
      if (result.outcome === "idle") return true;
    }
    return false;
  });
  if (!reduced) throw new Error("Synthetic LinkedIn observations unreduced");

  const quarantined = await withClient("owner", async (owner) => {
    const result = await owner.query<{
      observation_id: string;
      role_title: string;
    }>(
      `select disposition.observation_id,role.title as role_title
         from app.linkedin_inbound_dispositions disposition
         join app.linkedin_message_observations observation on observation.id=disposition.observation_id
         join app.roles role on role.id=disposition.role_id
        where observation.poll_id=$1 and observation.provider_message_id='reply-1'
          and disposition.disposition='quarantined'`,
      [pollId],
    );
    const row = result.rows[0];
    return {
      observationId: z.uuid().parse(row?.observation_id),
      roleTitle: z.string().parse(row?.role_title),
    };
  });

  return Object.freeze({
    candidateName,
    companyId: fixture.companyId,
    companyName: fixture.companyName,
    enrollmentId,
    messageBody,
    observationId: quarantined.observationId,
    roleId: fixture.roleId,
    roleTitle: quarantined.roleTitle,
  });
}

/** What the database holds after the review, read as the migrator. */
export async function readLinkedInReviewOutcome(observationId: string) {
  return withClient("owner", async (owner) => {
    const result = await owner.query<{
      conversation_id: string | null;
      decision: string | null;
      held: number;
      message_id: string | null;
      resumed: number;
    }>(
      `select resolution.decision,resolution.message_id,
         (select message.conversation_id from app.messages message where message.id=resolution.message_id) as conversation_id,
         (select count(*)::integer from app.linkedin_enrollment_actions action
            join app.linkedin_inbound_dispositions disposition on disposition.enrollment_id=action.sequence_enrollment_id
           where disposition.observation_id=$1 and action.kind in ('request','message') and action.state in ('waiting','ready')) as resumed,
         (select count(*)::integer from app.linkedin_control_intents intent
           where intent.source_key='quarantine:'||$1::text and intent.kind='stop') as held
       from (select 1) anchor
       left join app.linkedin_reply_quarantine_resolutions resolution on resolution.observation_id=$1`,
      [observationId],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("Synthetic review outcome unread");
    return row;
  });
}

/** A linked message's Triage intake, as the suite's worker would run it. */
export async function acceptLinkedInReply(messageId: string): Promise<void> {
  await acceptReplies([messageId]);
}

/**
 * PRO-619: how many LinkedIn replies were requested in the conversation a
 * linked message belongs to, read as the migrator. The browser proves the
 * composer refused; this proves nothing was queued behind it.
 */
export async function readLinkedInTriageReplyCount(
  messageId: string,
): Promise<number> {
  return withClient("owner", async (owner) => {
    const result = await owner.query<{ count: number }>(
      `select count(*)::integer as count
         from app.linkedin_triage_replies reply
         join app.messages message on message.conversation_id=reply.conversation_id
        where message.id=$1`,
      [messageId],
    );
    return z.number().int().parse(result.rows[0]?.count);
  });
}
