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
 * What this file does restore is shared state: the second Member is removed,
 * and `withSubmissionNotePromptActive` preserves the submission-note prompt's
 * activation state. The
 * `reply_classification` prompt has been active since migration
 * 20260917060000, so Classify again needs no fixture of its own.
 *
 * Nothing contacts a provider. The suite's server has no `OPENAI_API_KEY` and
 * no worker runs, so a Classify again request stays queued.
 */

/** The reviewed `triage_submission_note` v3 seed remains active. */
const submissionNotePromptId = "b7000000-0000-4000-8000-000000000005";
/** The reviewed reply prompt is activated by the checked migration chain. */
const replyDraftPromptId = "b7000000-0000-4000-8000-000000000003";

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
export async function acceptReplies(
  messageIds: readonly string[],
): Promise<void> {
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
 * Archives the Role through the Member's own archive command, which also
 * releases its mailboxes, as a Role archived before a late reply arrives is.
 */
export async function archiveTriageRole(
  member: Pick<TriageFixtureMember, "authUserId" | "memberId">,
  roleId: string,
): Promise<void> {
  await withWeb(async (web) => {
    const result = await web.query<{ outcome: string }>(
      `select outcome from private.archive_role(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
      [member.memberId, member.authUserId, roleId, randomUUID()],
    );
    if (only(result.rows, "archive").outcome !== "archived") {
      throw new Error("Synthetic Role was not archived");
    }
  });
}

/**
 * Activates a seeded prompt for `operation` alone and puts it back exactly as
 * it was, even when the operation throws, so no other suite sees it active.
 */
async function withPromptActive<T>(
  promptId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = await withMigrator(async (owner) => {
    // Preserve microseconds for seeds whose activation equals their creation.
    const lifecycle = only(
      (
        await owner.query<{
          activated_at: string | null;
          retired_at: string | null;
        }>(
          "select activated_at::text as activated_at, retired_at::text as retired_at from app.ai_prompt_versions where id = $1::uuid",
          [promptId],
        )
      ).rows,
      "prompt",
    );
    if (lifecycle.retired_at !== null) {
      throw new Error("The seeded prompt is retired");
    }
    await owner.query(
      `update app.ai_prompt_versions
          set activated_at = coalesce(activated_at, clock_timestamp())
        where id = $1::uuid`,
      [promptId],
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
          [promptId, previous.activated_at, previous.retired_at],
        );
      },
    );
  }
}

/** A Submit note draft needs the seeded `triage_submission_note` prompt. */
export function withSubmissionNotePromptActive<T>(
  operation: () => Promise<T>,
): Promise<T> {
  return withPromptActive(submissionNotePromptId, operation);
}

/** Check deployment readiness without repairing the prompt's lifecycle. */
export async function withReplyDraftPromptActive<T>(
  operation: () => Promise<T>,
): Promise<T> {
  await withMigrator(async (owner) => {
    const result = only(
      (
        await owner.query<{ active: boolean }>(
          `select activated_at is not null and retired_at is null as active
             from app.ai_prompt_versions where id = $1::uuid`,
          [replyDraftPromptId],
        )
      ).rows,
      "reply prompt",
    );
    if (!result.active)
      throw new Error("The migrated reply prompt is inactive");
  });
  return operation();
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

/** A sent callback whose full email content has not arrived from history yet. */
export async function recordTriageOutboundWithoutContent(
  conversationId: string,
): Promise<void> {
  const scope = threadScopes.get(conversationId);
  if (scope === undefined)
    throw new Error("Outbound history needs a fixture thread");
  const externalId = `triage-e2e-sent-${randomUUID()}`;
  const correlationId = randomUUID();
  const occurredAt = minutesAgo(1);
  await withWorker(async (worker) => {
    const observed = only(
      (
        await worker.query<{ observation_id: string }>(
          `select observation_id from private.record_sending_observation(
        $1::uuid, 'send', 'reconcile', null, 'email', $2::text,
        $3::timestamptz, $3::timestamptz, $4::text, $5::uuid, null, $6::uuid, null,
        $7::text, $8::text, $9::text, null)`,
          [
            scope.provider_connection_id,
            externalId,
            occurredAt,
            sha256(externalId),
            scope.enrollment_id,
            correlationId,
            scope.campaign_external_id,
            scope.mailbox_address,
            scope.lead_email,
          ],
        )
      ).rows,
      "outbound observation",
    );
    const result = only(
      (
        await worker.query<{ outcome: string }>(
          `select outcome from private.record_send_confirmed(
        $1::uuid,$2::uuid,null,null,null,$3::timestamptz,$3::timestamptz,$4::uuid)`,
          [
            scope.enrollment_id,
            observed.observation_id,
            occurredAt,
            correlationId,
          ],
        )
      ).rows,
      "outbound callback",
    );
    if (result.outcome !== "recorded")
      throw new Error("Synthetic outbound callback was not recorded");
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

export type TriageCardVisuals = Readonly<{
  employerLogoUrl: string;
  employerName: string;
  photoUrl: string;
  providerCompanyId: number;
}>;

/**
 * A saved profile with the visuals a Slack card shows: a photo, and a current
 * job whose provider company carries a stored logo. The company facts row is
 * keyed by a fresh synthetic provider id so no other fixture shares it.
 */
export async function seedProfileSnapshotWithVisuals(
  personId: string,
  fullName: string,
  headline: string,
  visuals: Omit<TriageCardVisuals, "providerCompanyId">,
): Promise<TriageCardVisuals> {
  const providerCompanyId =
    900_000_000 + Math.floor(Math.random() * 99_999_999);
  await withMigrator(async (owner) => {
    const profile = JSON.stringify({
      currentEmployment: [
        { companyId: providerCompanyId, employerName: visuals.employerName },
      ],
      headline: { value: headline },
    });
    await owner.query(
      `insert into app.company_facts (provider, provider_company_id, name, logo_url)
       values ('crust', $1::text, $2::text, $3::text)`,
      [
        String(providerCompanyId),
        visuals.employerName,
        visuals.employerLogoUrl,
      ],
    );
    const snapshotId = randomUUID();
    await owner.query(
      `insert into app.person_profile_snapshots (
         id, person_id, profile_schema_version, full_name, current_headline,
         current_company_name, profile_json, content_checksum, observed_at,
         photo_url)
       values ($1::uuid, $2::uuid, 1, $3::text, $4::text, $5::text, $6::jsonb,
         $7::text, now(), $8::text)`,
      [
        snapshotId,
        personId,
        fullName,
        headline,
        visuals.employerName,
        profile,
        sha256(profile),
        visuals.photoUrl,
      ],
    );
    await owner.query(
      `update app.people set current_profile_snapshot_id = $1::uuid
        where id = $2::uuid`,
      [snapshotId, personId],
    );
  });
  return Object.freeze({ ...visuals, providerCompanyId });
}

/**
 * An earlier outreach step as the sending provider records it: a whole HTML
 * document from the thread's own mailbox. No producer writes a historical
 * provider body, so the migrator inserts it, as prepareReplyableThread does.
 */
export async function seedOutboundEmail(
  conversationId: string,
  html: string,
  daysAgo: number,
): Promise<void> {
  const scope = threadScopes.get(conversationId);
  if (scope === undefined) {
    throw new Error("Outbound history needs a thread this worker created");
  }
  await withMigrator(async (owner) => {
    const inserted = await owner.query(
      `insert into app.messages (
         id, conversation_id, company_id, role_id, candidacy_id, person_id,
         channel, direction, sender_actor_kind, sender_sending_inbox_id,
         sender_provider_connection_id, subject, body_text, body_html,
         provider_connection_id, delivery_status, occurred_at)
       select $1::uuid, conversation.id, conversation.company_id,
         conversation.role_id, conversation.candidacy_id, $2::uuid, 'email',
         'outbound', 'provider', inbox.id, $3::uuid, 'quick one', $4::text,
         $4::text, $3::uuid, 'delivered',
         now() - make_interval(days => $5::integer)
         from app.conversations as conversation
         join app.sending_inboxes as inbox
           on inbox.email = $6::text
        where conversation.id = $7::uuid`,
      [
        randomUUID(),
        scope.person_id,
        scope.provider_connection_id,
        html,
        daysAgo,
        scope.mailbox_address,
        conversationId,
      ],
    );
    if (inserted.rowCount !== 1) {
      throw new Error("Synthetic outbound email was not recorded");
    }
  });
}

/** The stored logo and each submission's removal choice, oldest first. */
export async function readCardLogoState(
  conversationId: string,
  providerCompanyId: number,
): Promise<Readonly<{ logoUrl: string | null; removals: readonly boolean[] }>> {
  return withMigrator(async (owner) => {
    const facts = only(
      (
        await owner.query<{ logo_url: string | null }>(
          `select logo_url from app.company_facts
            where provider = 'crust' and provider_company_id = $1::text`,
          [String(providerCompanyId)],
        )
      ).rows,
      "company facts",
    );
    const removals = await owner.query<{ employer_logo_removed: boolean }>(
      `select submission.employer_logo_removed
         from app.submissions as submission
         join app.conversations as conversation
           on conversation.candidacy_id = submission.candidacy_id
        where conversation.id = $1::uuid
        order by submission.attempt_number`,
      [conversationId],
    );
    return Object.freeze({
      logoUrl: facts.logo_url,
      removals: Object.freeze(
        removals.rows.map((row) => row.employer_logo_removed),
      ),
    });
  });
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

export type TriageLinkableMembership = Readonly<{
  candidacyId: string;
  /** Null for an `email_eligible` membership, which has no enrollment yet. */
  enrollmentId: string | null;
  membershipId: string;
  name: string;
  personId: string;
}>;

/**
 * A published candidate on the Role that the unmatched reply could be linked
 * to, written the way `createMembersFixture` publishes one: a CPL-approved
 * candidacy, its email, a publication batch and the membership, then the
 * `published` transition. `enrolled` adds an active enrollment on the Role's
 * provider campaign, so the link moves the reply into that enrollment's thread
 * and Sending's stop cascade runs; `email_eligible` has none, so the link
 * converts the unmatched thread in place.
 */
export async function seedLinkableMembership(
  roleId: string,
  memberId: string,
  person: Readonly<{
    address: string;
    name: string;
    status: "email_eligible" | "enrolled";
  }>,
): Promise<TriageLinkableMembership> {
  const [firstName = person.name, ...rest] = person.name.split(" ");
  const lastName = rest.join(" ");
  const seeded = await withMigrator(async (owner) => {
    const campaign = only(
      (
        await owner.query<{ current_version_id: string; id: string }>(
          "select id, current_version_id from app.campaigns where role_id = $1::uuid",
          [roleId],
        )
      ).rows,
      "campaign",
    );
    const personId = randomUUID();
    await owner.query(
      `insert into app.people (id, first_name, last_name, full_name, current_title,
         current_company_name)
       values ($1::uuid, $2::text, $3::text, $4::text, 'Account Executive',
         'Synthetic Company')`,
      [personId, firstName, lastName, person.name],
    );
    const candidacyId = only(
      (
        await owner.query<{ candidacy_id: string }>(
          `select candidacy_id from private.open_candidacy($1::uuid, $2::uuid,
             'system', null, null, null, null, 'publication_fixture', null, now(),
             null, null)`,
          [roleId, personId],
        )
      ).rows,
      "candidacy",
    ).candidacy_id;
    await owner.query(
      `select private.transition_candidate($1::uuid, 'cpl_approved', 'member',
         $2::uuid, null, null, null, 'review_action', null, null, null, now(),
         null, null, null)`,
      [candidacyId, memberId],
    );
    const contactId = randomUUID();
    await owner.query(
      `insert into app.contact_methods (id, person_id, kind, classification, value,
         normalized_value, verification_status, verified_at, first_seen_at,
         last_seen_at)
       values ($1::uuid, $2::uuid, 'email', 'personal', $3::text, lower($3::text),
         'verified', now(), now(), now())`,
      [contactId, personId, person.address],
    );
    const batchId = randomUUID();
    await owner.query(
      `insert into app.campaign_publication_batches (id, campaign_id,
         campaign_version_id, published_by_member_id, idempotency_key,
         confirmed_at, request_hash, excluded_json)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, now(),
         private.campaign_publication_request_hash($6::uuid[]),
         '{"schemaVersion":1,"excluded":[]}'::jsonb)`,
      [
        batchId,
        campaign.id,
        campaign.current_version_id,
        memberId,
        randomUUID(),
        [candidacyId],
      ],
    );
    const membershipId = randomUUID();
    await owner.query(
      `insert into app.campaign_memberships (id, campaign_id, campaign_version_id,
         publication_batch_id, candidacy_id, role_id, person_id, status,
         selected_contact_method_id, published_at)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
         $7::uuid, $8::app.campaign_member_status, $9::uuid,
         now() - interval '6 minutes')`,
      [
        membershipId,
        campaign.id,
        campaign.current_version_id,
        batchId,
        candidacyId,
        roleId,
        personId,
        person.status,
        contactId,
      ],
    );
    await owner.query(
      `select private.transition_candidate($1::uuid, 'published', 'member',
         $2::uuid, null, null, null, 'campaign_membership', $3::uuid, null, null,
         now(), null, null, null)`,
      [candidacyId, memberId, membershipId],
    );
    return { candidacyId, membershipId, personId };
  });

  let enrollmentId: string | null = null;
  if (person.status === "enrolled") {
    await seedMemberSendingEnrollments(roleId, [
      { membershipId: seeded.membershipId, state: "active" },
    ]);
    enrollmentId = await withMigrator(async (owner) => {
      // The enrollment seed renames the Person; the search and dialog read
      // the name this story uses.
      await owner.query(
        `update app.people set first_name = $2::text, last_name = $3::text,
           full_name = $4::text
         where id = $1::uuid`,
        [seeded.personId, firstName, lastName, person.name],
      );
      return only(
        (
          await owner.query<{ id: string }>(
            `select id from app.sequence_enrollments
              where campaign_membership_id = $1::uuid`,
            [seeded.membershipId],
          )
        ).rows,
        "enrollment",
      ).id;
    });
  }
  return Object.freeze({ ...seeded, enrollmentId, name: person.name });
}

/**
 * The candidate stops being published between the search and the confirm: a
 * suppression blocks the membership, as Sending's cascade would.
 */
export async function blockLinkableMembership(
  membershipId: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `update app.campaign_memberships
          set status = 'blocked', blocked_reason = 'suppressed'
        where id = $1::uuid`,
      [membershipId],
    );
  });
}

export type TriageUnmatchedLinkRecord = Readonly<{
  candidacyState: string;
  /** The conversation the reply now belongs to. */
  conversationId: string;
  linkedFromAddress: string | null;
  matchStatus: string;
  membershipStatus: string;
  /** Sending's stop intents queued for the candidate's enrollments. */
  stopTransitions: number;
  /** Whether the unmatched conversation the reply started in still exists. */
  sourceConversationExists: boolean;
  unattributedTaskStatus: string | null;
}>;

/** What the link wrote, read back for the assertions. */
export async function readUnmatchedLink(
  messageId: string,
  membership: TriageLinkableMembership,
  sourceConversationId: string,
): Promise<TriageUnmatchedLinkRecord> {
  return withMigrator(async (owner) => {
    const row = only(
      (
        await owner.query<{
          candidacy_state: string;
          conversation_id: string;
          linked_from_address: string | null;
          match_status: string;
          membership_status: string;
          source_exists: boolean;
          stop_transitions: string;
          task_status: string | null;
        }>(
          `select message.conversation_id,
                  reply.match_status::text,
                  reply.linked_from_address,
                  candidacy.current_pipeline_state::text as candidacy_state,
                  membership.status::text as membership_status,
                  (select count(*)::text
                     from app.enrollment_control_transitions as transition
                     join app.sequence_enrollments as enrollment
                       on enrollment.id = transition.sequence_enrollment_id
                    where enrollment.candidacy_id = candidacy.id) as stop_transitions,
                  exists (select 1 from app.conversations as source
                           where source.id = $4::uuid) as source_exists,
                  (select task.status from app.operator_tasks as task
                    where task.dedupe_key = 'sending_unattributed_inbound:'
                      || reply.sending_observation_id::text) as task_status
             from app.messages as message
             join app.replies as reply on reply.message_id = message.id
             join app.candidacies as candidacy on candidacy.id = $2::uuid
             join app.campaign_memberships as membership
               on membership.id = $3::uuid
            where message.id = $1::uuid`,
          [
            messageId,
            membership.candidacyId,
            membership.membershipId,
            sourceConversationId,
          ],
        )
      ).rows,
      "linked reply",
    );
    return Object.freeze({
      candidacyState: row.candidacy_state,
      conversationId: row.conversation_id,
      linkedFromAddress: row.linked_from_address,
      matchStatus: row.match_status,
      membershipStatus: row.membership_status,
      sourceConversationExists: row.source_exists,
      stopTransitions: Number(row.stop_transitions),
      unattributedTaskStatus: row.task_status,
    });
  });
}

/**
 * The second Member calls `private.link_unmatched_reply` directly through the
 * web runtime login, as the Server Action would, bypassing the browser. The
 * caller passes the version it read before the first call: the command's
 * request hash includes it, so a replay must repeat it exactly, and reading the
 * version again after a link would send a new request under the same key.
 */
export async function linkUnmatchedReplyAsOtherMember(
  member: TriageFixtureMember,
  messageId: string,
  candidacyId: string,
  expectedLockVersion: number,
  idempotencyKey: string,
): Promise<Readonly<{ conversationId: string | null; outcome: string }>> {
  const lockVersion = expectedLockVersion;
  return withWeb(async (web) => {
    const result = await web.query<{
      conversation_id: string | null;
      outcome: string;
    }>(
      `select outcome, conversation_id from private.link_unmatched_reply(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::bigint, $6::uuid,
         $7::uuid, false)`,
      [
        member.memberId,
        member.authUserId,
        messageId,
        candidacyId,
        lockVersion,
        idempotencyKey,
        randomUUID(),
      ],
    );
    const row = only(result.rows, "link");
    return Object.freeze({
      conversationId: row.conversation_id,
      outcome: row.outcome,
    });
  });
}

export type TriageDismissalRecord = Readonly<{
  closeOutcome: string | null;
  note: string | null;
  triageState: string | null;
  unattributedTaskStatus: string | null;
}>;

/** What the dismissal wrote, read back for the assertions. */
export async function readUnmatchedDismissal(
  conversationId: string,
  messageId: string,
): Promise<TriageDismissalRecord> {
  return withMigrator(async (owner) => {
    const row = only(
      (
        await owner.query<{
          close_outcome: string | null;
          note: string | null;
          task_status: string | null;
          triage_state: string | null;
        }>(
          `select conversation.triage_state::text,
                  conversation.close_outcome::text,
                  (select edge.details_json ->> 'detail'
                     from app.triage_edge_cases as edge
                    where edge.reply_message_id = reply.message_id
                      and edge.type = 'not_a_candidate'
                    order by edge.created_at desc, edge.id desc
                    limit 1) as note,
                  (select task.status from app.operator_tasks as task
                    where task.dedupe_key = 'sending_unattributed_inbound:'
                      || reply.sending_observation_id::text) as task_status
             from app.conversations as conversation
             join app.replies as reply on reply.message_id = $2::uuid
            where conversation.id = $1::uuid`,
          [conversationId, messageId],
        )
      ).rows,
      "dismissed thread",
    );
    return Object.freeze({
      closeOutcome: row.close_outcome,
      note: row.note,
      triageState: row.triage_state,
      unattributedTaskStatus: row.task_status,
    });
  });
}

/**
 * A LinkedIn profile on the Person, as Sourcing would have stored it; Submit
 * keeps its normal form with the submission.
 */
export async function seedPersonLinkedIn(
  personId: string,
  handle: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `insert into app.person_identifiers (
         person_id, kind, raw_value, normalized_value, first_seen_at, last_seen_at)
       values ($1::uuid, 'linkedin_url', $2::text, $3::text, now(), now())`,
      [
        personId,
        `https://www.linkedin.com/in/${handle}`,
        `linkedin.com/in/${handle}`,
      ],
    );
  });
}

