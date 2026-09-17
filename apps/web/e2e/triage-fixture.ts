import { createHash, randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import {
  createMembersFixture,
  seedMemberSendingEnrollments,
  seedMemberSendingObservationEvidence,
} from "./outreach-members-fixture";

/**
 * Synthetic Triage threads for the browser suite, written through the real
 * producers: Sending's `record_sending_observation`, `record_reply` and
 * `record_unattributed_inbound` as the worker login, then Triage's own
 * `accept_reply_handoff`, so the reply trigger sets each thread's state rather
 * than the fixture. Two facts have no producer in phase 1 and are written as
 * the migrator, the way `supabase/tests/136_triage_reads.test.sql` writes them:
 * an assistant label (the classifier worker needs an activated prompt and a
 * model) and a thread's handled closing facts (migration 2's decisions).
 *
 * Every fixture uses a fresh Company and Role assigned to the signed-in Member,
 * so My roles lists exactly these threads and the badge counts exactly them.
 * Like `outreach-fixture.ts` there is no teardown of product history: replies,
 * label events and audit rows are append-only, and CI rebuilds the database.
 * What this file does restore is shared state: the `reply_classification`
 * prompt is activated only inside `withReplyClassificationPromptActive` and put
 * back afterwards, and the second Member is removed.
 *
 * Nothing contacts a provider. The suite's server has no `OPENAI_API_KEY` and
 * no worker runs, so a Classify again request stays queued.
 */

const replyClassificationPromptId = "b7000000-0000-4000-8000-000000000001";

export type TriageFixtureThread = Readonly<{
  candidateName: string;
  conversationId: string;
  messageId: string;
}>;

export type TriageFixtureUnmatched = Readonly<{
  conversationId: string;
  mailboxAddress: string;
  messageId: string;
  senderAddress: string;
}>;

export type TriageFixture = Readonly<{
  companyId: string;
  companyName: string;
  roleId: string;
  roleTitle: string;
  /** Unread, open threads plus the unmatched one: what the badge counts. */
  badgeCount: number;
  threads: Readonly<{
    /** Labelled Interested by the assistant, with a rationale. TS12, TS19. */
    interested: TriageFixtureThread;
    /** Accepted with the classifier gate off: Other, Needs a label. L6, TS23. */
    needsLabel: TriageFixtureThread;
    /** Content not yet delivered: Other. TS7, TS14, TS17, TS21. */
    awaitingContent: TriageFixtureThread;
    /** Handled as Declined: listed only with Show closed. C6, TS10, TS35. */
    closed: TriageFixtureThread;
    /** Replied to the Role's mailbox from an address nobody wrote to. TS9, TS59. */
    unmatched: TriageFixtureUnmatched;
  }>;
}>;

export type TriageFixtureMember = Readonly<{
  authUserId: string;
  displayName: string;
  memberId: string;
}>;

type ThreadScope = Readonly<{
  campaign_external_id: string;
  enrollment_id: string;
  lead_email: string;
  mailbox_address: string;
  person_id: string;
  provider_campaign_id: string;
  provider_connection_id: string;
}>;

async function withClient<T>(
  connectionString: string,
  applicationName: string,
  prepare: readonly string[],
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    await client.query("begin");
    for (const statement of prepare) await client.query(statement);
    const result = await operation(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw new Error(
      `Synthetic Triage fixture failed (${applicationName})${
        error instanceof Error ? `: ${error.message}` : ""
      }`,
      { cause: error },
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}

function withMigrator<T>(operation: (client: Client) => Promise<T>) {
  return withClient(
    resolveLocalDatabaseConnectionUrl(),
    "provena_e2e_triage_fixture",
    ["set local role provena_migrator", "set constraints all deferred"],
    operation,
  );
}

/** The fixture owner may not assume runtime roles; use their real logins. */
function withWorker<T>(operation: (client: Client) => Promise<T>) {
  return withClient(
    localWorkerDatabaseUrl,
    "provena_e2e_triage_worker",
    [],
    operation,
  );
}

function withWeb<T>(operation: (client: Client) => Promise<T>) {
  return withClient(
    localWebDatabaseUrl,
    "provena_e2e_triage_web",
    [],
    operation,
  );
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function minutesAgo(minutes: number): Date {
  return new Date(Date.now() - minutes * 60_000);
}

function only<Row>(rows: readonly Row[], what: string): Row {
  const [row] = rows;
  if (row === undefined || rows.length !== 1) {
    throw new Error(`Expected exactly one ${what}`);
  }
  return row;
}

async function recordMatchedReply(
  scope: ThreadScope,
  reply: Readonly<{
    body: string;
    contentUnavailable: boolean;
    occurredAt: Date;
    subject: string;
  }>,
): Promise<string> {
  const externalId = `triage-e2e-${randomUUID()}`;
  const correlationId = randomUUID();
  return withWorker(async (worker) => {
    const observed = await worker.query<{ observation_id: string }>(
      `select observation_id from private.record_sending_observation(
         $1::uuid, 'reply', 'reconcile', null, 'email', $2::text,
         $3::timestamptz, null, $4::text, $5::uuid, null, $6::uuid, null,
         $7::text, $8::text, $9::text, null, $2::text, null, $10::text,
         $11::boolean, $12::text, $9::text, false)`,
      [
        scope.provider_connection_id,
        externalId,
        reply.occurredAt,
        sha256(externalId),
        scope.enrollment_id,
        correlationId,
        scope.campaign_external_id,
        scope.mailbox_address,
        scope.lead_email,
        reply.body,
        reply.contentUnavailable,
        reply.subject,
      ],
    );
    const observationId = only(observed.rows, "observation").observation_id;
    const recorded = await worker.query<{
      message_id: string;
      outcome: string;
    }>(
      `select outcome, message_id from private.record_reply(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::text, null,
         $7::text, null, $8::text, $9::boolean, $10::text, $11::timestamptz,
         false, null, $12::uuid, $5::text)`,
      [
        scope.enrollment_id,
        observationId,
        scope.provider_connection_id,
        scope.provider_campaign_id,
        scope.lead_email,
        scope.mailbox_address,
        externalId,
        reply.body,
        reply.contentUnavailable,
        reply.subject,
        reply.occurredAt,
        correlationId,
      ],
    );
    const row = only(recorded.rows, "recorded reply");
    if (row.outcome !== "recorded") {
      throw new Error(`Synthetic reply was not recorded: ${row.outcome}`);
    }
    return row.message_id;
  });
}

async function recordUnmatchedReply(
  scope: ThreadScope,
  senderAddress: string,
  occurredAt: Date,
): Promise<string> {
  const externalId = `triage-e2e-unmatched-${randomUUID()}`;
  const threadId = `triage-e2e-thread-${randomUUID()}`;
  const correlationId = randomUUID();
  const body = "Who is this? I do not remember applying.";
  const subject = "Who is this?";
  return withWorker(async (worker) => {
    const observed = await worker.query<{ observation_id: string }>(
      `select observation_id from private.record_sending_observation(
         $1::uuid, 'unattributed_inbound', 'reconcile', null, 'email', $2::text,
         $3::timestamptz, null, $4::text, null, null, $5::uuid, null, null,
         $6::text, null, null, $2::text, $7::text, $8::text, false, $9::text,
         $10::text, false)`,
      [
        scope.provider_connection_id,
        externalId,
        occurredAt,
        sha256(externalId),
        correlationId,
        scope.mailbox_address,
        threadId,
        body,
        subject,
        senderAddress,
      ],
    );
    const observationId = only(observed.rows, "observation").observation_id;
    const recorded = await worker.query<{
      message_id: string;
      outcome: string;
    }>(
      `select outcome, message_id from private.record_unattributed_inbound(
         $1::uuid, $2::text, $3::text, $4::text, false, $5::text, $6::text,
         $7::text, $8::timestamptz, $9::uuid)`,
      [
        observationId,
        externalId,
        threadId,
        body,
        subject,
        senderAddress,
        scope.mailbox_address,
        occurredAt,
        correlationId,
      ],
    );
    const row = only(recorded.rows, "unmatched reply");
    if (row.outcome !== "recorded") {
      throw new Error(
        `Synthetic unmatched reply was not recorded: ${row.outcome}`,
      );
    }
    return row.message_id;
  });
}

/** Triage's intake, with the classifier gate off as the suite's worker would. */
async function acceptReplies(messageIds: readonly string[]): Promise<void> {
  const generations = await withMigrator(async (owner) => {
    const result = await owner.query<{
      dispatch_generation: number;
      message_id: string;
    }>(
      `select message_id, dispatch_generation
         from app.reply_classification_handoffs
        where message_id = any($1::uuid[])`,
      [messageIds],
    );
    if (result.rows.length !== messageIds.length) {
      throw new Error("Synthetic reply handoffs missing");
    }
    return result.rows;
  });
  await withWorker(async (worker) => {
    for (const handoff of generations) {
      const accepted = await worker.query<{ outcome: string }>(
        `select outcome from private.accept_reply_handoff(
           $1::uuid, $2::integer, false, now(), $3::uuid)`,
        [handoff.message_id, handoff.dispatch_generation, randomUUID()],
      );
      if (only(accepted.rows, "acceptance").outcome !== "accepted") {
        throw new Error("Synthetic reply was not accepted by Triage");
      }
    }
  });
}

const candidates = Object.freeze({
  awaitingContent: ["Morgan", "Awaitwell"],
  closed: ["Riley", "Closewood"],
  interested: ["Jordan", "Interesta"],
  needsLabel: ["Casey", "Labelless"],
} as const);

type MatchedKey = keyof typeof candidates;

const matchedKeys: readonly MatchedKey[] = Object.freeze([
  "interested",
  "needsLabel",
  "awaitingContent",
  "closed",
]);

/**
 * One Company and Role assigned to `memberId`, with four matched threads and
 * one unmatched thread. Reply times are spaced so the list order is fixed.
 */
export async function createTriageFixture(
  memberId: string,
): Promise<TriageFixture> {
  const fixture = await createMembersFixture(
    memberId,
    matchedKeys.map((key) => ({
      name: candidates[key].join(" "),
      status: "enrolled" as const,
    })),
    { launched: true },
  );
  await seedMemberSendingEnrollments(
    fixture.roleId,
    fixture.membershipIds.map((membershipId) => ({
      membershipId,
      state: "active" as const,
    })),
  );
  await seedMemberSendingObservationEvidence(fixture.roleId);

  const { companyName, roleTitle, scopes } = await withMigrator(
    async (owner) => {
      await owner.query(
        "update app.roles set assigned_member_id = $2::uuid where id = $1::uuid",
        [fixture.roleId, memberId],
      );
      const role = only(
        (
          await owner.query<{ company_name: string; role_title: string }>(
            `select company.name as company_name, role.title as role_title
               from app.roles as role
               join app.companies as company on company.id = role.company_id
              where role.id = $1::uuid`,
            [fixture.roleId],
          )
        ).rows,
        "Role",
      );
      const scoped: ThreadScope[] = [];
      for (const [index, key] of matchedKeys.entries()) {
        const membershipId = fixture.membershipIds[index];
        const scope = only(
          (
            await owner.query<ThreadScope>(
              `select enrollment.id as enrollment_id,
                      enrollment.person_id,
                      enrollment.provider_connection_id,
                      provider.id as provider_campaign_id,
                      mapping.external_id as campaign_external_id,
                      contact.normalized_value as lead_email,
                      inbox.email::text as mailbox_address
                 from app.sequence_enrollments as enrollment
                 join app.campaign_memberships as membership
                   on membership.id = enrollment.campaign_membership_id
                 join app.contact_methods as contact
                   on contact.id = enrollment.contact_method_id
                 join app.sending_inboxes as inbox
                   on inbox.id = enrollment.sending_inbox_id
                 join app.provider_campaigns as provider
                   on provider.campaign_id = membership.campaign_id
                  and provider.sending_inbox_id = inbox.id
                  and provider.retired_at is null
                 join app.provider_object_mappings as mapping
                   on mapping.id = provider.provider_mapping_id
                where membership.role_id = $1::uuid
                  and membership.id = $2::uuid`,
              [fixture.roleId, membershipId],
            )
          ).rows,
          "enrollment scope",
        );
        const [firstName, lastName] = candidates[key];
        await owner.query(
          `update app.people
              set first_name = $2::text, last_name = $3::text, full_name = $4::text
            where id = $1::uuid`,
          [scope.person_id, firstName, lastName, `${firstName} ${lastName}`],
        );
        scoped.push(scope);
      }
      return {
        companyName: role.company_name,
        roleTitle: role.role_title,
        scopes: scoped,
      };
    },
  );

  const scopeFor = (key: MatchedKey): ThreadScope => {
    const scope = scopes[matchedKeys.indexOf(key)];
    if (scope === undefined) throw new Error("Synthetic scope missing");
    return scope;
  };
  const subject = "Re: quick one";
  const messageIds = {
    interested: await recordMatchedReply(scopeFor("interested"), {
      body: "Happy to talk. Could you send a few times next week?",
      contentUnavailable: false,
      occurredAt: minutesAgo(5),
      subject,
    }),
    needsLabel: await recordMatchedReply(scopeFor("needsLabel"), {
      body: "Maybe. What does the team look like?",
      contentUnavailable: false,
      occurredAt: minutesAgo(15),
      subject,
    }),
    awaitingContent: await recordMatchedReply(scopeFor("awaitingContent"), {
      body: "",
      contentUnavailable: true,
      occurredAt: minutesAgo(25),
      subject,
    }),
    closed: await recordMatchedReply(scopeFor("closed"), {
      body: "Thanks, but I have just accepted another offer.",
      contentUnavailable: false,
      occurredAt: minutesAgo(35),
      subject,
    }),
  };
  await acceptReplies(Object.values(messageIds));

  const senderAddress = `stranger-${randomUUID().slice(0, 8)}@example.test`;
  const unmatchedMessageId = await recordUnmatchedReply(
    scopeFor("interested"),
    senderAddress,
    minutesAgo(10),
  );

  const conversationIds = await withMigrator(async (owner) => {
    // No producer yet: the classifier worker's completed label, and migration
    // 2's closing decision. Both mirror 136_triage_reads.test.sql.
    await owner.query(
      `update app.replies
          set predicted_label = 'interested',
              classification_rationale = 'The candidate asks for times to talk.',
              classification_state = 'labelled',
              current_label = 'interested',
              current_label_source = 'ai'
        where message_id = $1::uuid`,
      [messageIds.interested],
    );
    const result = await owner.query<{ id: string; message_id: string }>(
      `select message.id as message_id, message.conversation_id as id
         from app.messages as message
        where message.id = any($1::uuid[])`,
      [[...Object.values(messageIds), unmatchedMessageId]],
    );
    const byMessage = new Map(
      result.rows.map((row) => [row.message_id, row.id]),
    );
    const conversation = (messageId: string): string => {
      const id = byMessage.get(messageId);
      if (id === undefined) throw new Error("Synthetic conversation missing");
      return id;
    };
    await owner.query(
      "update app.conversations set current_label = 'interested' where id = $1::uuid",
      [conversation(messageIds.interested)],
    );
    await owner.query(
      `update app.conversations
          set triage_state = 'handled', handled_at = now() - interval '5 minutes',
              handled_by_member_id = $2::uuid, close_outcome = 'declined'
        where id = $1::uuid`,
      [conversation(messageIds.closed), memberId],
    );
    return {
      awaitingContent: conversation(messageIds.awaitingContent),
      closed: conversation(messageIds.closed),
      interested: conversation(messageIds.interested),
      needsLabel: conversation(messageIds.needsLabel),
      unmatched: conversation(unmatchedMessageId),
    };
  });

  const thread = (key: MatchedKey): TriageFixtureThread =>
    Object.freeze({
      candidateName: candidates[key].join(" "),
      conversationId: conversationIds[key],
      messageId: messageIds[key],
    });

  return Object.freeze({
    badgeCount: 4,
    companyId: fixture.companyId,
    companyName,
    roleId: fixture.roleId,
    roleTitle,
    threads: Object.freeze({
      awaitingContent: thread("awaitingContent"),
      closed: thread("closed"),
      interested: thread("interested"),
      needsLabel: thread("needsLabel"),
      unmatched: Object.freeze({
        conversationId: conversationIds.unmatched,
        mailboxAddress: scopeFor("interested").mailbox_address,
        messageId: unmatchedMessageId,
        senderAddress,
      }),
    }),
  });
}

export type TriageThreadRecord = Readonly<{
  classificationState: string;
  currentLabel: string | null;
  currentLabelSource: string | null;
  edgeTag: string | null;
  lastActorMemberId: string | null;
  liveClassificationJobs: number;
  noteCount: number;
  triageLockVersion: number;
  triageState: string | null;
}>;

/** What the commands wrote, read back for the assertions. */
export async function readTriageThread(
  conversationId: string,
): Promise<TriageThreadRecord> {
  return withMigrator(async (owner) => {
    const result = await owner.query<{
      classification_state: string;
      current_label: string | null;
      current_label_source: string | null;
      edge_tag: string | null;
      last_actor_member_id: string | null;
      live_jobs: string;
      note_count: string;
      triage_lock_version: string;
      triage_state: string | null;
    }>(
      `select conversation.triage_state,
              conversation.triage_lock_version::text,
              conversation.triage_last_actor_member_id as last_actor_member_id,
              reply.current_label::text,
              reply.current_label_source,
              reply.classification_state,
              (select edge.type from app.triage_edge_cases as edge
                 where edge.reply_message_id = reply.message_id
                 order by edge.created_at desc, edge.id desc limit 1) as edge_tag,
              (select count(*)::text from app.reply_classification_jobs as job
                 where job.active_message_id = reply.message_id) as live_jobs,
              (select count(*)::text from app.reply_label_event_notes as note
                 join app.reply_label_events as event
                   on event.id = note.reply_label_event_id
                 where event.reply_message_id = reply.message_id) as note_count
         from app.conversations as conversation
         join lateral (
           select latest.*
             from app.replies as latest
             join app.messages as message on message.id = latest.message_id
            where message.conversation_id = conversation.id
            order by latest.received_at desc, latest.message_id desc
            limit 1
         ) as reply on true
        where conversation.id = $1::uuid`,
      [conversationId],
    );
    const row = only(result.rows, "thread");
    return Object.freeze({
      classificationState: row.classification_state,
      currentLabel: row.current_label,
      currentLabelSource: row.current_label_source,
      edgeTag: row.edge_tag,
      lastActorMemberId: row.last_actor_member_id,
      liveClassificationJobs: Number(row.live_jobs),
      noteCount: Number(row.note_count),
      triageLockVersion: Number(row.triage_lock_version),
      triageState: row.triage_state,
    });
  });
}

/**
 * A second active Member, so a conflict can name someone other than the
 * signed-in one. The auth row is the bare row the pgTAP suites insert: this
 * Member never signs in.
 */
export async function createOtherTriageMember(
  displayName: string,
): Promise<TriageFixtureMember> {
  const authUserId = randomUUID();
  const memberId = randomUUID();
  await withClient(
    resolveLocalDatabaseConnectionUrl(),
    "provena_e2e_triage_member",
    [],
    async (owner) => {
      await owner.query("insert into auth.users (id) values ($1::uuid)", [
        authUserId,
      ]);
      await owner.query("set local role provena_migrator");
      await owner.query(
        `insert into app.members (id, auth_user_id, email, display_name)
         values ($1::uuid, $2::uuid, $3::extensions.citext, $4::text)`,
        [
          memberId,
          authUserId,
          `e2e-triage-${memberId}@example.invalid`,
          displayName,
        ],
      );
    },
  );
  return Object.freeze({ authUserId, displayName, memberId });
}

/**
 * Removes the second Member. Its name stays on the rows it wrote, which are
 * product history; replica mode lets the delete leave them in place, as the
 * signed-in Member's own teardown in `authenticated-test.ts` does.
 */
export async function removeOtherTriageMember(
  member: TriageFixtureMember,
): Promise<void> {
  await withClient(
    resolveLocalDatabaseConnectionUrl(),
    "provena_e2e_triage_member_cleanup",
    ["set local session_replication_role = replica"],
    async (owner) => {
      await owner.query("set local role provena_migrator");
      await owner.query(
        "delete from app.members where id = $1::uuid and auth_user_id = $2::uuid",
        [member.memberId, member.authUserId],
      );
      await owner.query("reset role");
      await owner.query("delete from auth.users where id = $1::uuid", [
        member.authUserId,
      ]);
    },
  );
}

/**
 * The other Member tags the thread through the real web command, which moves
 * its version and records them as the last actor: a page loaded before this
 * now holds a stale version.
 */
export async function tagThreadAsOtherMember(
  member: TriageFixtureMember,
  conversationId: string,
): Promise<void> {
  const { triageLockVersion } = await readTriageThread(conversationId);
  await withWeb(async (web) => {
    const result = await web.query<{ outcome: string }>(
      `select outcome from private.tag_triage_thread(
         $1::uuid, $2::uuid, $3::uuid, $4::bigint, $5::uuid, $6::uuid,
         'referral', null, null)`,
      [
        member.memberId,
        member.authUserId,
        conversationId,
        triageLockVersion,
        randomUUID(),
        randomUUID(),
      ],
    );
    if (only(result.rows, "tag").outcome !== "tagged") {
      throw new Error("Synthetic concurrent tag was not written");
    }
  });
}

/**
 * Classify again needs the seeded `reply_classification` prompt active. It is
 * activated for `operation` alone and put back exactly as it was, even when
 * the operation throws, so no other suite sees it active.
 */
export async function withReplyClassificationPromptActive<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const previous = await withMigrator(async (owner) => {
    const lifecycle = only(
      (
        await owner.query<{
          activated_at: Date | null;
          retired_at: Date | null;
        }>(
          "select activated_at, retired_at from app.ai_prompt_versions where id = $1::uuid",
          [replyClassificationPromptId],
        )
      ).rows,
      "reply classification prompt",
    );
    if (lifecycle.retired_at !== null) {
      throw new Error("The reply classification prompt is retired");
    }
    await owner.query(
      `update app.ai_prompt_versions
          set activated_at = coalesce(activated_at, clock_timestamp())
        where id = $1::uuid`,
      [replyClassificationPromptId],
    );
    return lifecycle;
  });
  try {
    return await operation();
  } finally {
    await withClient(
      resolveLocalDatabaseConnectionUrl(),
      "provena_e2e_triage_prompt_restore",
      [
        "set local session_replication_role = replica",
        "set local role provena_migrator",
      ],
      async (owner) => {
        await owner.query(
          `update app.ai_prompt_versions
              set activated_at = $2::timestamptz, retired_at = $3::timestamptz
            where id = $1::uuid`,
          [
            replyClassificationPromptId,
            previous.activated_at,
            previous.retired_at,
          ],
        );
      },
    );
  }
}
