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
 * What this file does restore is shared state: the second Member is removed.
 * The `reply_classification` prompt has been active since migration
 * 20260917060000, so Classify again needs no fixture of its own.
 *
 * Nothing contacts a provider. The suite's server has no `OPENAI_API_KEY` and
 * no worker runs, so a Classify again request stays queued.
 */

export type TriageFixtureThread = Readonly<{
  candidateName: string;
  conversationId: string;
  messageId: string;
  personId: string;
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
  companySlug: string;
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

/**
 * Each matched thread's Sending scope, kept for the worker process's later
 * writes to the same thread: a follow-up reply needs the enrollment it came in
 * on. Playwright runs a spec file's tests in one worker process.
 */
const threadScopes = new Map<string, ThreadScope>();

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

  const { companyName, companySlug, roleTitle, scopes } = await withMigrator(
    async (owner) => {
      await owner.query(
        "update app.roles set assigned_member_id = $2::uuid where id = $1::uuid",
        [fixture.roleId, memberId],
      );
      const role = only(
        (
          await owner.query<{
            company_name: string;
            company_slug: string;
            role_title: string;
          }>(
            `select company.name as company_name, company.slug as company_slug,
                    role.title as role_title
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
        companySlug: role.company_slug,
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

  for (const key of matchedKeys) {
    threadScopes.set(conversationIds[key], scopeFor(key));
  }
  const thread = (key: MatchedKey): TriageFixtureThread =>
    Object.freeze({
      candidateName: candidates[key].join(" "),
      conversationId: conversationIds[key],
      messageId: messageIds[key],
      personId: scopeFor(key).person_id,
    });

  return Object.freeze({
    badgeCount: 4,
    companyId: fixture.companyId,
    companyName,
    companySlug,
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
 * A second, still-live enrollment for one Person at the fixture's Company, on
 * a Role of its own, seeded as suite 140 seeds its slot 3.
 *
 * TS27 needs it. `record_reply` leaves the enrollment a reply arrived on at
 * `replied`, and `cascade_company_suppression` stops only enrollments that are
 * still `pending`, `active`, `stopping` or `paused`. A Person whose one
 * enrollment replied therefore takes no `suppression` hold when Not interested
 * suppresses them, and `load_triage_thread` derives `providerStopPending` from
 * exactly that hold: the pending stop is found through the hold that names it,
 * never by the stop's cause. A thread reads a pending provider stop only while
 * the Person still has live work to stop at the Company, which is what this
 * publishes them into, after they replied.
 *
 * The Role is assigned to nobody, so My roles, the badge and the list are
 * unchanged. Nothing contacts a provider: the provider campaign is a stored
 * mapping, as every other Sending row in this suite is.
 */
export async function seedSiblingRoleEnrollment(
  companyId: string,
  personId: string,
  memberId: string,
): Promise<void> {
  const suffix = randomUUID().slice(0, 8);
  const roleId = randomUUID();
  const campaignId = randomUUID();
  const versionId = randomUUID();
  const batchId = randomUUID();
  const membershipId = randomUUID();
  const domainId = randomUUID();
  const inboxId = randomUUID();
  const mappingId = randomUUID();
  const providerCampaignId = randomUUID();
  const enrollmentId = randomUUID();
  const domainName = `triage-sibling-${suffix}.example.test`;
  const localPart = `sibling${suffix}`;
  await withMigrator(async (owner) => {
    const source = only(
      (
        await owner.query<{
          contact_method_id: string;
          normalized_value: string;
          provider_connection_id: string;
        }>(
          `select enrollment.contact_method_id, contact.normalized_value,
                  enrollment.provider_connection_id
             from app.sequence_enrollments as enrollment
             join app.contact_methods as contact
               on contact.id = enrollment.contact_method_id
            where enrollment.person_id = $1::uuid
            order by enrollment.enrolled_at desc, enrollment.id
            limit 1`,
          [personId],
        )
      ).rows,
      "sibling enrollment source",
    );
    await owner.query(
      `insert into app.roles(
         id, company_id, title, status, time_zone, created_by_member_id)
       values ($1::uuid, $2::uuid, $3::text, 'active', 'UTC', $4::uuid)`,
      [roleId, companyId, `Sibling Role ${suffix}`, memberId],
    );
    await owner.query(
      `insert into app.campaigns(id, company_id, role_id, created_by_member_id)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
      [campaignId, companyId, roleId, memberId],
    );
    await owner.query(
      `insert into app.campaign_versions(
         id, campaign_id, company_id, version_number, schema_version,
         created_by_member_id, origin, content_hash)
       values ($1::uuid, $2::uuid, $3::uuid, 1, 1, $4::uuid, 'cpl_edited',
         repeat('c', 64))`,
      [versionId, campaignId, companyId, memberId],
    );
    await owner.query(
      `insert into app.campaign_steps(
         campaign_version_id, position, day_offset, subject_template,
         body_template, template_variables_json)
       values ($1::uuid, 1, 0, 'Synthetic subject', '<p>Synthetic body.</p>', '[]'),
              ($1::uuid, 2, 3, null, '<p>Synthetic follow-up.</p>', '[]')`,
      [versionId],
    );
    await owner.query(
      "update app.campaigns set current_version_id = $2::uuid where id = $1::uuid",
      [campaignId, versionId],
    );
    const candidacyId = only(
      (
        await owner.query<{ candidacy_id: string }>(
          `select candidacy_id from private.open_candidacy(
             $1::uuid, $2::uuid, 'system', null, null, null, null,
             'triage_sibling_fixture', null, now(), null, null)`,
          [roleId, personId],
        )
      ).rows,
      "sibling candidacy",
    ).candidacy_id;
    await owner.query(
      `select private.transition_candidate(
         $1::uuid, 'cpl_approved', 'member', $2::uuid, null, null, null,
         'review_action', null, null, null, now(), null, null, null)`,
      [candidacyId, memberId],
    );
    await owner.query(
      `insert into app.campaign_publication_batches(
         id, campaign_id, campaign_version_id, published_by_member_id,
         idempotency_key, confirmed_at, request_hash)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text,
         now() - interval '2 hours',
         private.campaign_publication_request_hash($6::uuid[]))`,
      [
        batchId,
        campaignId,
        versionId,
        memberId,
        `triage-sibling-${suffix}`,
        [candidacyId],
      ],
    );
    await owner.query(
      `insert into app.campaign_memberships(
         id, campaign_id, campaign_version_id, publication_batch_id,
         candidacy_id, role_id, person_id, status, published_at,
         selected_contact_method_id)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
         $7::uuid, 'email_eligible', now() - interval '2 hours', $8::uuid)`,
      [
        membershipId,
        campaignId,
        versionId,
        batchId,
        candidacyId,
        roleId,
        personId,
        source.contact_method_id,
      ],
    );
    await owner.query(
      `select private.transition_candidate(
         $1::uuid, 'published', 'member', $2::uuid, null, null, null,
         'campaign_membership', $3::uuid, null, null, now(), null, null, null)`,
      [candidacyId, memberId, membershipId],
    );
    await owner.query(
      `insert into app.sending_domains(
         id, company_id, role_id, domain_name, created_by_member_id,
         provider_connection_id)
       values ($1::uuid, $2::uuid, $3::uuid, $4::text, $5::uuid, $6::uuid)`,
      [
        domainId,
        companyId,
        roleId,
        domainName,
        memberId,
        source.provider_connection_id,
      ],
    );
    await owner.query(
      `insert into app.sending_inboxes(
         id, sending_domain_id, company_id, local_part, email, first_name,
         last_name, title, provider_connection_id)
       values ($1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, 'Sender',
         'Synthetic', 'Head of Talent', $6::uuid)`,
      [
        inboxId,
        domainId,
        companyId,
        localPart,
        `${localPart}@${domainName}`,
        source.provider_connection_id,
      ],
    );
    await owner.query(
      `insert into app.provider_object_mappings(
         id, provider_connection_id, object_type, internal_type, internal_id,
         external_id, metadata_json, first_seen_at)
       values ($1::uuid, $2::uuid, 'campaign', 'provider_campaign', $3::uuid,
         $4::text, '{}', now())`,
      [
        mappingId,
        source.provider_connection_id,
        providerCampaignId,
        `triage-sibling-campaign-${suffix}`,
      ],
    );
    await owner.query(
      `insert into app.provider_campaigns(
         id, campaign_id, role_id, company_id, sending_inbox_id,
         provider_connection_id, provider_mapping_id)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
         $7::uuid)`,
      [
        providerCampaignId,
        campaignId,
        roleId,
        companyId,
        inboxId,
        source.provider_connection_id,
        mappingId,
      ],
    );
    await owner.query(
      `insert into app.sequence_enrollments(
         id, campaign_membership_id, campaign_version_id, candidacy_id,
         person_id, channel, contact_method_id, status, provider_connection_id,
         company_id, sending_inbox_id, enrolled_at, idempotency_key)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'email',
         $6::uuid, 'active', $7::uuid, $8::uuid, $9::uuid,
         now() - interval '90 minutes', $10::text)`,
      [
        enrollmentId,
        membershipId,
        versionId,
        candidacyId,
        personId,
        source.contact_method_id,
        source.provider_connection_id,
        companyId,
        inboxId,
        `triage-sibling-enrollment-${suffix}`,
      ],
    );
    await owner.query(
      `insert into app.sending_address_ownership(
         sending_inbox_id, company_id, normalized_email, person_id,
         provider_campaign_id, sequence_enrollment_id, claimed_at)
       values ($1::uuid, $2::uuid, $3::text, $4::uuid, $5::uuid, $6::uuid,
         now() - interval '90 minutes')`,
      [
        inboxId,
        companyId,
        source.normalized_value,
        personId,
        providerCampaignId,
        enrollmentId,
      ],
    );
  });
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
 * The candidate writes again on a thread the fixture made, through Sending's
 * real producer; the reply trigger reopens a handled thread (TS24, TS25).
 */
export async function recordFollowUpReply(
  conversationId: string,
  body: string,
): Promise<string> {
  const scope = threadScopes.get(conversationId);
  if (scope === undefined) {
    throw new Error("Follow-up replies need a thread this worker created");
  }
  return recordMatchedReply(scope, {
    body,
    contentUnavailable: false,
    occurredAt: new Date(),
    subject: "Re: quick one",
  });
}

export type TriageAntiPattern = Readonly<{ itemId: string; text: string }>;

/**
 * Adds anti-patterns to the Role's current approved Brain version, as the
 * Decline dialog's From the Role Brain group reads them. Written as the
 * migrator because only the generation worker produces Brain items, and an
 * edit through `edit_role_brain` would append an unapproved version that
 * locks the Role's tabs, which is not the state this suite draws.
 */
export async function seedApprovedRoleBrainAntiPatterns(
  roleId: string,
  texts: readonly string[],
): Promise<readonly TriageAntiPattern[]> {
  return withMigrator(async (owner) => {
    const versionId = only(
      (
        await owner.query<{ version_id: string }>(
          `select brain.current_version_id as version_id
             from app.role_brains as brain
            where brain.role_id = $1::uuid
              and brain.current_version_id is not null
              and brain.current_version_id = brain.latest_approved_version_id`,
          [roleId],
        )
      ).rows,
      "approved Role Brain",
    ).version_id;
    const seeded: TriageAntiPattern[] = [];
    for (const [index, text] of texts.entries()) {
      const itemId = randomUUID();
      await owner.query(
        `insert into app.role_brain_items (
           id, role_brain_version_id, stable_key, section, display_text,
           ordinal, origin_kind)
         values ($1::uuid, $2::uuid, $3::text, 'anti_pattern', $4::text,
           $5::integer, 'ai_extracted')`,
        [itemId, versionId, `e2e-anti-pattern-${itemId}`, text, 100 + index],
      );
      seeded.push(Object.freeze({ itemId, text }));
    }
    return Object.freeze(seeded);
  });
}

/**
 * A stored profile for the Submit note to ground in. Written as the migrator:
 * nothing in V1 produces a snapshot outside Sourcing.
 */
export async function seedProfileSnapshot(
  personId: string,
  fullName: string,
  headline: string,
): Promise<string> {
  const snapshotId = randomUUID();
  await withMigrator(async (owner) => {
    const profile = JSON.stringify({ headline: { value: headline } });
    await owner.query(
      `insert into app.person_profile_snapshots (
         id, person_id, profile_schema_version, full_name, current_headline,
         profile_json, content_checksum, observed_at)
       values ($1::uuid, $2::uuid, 1, $3::text, $4::text, $5::jsonb, $6::text,
         now())`,
      [snapshotId, personId, fullName, headline, profile, sha256(profile)],
    );
  });
  return snapshotId;
}

type DraftClaim = Readonly<{
  ai_run_id: string;
  claim_token: string;
  outcome: string;
}>;

async function claimMessageDraft(
  worker: Client,
  jobId: string,
): Promise<DraftClaim> {
  const claim = only(
    (
      await worker.query<DraftClaim>(
        "select outcome, ai_run_id, claim_token from private.claim_message_draft($1::uuid)",
        [jobId],
      )
    ).rows,
    "draft claim",
  );
  if (claim.outcome !== "claimed") {
    throw new Error(`Synthetic draft was not claimed: ${claim.outcome}`);
  }
  return claim;
}

/** No worker runs in the browser suite: the draft is finished as one would. */
export async function completeMessageDraftAsWorker(
  jobId: string,
  text: string,
): Promise<string> {
  return withWorker(async (worker) => {
    const claim = await claimMessageDraft(worker, jobId);
    const completed = only(
      (
        await worker.query<{ draft_id: string | null; outcome: string }>(
          `select outcome, draft_id from private.complete_message_draft(
             $1::uuid, $2::uuid, $3::uuid, $4::text, '[]'::jsonb, 1, 1, 0)`,
          [jobId, claim.ai_run_id, claim.claim_token, text],
        )
      ).rows,
      "draft completion",
    );
    if (completed.outcome !== "completed" || completed.draft_id === null) {
      throw new Error(
        `Synthetic draft was not completed: ${completed.outcome}`,
      );
    }
    return completed.draft_id;
  });
}

export async function failMessageDraftAsWorker(
  jobId: string,
  errorCode: string,
): Promise<void> {
  await withWorker(async (worker) => {
    const claim = await claimMessageDraft(worker, jobId);
    const failed = only(
      (
        await worker.query<{ outcome: string }>(
          `select outcome from private.fail_message_draft(
             $1::uuid, $2::uuid, $3::uuid, $4::text, false)`,
          [jobId, claim.ai_run_id, claim.claim_token, errorCode],
        )
      ).rows,
      "draft failure",
    );
    if (failed.outcome !== "failed") {
      throw new Error(`Synthetic draft was not failed: ${failed.outcome}`);
    }
  });
}

/** The provider stops a Not interested close queued, found by their holds. */
const suppressionStopsSql = `
  select distinct transition.id
    from app.conversations as conversation
    join app.candidacies as candidacy on candidacy.id = conversation.candidacy_id
    join app.enrollment_control_transitions as transition
      on transition.person_id = candidacy.person_id
     and transition.company_id = conversation.company_id
     and transition.kind = 'stop'
    join app.enrollment_holds as hold
      on hold.sequence_enrollment_id = transition.sequence_enrollment_id
     and hold.source_transition_id = transition.id
     and hold.cause = 'suppression'
   where conversation.id = $1::uuid`;

/**
 * Sending's read-back confirms every stop the suppression holds (flow N5).
 * No reconcile worker runs here, so the settled state is written directly,
 * with the evidence the table requires of a confirmed stop. Replica mode
 * passes the transitions' immutability trigger, which only Sending's claim,
 * dispatch and read-back functions satisfy, and driving those needs a
 * provider effect lease this suite has no provider for.
 */
export async function settleSuppressionStops(
  conversationId: string,
): Promise<number> {
  return withClient(
    resolveLocalDatabaseConnectionUrl(),
    "provena_e2e_triage_stop_settle",
    [
      "set local session_replication_role = replica",
      "set local role provena_migrator",
    ],
    async (owner) => {
      const settled = await owner.query(
        `update app.enrollment_control_transitions
            set state = 'done', resolution = 'confirmed',
                readback_at = clock_timestamp(), observed_scope = 'lead',
                settled_at = clock_timestamp(), claimed_by = null,
                claim_token = null, lease_expires_at = null
          where id in (${suppressionStopsSql})
            and state not in ('done', 'failed', 'superseded')`,
        [conversationId],
      );
      return settled.rowCount ?? 0;
    },
  );
}

/**
 * Two inconclusive read-backs raise Sending's operator task (flow N6, TS28).
 * The task row is written as Sending's `raise_operator_task` writes it, for
 * the same reason the settle above is: no read-back can run without a provider.
 */
export async function openStopUnconfirmedTasks(
  conversationId: string,
): Promise<number> {
  return withMigrator(async (owner) => {
    const opened = await owner.query(
      `insert into app.operator_tasks (type, status, dedupe_key)
       select 'sending_attention', 'open',
              'enrollment_stop_unconfirmed:' || stop.id::text
         from (${suppressionStopsSql}) as stop
       on conflict do nothing`,
      [conversationId],
    );
    return opened.rowCount ?? 0;
  });
}

export type TriageClosingFeedback = Readonly<{
  actorKind: string;
  actorMemberId: string | null;
  actorPersonId: string | null;
  chips: readonly string[];
  kind: string;
  reasonText: string | null;
}>;

/** The feedback events a Decline or Not interested wrote on the thread. */
export async function readClosingFeedback(
  conversationId: string,
): Promise<readonly TriageClosingFeedback[]> {
  return withMigrator(async (owner) => {
    const result = await owner.query<{
      actor_kind: string;
      actor_member_id: string | null;
      actor_person_id: string | null;
      chips: string[] | null;
      kind: string;
      reason_text: string | null;
    }>(
      `select feedback.kind::text, feedback.actor_kind::text,
              feedback.actor_member_id, feedback.actor_person_id,
              feedback.reason_text,
              array(select jsonb_array_elements_text(
                coalesce(feedback.structured_feedback_json -> 'chips', '[]'::jsonb)))
                as chips
         from app.feedback_events as feedback
         join app.messages as message on message.id = feedback.source_id
        where feedback.source_type = 'reply'
          and message.conversation_id = $1::uuid
          and feedback.kind in ('triage_decline', 'candidate_not_interested')
        order by feedback.recorded_at, feedback.id`,
      [conversationId],
    );
    return Object.freeze(
      result.rows.map((row) =>
        Object.freeze({
          actorKind: row.actor_kind,
          actorMemberId: row.actor_member_id,
          actorPersonId: row.actor_person_id,
          chips: Object.freeze(row.chips ?? []),
          kind: row.kind,
          reasonText: row.reason_text,
        }),
      ),
    );
  });
}

/** Active suppressions of one Person at one Company, by reason and source. */
export async function readActiveSuppressions(
  companyId: string,
  personId: string,
): Promise<readonly Readonly<{ reason: string; sourceType: string }>[]> {
  return withMigrator(async (owner) => {
    const result = await owner.query<{ reason: string; sourceType: string }>(
      `select suppression.reason, suppression.source_type as "sourceType"
         from app.company_suppressions as suppression
        where suppression.company_id = $1::uuid
          and suppression.person_id = $2::uuid
          and suppression.is_active`,
      [companyId, personId],
    );
    return Object.freeze(result.rows.map((row) => Object.freeze(row)));
  });
}