/** Client review is a Role setting nothing in Triage writes. */
export async function setRoleClientReview(
  roleId: string,
  enabled: boolean,
): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      "update app.roles set client_review_enabled = $2::boolean where id = $1::uuid",
      [roleId, enabled],
    );
  });
}

export type TriageNoteDraftJob = Readonly<{
  jobId: string;
  previousDraftId: string | null;
  producedDraftId: string | null;
  status: string;
  triggerKind: string;
}>;

/** The newest Submit note job for the thread's candidacy, if any. */
export function readLatestNoteDraftJob(
  conversationId: string,
): Promise<TriageNoteDraftJob | null> {
  return readLatestDraftJob(conversationId, "submission_note");
}

/** The newest Reply draft job for the thread's candidacy, if any. */
export function readLatestReplyDraftJob(
  conversationId: string,
): Promise<TriageNoteDraftJob | null> {
  return readLatestDraftJob(conversationId, "candidate_reply");
}

async function readLatestDraftJob(
  conversationId: string,
  kind: "candidate_reply" | "submission_note",
): Promise<TriageNoteDraftJob | null> {
  return withMigrator(async (owner) => {
    const result = await owner.query<TriageNoteDraftJob>(
      `select job.id as "jobId", job.status::text as status,
              job.trigger_kind as "triggerKind",
              job.previous_draft_id as "previousDraftId",
              job.produced_draft_id as "producedDraftId"
         from app.message_draft_jobs as job
         join app.conversations as conversation
           on conversation.candidacy_id = job.candidacy_id
        where conversation.id = $1::uuid
          and job.kind = $2::text
        order by job.created_at desc, job.id desc
        limit 1`,
      [conversationId, kind],
    );
    const [row] = result.rows;
    return row === undefined ? null : Object.freeze(row);
  });
}

export type TriageDraftRegenerateFeedback = Readonly<{
  actorMemberId: string | null;
  complaints: readonly string[];
  draftKind: string | null;
  reasonCode: string | null;
  reasonText: string | null;
  sourceDraftId: string;
  wantedInstead: string | null;
}>;

/** The `draft_regenerate` feedback events recorded on the thread's candidacy. */
export async function readDraftRegenerateFeedback(
  conversationId: string,
): Promise<readonly TriageDraftRegenerateFeedback[]> {
  return withMigrator(async (owner) => {
    const result = await owner.query<{
      actor_member_id: string | null;
      complaints: string[] | null;
      draft_kind: string | null;
      reason_code: string | null;
      reason_text: string | null;
      source_id: string;
      wanted_instead: string | null;
    }>(
      `select feedback.actor_member_id, feedback.reason_code,
              feedback.reason_text, feedback.source_id,
              feedback.structured_feedback_json ->> 'draftKind' as draft_kind,
              feedback.structured_feedback_json ->> 'wantedInstead' as wanted_instead,
              array(select jsonb_array_elements_text(coalesce(
                feedback.structured_feedback_json -> 'complaints', '[]'::jsonb)))
                as complaints
         from app.feedback_events as feedback
         join app.conversations as conversation
           on conversation.candidacy_id = feedback.candidacy_id
        where conversation.id = $1::uuid
          and feedback.kind = 'draft_regenerate'
          and feedback.source_type = 'message_draft'
        order by feedback.recorded_at, feedback.id`,
      [conversationId],
    );
    return Object.freeze(
      result.rows.map((row) =>
        Object.freeze({
          actorMemberId: row.actor_member_id,
          complaints: Object.freeze(row.complaints ?? []),
          draftKind: row.draft_kind,
          reasonCode: row.reason_code,
          reasonText: row.reason_text,
          sourceDraftId: row.source_id,
          wantedInstead: row.wanted_instead,
        }),
      ),
    );
  });
}

export type TriageSubmissionRecord = Readonly<{
  linkedinUrlSnapshot: string | null;
  noteText: string;
  reviewMode: string;
  sourceDraftId: string | null;
  status: string;
  submittedByMemberId: string;
  transcriptMessageCount: number;
}>;

/** Submissions of the thread's candidacy, with their frozen transcript size. */
export async function readTriageSubmissions(
  conversationId: string,
): Promise<readonly TriageSubmissionRecord[]> {
  return withMigrator(async (owner) => {
    const result = await owner.query<{
      linkedin_url_snapshot: string | null;
      note_text: string;
      review_mode: string;
      source_draft_id: string | null;
      status: string;
      submitted_by_member_id: string;
      transcript_count: string;
    }>(
      `select submission.status::text, submission.note_text,
              submission.source_draft_id, submission.review_mode,
              submission.linkedin_url_snapshot,
              submission.submitted_by_member_id,
              (select count(*)::text from app.submission_transcript_messages as line
                 where line.submission_id = submission.id) as transcript_count
         from app.submissions as submission
         join app.conversations as conversation
           on conversation.candidacy_id = submission.candidacy_id
        where conversation.id = $1::uuid
        order by submission.attempt_number`,
      [conversationId],
    );
    return Object.freeze(
      result.rows.map((row) =>
        Object.freeze({
          linkedinUrlSnapshot: row.linkedin_url_snapshot,
          noteText: row.note_text,
          reviewMode: row.review_mode,
          sourceDraftId: row.source_draft_id,
          status: row.status,
          submittedByMemberId: row.submitted_by_member_id,
          transcriptMessageCount: Number(row.transcript_count),
        }),
      ),
    );
  });
}

/**
 * The thread's candidacy pipeline state and the number of messages a
 * submission made now would freeze, as the Submit dialog counts them.
 */
export async function readSubmitFacts(
  conversationId: string,
): Promise<Readonly<{ pipelineState: string; threadMessageCount: number }>> {
  return withMigrator(async (owner) => {
    const row = only(
      (
        await owner.query<{ message_count: string; pipeline_state: string }>(
          `select candidacy.current_pipeline_state::text as pipeline_state,
                  (select count(*)::text from app.messages as message
                     where message.conversation_id = conversation.id
                       and message.direction in ('inbound', 'outbound'))
                    as message_count
             from app.conversations as conversation
             join app.candidacies as candidacy
               on candidacy.id = conversation.candidacy_id
            where conversation.id = $1::uuid`,
          [conversationId],
        )
      ).rows,
      "thread candidacy",
    );
    return Object.freeze({
      pipelineState: row.pipeline_state,
      threadMessageCount: Number(row.message_count),
    });
  });
}

export type TriageReplySender = Readonly<{
  firstName: string;
  lastName: string;
  mailboxAddress: string;
  title: string;
}>;

type ReplyThreadScope = Readonly<{
  candidacy_id: string;
  company_id: string;
  person_id: string;
  provider_connection_id: string;
  role_id: string;
  sending_inbox_id: string;
}>;

async function readReplyThreadScope(
  owner: Client,
  conversationId: string,
): Promise<ReplyThreadScope> {
  return only(
    (
      await owner.query<ReplyThreadScope>(
        `select conversation.company_id, conversation.role_id,
                conversation.candidacy_id, conversation.provider_connection_id,
                enrollment.person_id, enrollment.sending_inbox_id
           from app.conversations as conversation
           join app.sequence_enrollments as enrollment
             on enrollment.candidacy_id = conversation.candidacy_id
          where conversation.id = $1::uuid
          order by enrollment.enrolled_at desc, enrollment.id desc
          limit 1`,
        [conversationId],
      )
    ).rows,
    "reply thread scope",
  );
}

/**
 * Makes a fixture thread one a reply can be sent from, as a launched campaign
 * leaves it: the Instantly connection connected, the enrollment's mailbox
 * warmed and not halted, and the first step's outbound message on the thread
 * (Sending's send confirmation), from which the send command derives the
 * mailbox. Written as the migrator, the way
 * `supabase/tests/144_triage_reply_send.test.sql` sets the same state.
 */
export async function prepareReplyableThread(
  conversationId: string,
): Promise<TriageReplySender> {
  return withMigrator(async (owner) => {
    const scope = await readReplyThreadScope(owner, conversationId);
    await owner.query(
      `update app.provider_connections
          set status = 'connected',
              connected_at = coalesce(connected_at, now()),
              revoked_at = null
        where id = $1::uuid`,
      [scope.provider_connection_id],
    );
    await owner.query(
      `update app.sending_inboxes
          set warmup_status = 'ready', halted_at = null, halt_reason = null,
              halt_rate = null, halt_window_sent_count = null,
              halt_evidence_hash = null
        where id = $1::uuid`,
      [scope.sending_inbox_id],
    );
    const hasOutbound = await owner.query(
      `select 1
         from app.messages as message
        where message.conversation_id = $1::uuid
          and message.direction = 'outbound'
          and message.channel = 'email'
          and message.sender_sending_inbox_id is not null`,
      [conversationId],
    );
    if (hasOutbound.rows.length === 0) {
      await owner.query(
        `insert into app.messages (
           id, conversation_id, company_id, role_id, candidacy_id, person_id,
           channel, direction, sender_actor_kind, sender_sending_inbox_id,
           sender_provider_connection_id, subject, body_text,
           provider_connection_id, delivery_status, occurred_at
         ) values (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
           'email', 'outbound', 'provider', $7::uuid, $8::uuid, 'quick one',
           'Opening outreach from the synthetic fixture mailbox', $8::uuid,
           'delivered', now() - interval '2 days'
         )`,
        [
          randomUUID(),
          conversationId,
          scope.company_id,
          scope.role_id,
          scope.candidacy_id,
          scope.person_id,
          scope.sending_inbox_id,
          scope.provider_connection_id,
        ],
      );
    }
    const sender = only(
      (
        await owner.query<{
          email: string;
          first_name: string;
          last_name: string;
          title: string;
        }>(
          `select inbox.email::text as email, inbox.first_name,
                  inbox.last_name, inbox.title
             from app.sending_inboxes as inbox
            where inbox.id = $1::uuid`,
          [scope.sending_inbox_id],
        )
      ).rows,
      "reply mailbox",
    );
    return Object.freeze({
      firstName: sender.first_name,
      lastName: sender.last_name,
      mailboxAddress: sender.email,
      title: sender.title,
    });
  });
}

/** T24: a health halt does not stop a manual reply. */
export async function haltReplyMailbox(conversationId: string): Promise<void> {
  await withMigrator(async (owner) => {
    const scope = await readReplyThreadScope(owner, conversationId);
    await owner.query(
      `update app.sending_inboxes
          set halted_at = now(), halt_reason = 'bounce_rate', halt_rate = 0.1,
              halt_window_sent_count = 10, halt_evidence_hash = repeat('a', 64)
        where id = $1::uuid`,
      [scope.sending_inbox_id],
    );
  });
}

/** Retires the thread's mailbox, so the next claim refuses the send. */
export async function retireReplyMailbox(
  conversationId: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    const scope = await readReplyThreadScope(owner, conversationId);
    await owner.query(
      `update app.sending_inboxes
          set warmup_status = 'retired', retired_at = now()
        where id = $1::uuid`,
      [scope.sending_inbox_id],
    );
  });
}

export type TriageReplySendRecord = Readonly<{
  bodyText: string;
  draftId: string | null;
  errorCode: string | null;
  requestedByMemberId: string;
  sendId: string;
  status: string;
}>;

/** The newest reply send for the thread's candidacy, if any. */
export async function readLatestReplySend(
  conversationId: string,
): Promise<TriageReplySendRecord | null> {
  return withMigrator(async (owner) => {
    const result = await owner.query<TriageReplySendRecord>(
      `select send.id as "sendId", send.status, send.error_code as "errorCode",
              send.body_text as "bodyText", send.draft_id as "draftId",
              send.requested_by_member_id as "requestedByMemberId"
         from app.triage_reply_sends as send
         join app.conversations as conversation
           on conversation.candidacy_id = send.candidacy_id
        where conversation.id = $1::uuid
        order by send.created_at desc, send.id desc
        limit 1`,
      [conversationId],
    );
    const [row] = result.rows;
    return row === undefined ? null : Object.freeze(row);
  });
}

type ReplySendClaim = Readonly<{
  body_text: string | null;
  claim_token: string | null;
  company_name: string | null;
  is_intro: boolean;
  outcome: string;
  refusal_code: string | null;
  sender_first_name: string | null;
  sender_last_name: string | null;
  sender_title: string | null;
}>;

async function claimReplySend(
  worker: Client,
  sendId: string,
): Promise<ReplySendClaim> {
  return only(
    (
      await worker.query<ReplySendClaim>(
        `select outcome, claim_token, refusal_code, body_text, company_name,
                private.triage_reply_send_is_intro($1::uuid) as is_intro,
                sender_first_name, sender_last_name, sender_title
           from private.claim_triage_reply_send($1::uuid)`,
        [sendId],
      )
    ).rows,
    "reply send claim",
  );
}

/**
 * Direct fake settlement for ordinary-reply browser scenarios. The phase-3
 * intro scenario runs the registered worker with an injected fake instead.
 * This helper claims and settles through the worker login; no provider runs.
 */
export async function answerReplySendAsWorker(
  sendId: string,
  answer:
    | Readonly<{ kind: "accepted" }>
    | Readonly<{ code: string; kind: "ambiguous" | "failed" }>,
): Promise<void> {
  await withWorker(async (worker) => {
    const claim = await claimReplySend(worker, sendId);
    if (claim.outcome !== "claimed" || claim.claim_token === null) {
      throw new Error(`Synthetic reply send was not claimed: ${claim.outcome}`);
    }
    if (answer.kind === "accepted") {
      const delivered = claim.is_intro
        ? (claim.body_text ?? "")
        : `${claim.body_text ?? ""}\n\n${claim.sender_first_name ?? ""} ${
            claim.sender_last_name ?? ""
          }\n${claim.sender_title ?? ""} @ ${claim.company_name ?? ""}`;
      const recorded = only(
        (
          await worker.query<{ outcome: string }>(
            `select outcome from private.record_triage_reply_sent(
               $1::uuid, $2::uuid, $3::text, $4::text, $5::text, now())`,
            [
              sendId,
              claim.claim_token,
              delivered,
              `synthetic-email-${randomUUID()}`,
              `synthetic-thread-${randomUUID()}`,
            ],
          )
        ).rows,
        "reply send record",
      );
      if (recorded.outcome !== "recorded") {
        throw new Error(
          `Synthetic reply send was not recorded: ${recorded.outcome}`,
        );
      }
      return;
    }
    const settled = only(
      (
        await worker.query<{ outcome: string }>(
          `select outcome from private.settle_triage_reply_send(
             $1::uuid, $2::uuid, $3::text, $4::text)`,
          [sendId, claim.claim_token, answer.kind, answer.code],
        )
      ).rows,
      "reply send settlement",
    );
    if (settled.outcome !== "settled") {
      throw new Error(
        `Synthetic reply send was not settled: ${settled.outcome}`,
      );
    }
  });
}

/** The claim re-checks the mailbox and suppression; a refusal settles it. */
export async function claimReplySendAsWorker(
  sendId: string,
): Promise<Readonly<{ outcome: string; refusalCode: string | null }>> {
  return withWorker(async (worker) => {
    const claim = await claimReplySend(worker, sendId);
    return Object.freeze({
      outcome: claim.outcome,
      refusalCode: claim.refusal_code,
    });
  });
}
