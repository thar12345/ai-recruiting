import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import { InngestTestEngine } from "@inngest/test";
import type {
  ClaimTriageReplySendPortResult,
  SendingCampaignPort,
  SendingLeadSnapshot,
  SendingMemberEnrollment,
  SendingMemberFacetRow,
  SendingMemberFacets,
  TriageActor,
  TriageReplySendStorePort,
} from "@provena/application";
import { composeTriageReplyDeliveredText } from "@provena/application";
import {
  messageDraftGenerateRequestedEventName,
  sourcingProfileV3Schema,
  triageClassificationRunRequestedEventName,
  triageReplySendRequestedEventName,
} from "@provena/contracts";
import {
  createEnrollmentControlRepository,
  createProviderEffectRepository,
  createSendingMemberFacetsRepository,
  createTriageDecisionRepository,
  createTriageDraftRepository,
  createTriageReplySendRepository,
  createTriageUnmatchedRepository,
  providerIdempotencyFor,
} from "@provena/database";
import {
  FakeMessageDrafter,
  FakeReplyClassifier,
  FakeSendingReplyPort,
} from "@provena/testkit";

import { createGenerateMessageDraft } from "../src/inngest/generate-message-draft.js";
import { createSendTriageReply } from "../src/inngest/send-triage-reply.js";
import { createStopEnrollment } from "../src/inngest/stop-enrollment.js";
import {
  acceptDelivery,
  classifyDelivery,
  createStory,
  deliverWebhook,
  dispatch,
  executor,
  forMessage,
  inngest,
  messageFor,
  one,
  runTriageAcceptanceStories,
  webPorts,
  type Captured,
  type Harness,
  type Story,
} from "./verify-triage-phase1-acceptance.js";

/**
 * TRI-12: phase 2 of Triage, proven across Sending, Outreach and Triage.
 *
 * Replies enter through the authenticated Instantly webhook route or the
 * history poll's inbound reducer and are accepted by `accept-reply-v1`, as in
 * phase 1's lane, whose harness this reuses. Member decisions are the web's
 * decision, drafting and unmatched repositories. Every event leaves through the
 * real generic outbox dispatcher and publisher into a captured sender, and is
 * consumed by the registered `generate-message-draft-v1`, `classify-reply-v1`,
 * `stop-enrollment-v1` and `send-triage-reply-v1` functions over the worker's
 * repositories. The drafter and classifier are the testkit fakes, Instantly is
 * an in-memory lead port and the testkit reply port: nothing contacts OpenAI,
 * Instantly or Slack.
 *
 * Five stories:
 *  1. Decline closes the thread with a Member-actored `triage_decline` event
 *     and suppresses nobody; Not interested records a person-actored
 *     `candidate_not_interested` event, suppresses the Person at the Company
 *     and its queued provider stop is settled by Sending's read-back. The
 *     Outreach Members facet carries the decline for its T29 line.
 *  2. Submit drafts a note from the stored profile and the reply, holds the
 *     submission as `awaiting_delivery` with its transcript, leaves the
 *     candidacy where it was, delivers nothing, and the Members facet carries
 *     the submission for its T29 line.
 *  3. An unmatched reply linked by hand is the candidate's Replied row in the
 *     Outreach Members facet and a labelled thread in its Triage tab.
 *  4. Two Members acting on one thread: the stale write is refused as a
 *     conflict naming the Member who acted first, and changes nothing.
 *  5. A Member's reply sent: requested through the web's reply-send
 *     repository, published by the generic dispatcher and delivered by the
 *     registered `send-triage-reply-v1` over the worker's real repository and
 *     provider-effect store, against the testkit reply port. Sent, ambiguous
 *     and refused are all driven to their terminal rows, and the claim the
 *     repository mapped is asserted field by field.
 *
 * The Members facet's T29 line itself is rendered from that document by
 * `sending-member-view.ts` (`sending-member-view.test.ts`), as phase 1's
 * banners are rendered from the thread read by the web's view model.
 *
 * The database is disposable: fixtures are synthetic and remain. Assertions
 * are scoped to this run's identifiers.
 */

const stopEventName = "provena/enrollment.stop.requested.v1";

function decisions(harness: Harness) {
  return createTriageDecisionRepository(executor(harness.web));
}

function drafts(harness: Harness) {
  return createTriageDraftRepository(executor(harness.web));
}

function unmatched(harness: Harness) {
  return createTriageUnmatchedRepository(executor(harness.web));
}

/** A reply from the story's candidate, accepted by Triage. */
export async function acceptedReply(
  harness: Harness,
  story: Story,
  body: string,
): Promise<
  Readonly<{
    conversationId: string;
    externalEmailId: string;
    messageId: string;
  }>
> {
  const reply = {
    body,
    emailId: "tri12-" + randomUUID(),
    occurredAt: new Date(Date.now() - 60_000),
    threadId: "tri12-thread-" + randomUUID(),
  };
  await deliverWebhook(harness, story, reply);
  const found = await messageFor(harness, reply.emailId);
  const [handoff] = forMessage(
    await dispatch(harness, ["provena/reply.classify.requested.v1"]),
    found.messageId,
  );
  assert.ok(handoff);
  assert.equal((await acceptDelivery(harness, handoff)).outcome, "accepted");
  return Object.freeze({ ...found, externalEmailId: reply.emailId });
}

export async function lockVersion(
  harness: Harness,
  actor: TriageActor,
  conversationId: string,
): Promise<number> {
  const loaded = await webPorts(harness).reads.loadTriageThread({
    actor,
    conversationId,
  });
  assert.equal(loaded.outcome, "loaded");
  return loaded.outcome === "loaded" ? loaded.thread.triageLockVersion : -1;
}

async function thread(
  harness: Harness,
  actor: TriageActor,
  conversationId: string,
) {
  const loaded = await webPorts(harness).reads.loadTriageThread({
    actor,
    conversationId,
  });
  assert.equal(loaded.outcome, "loaded");
  if (loaded.outcome !== "loaded") throw new Error("thread not loaded");
  return loaded.thread;
}

/** The story's row in the Outreach Members facet, as the Members card reads it. */
async function membersRow(
  harness: Harness,
  story: Story,
): Promise<SendingMemberEnrollment> {
  const read = await createSendingMemberFacetsRepository(
    executor(harness.web),
  ).loadMemberSendingFacets({
    ...story.actor,
    campaignId: story.fixture.campaignId,
    pageMembershipIds: [story.fixture.membershipId],
  });
  assert.equal(read.kind, "available");
  if (read.kind !== "available") throw new Error("facet unavailable");
  const members: readonly SendingMemberFacetRow[] = (
    read.value as SendingMemberFacets
  ).members;
  const row = members.find(
    (member) => member.membershipId === story.fixture.membershipId,
  );
  assert.ok(row?.enrollment);
  return row.enrollment;
}

async function feedback(harness: Harness, conversationId: string) {
  const result = await harness.owner.query<{
    actor_kind: string;
    actor_member_id: string | null;
    actor_person_id: string | null;
    kind: string;
    reason_code: string | null;
  }>(
    `select feedback.kind::text, feedback.actor_kind::text,
       feedback.actor_member_id::text, feedback.actor_person_id::text,
       feedback.reason_code
     from app.feedback_events as feedback
     join app.messages as message on message.id=feedback.source_id
     where feedback.source_type='reply' and message.conversation_id=$1::uuid
     order by feedback.recorded_at, feedback.id`,
    [conversationId],
  );
  return result.rows;
}

async function activeSuppressions(harness: Harness, story: Story) {
  const result = await harness.owner.query<{
    reason: string;
    source_type: string;
  }>(
    `select reason::text, source_type::text from app.company_suppressions
     where company_id=$1::uuid and person_id=$2::uuid and is_active`,
    [story.fixture.companyId, story.fixture.personId],
  );
  return result.rows;
}

/** An Instantly lead port that reports the lead stopped once asked to stop. */
function instantlyLeads(
  lead: Readonly<{
    email: string;
    enrollmentId: string;
    externalCampaignId: string;
  }>,
) {
  let stopped = false;
  let stopCalls = 0;
  const snapshot = (): SendingLeadSnapshot =>
    Object.freeze({
      campaignId: lead.externalCampaignId,
      email: lead.email,
      enrollmentId: lead.enrollmentId,
      id: `lead-${lead.enrollmentId}`,
      interestStatus: stopped ? -1 : 0,
      lastStep: null,
      rawStatus: stopped ? 1 : 0,
      replyCount: 0,
      status: stopped ? "unsubscribed" : "active",
    });
  const port = {
    provider: "instantly",
    async listLeads() {
      return {
        outcome: "accepted",
        value: {
          items: [snapshot()],
          nextCursor: null,
          pagination: "exhausted",
        },
      } as const;
    },
    async resumeLead() {
      throw new Error("triage_acceptance_unexpected_resume");
    },
    async stopLead() {
      stopCalls += 1;
      stopped = true;
      return { outcome: "accepted", value: { acknowledged: true } } as const;
    },
  } as unknown as SendingCampaignPort;
  return { port, stopCalls: () => stopCalls };
}

/**
 * The story's candidate also in sequence on a second Role at the same Company,
 * written as the shared fixture writes the first. A Company suppression is what
 * stops this enrollment: the reply only stops the enrollment it arrived on.
 */
async function enrollOnSecondRole(
  harness: Harness,
  story: Story,
): Promise<Readonly<{ enrollmentId: string; externalCampaignId: string }>> {
  const id = () => randomUUID();
  const f = story.fixture;
  const ids = {
    campaign: id(),
    candidacy: id(),
    domain: id(),
    enrollment: id(),
    event: id(),
    externalCampaign: id(),
    inbox: id(),
    mapping: id(),
    membership: id(),
    providerCampaign: id(),
    publication: id(),
    role: id(),
    step: id(),
    version: id(),
  };
  const mailbox = `sender-${ids.inbox}@example.invalid`;
  const statements: readonly (readonly [string, readonly unknown[]])[] = [
    [
      `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
       values($1,$2,'TRI-12 second role','active','UTC',$3)`,
      [ids.role, f.companyId, f.memberId],
    ],
    [
      `insert into app.campaigns(id,company_id,role_id,created_by_member_id)
       values($1,$2,$3,$4)`,
      [ids.campaign, f.companyId, ids.role, f.memberId],
    ],
    [
      `insert into app.campaign_versions(id,campaign_id,company_id,version_number,
         schema_version,created_by_member_id,origin,content_hash)
       values($1,$2,$3,1,1,$4,'cpl_edited',repeat('d',64))`,
      [ids.version, ids.campaign, f.companyId, f.memberId],
    ],
    [
      "update app.campaigns set current_version_id=$2 where id=$1",
      [ids.campaign, ids.version],
    ],
    [
      `insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
         subject_template,body_template,template_variables_json)
       values($1,$3,1,0,'Synthetic subject','<p>Synthetic opening.</p>','[]'),
         ($2,$3,2,3,null,'<p>Synthetic follow-up.</p>','[]')`,
      [ids.step, id(), ids.version],
    ],
    [
      `insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at)
       values($1,$2,$3,$4,now())`,
      [ids.candidacy, ids.role, f.personId, ids.event],
    ],
    [
      `insert into app.candidate_state_events(id,candidacy_id,sequence_number,
         role_id,company_id,to_state,actor_kind,source_type,occurred_at)
       values($1,$2,1,$3,$4,'surfaced','system','manual',now())`,
      [ids.event, ids.candidacy, ids.role, f.companyId],
    ],
    [
      `insert into app.campaign_publication_batches(id,campaign_id,
         campaign_version_id,published_by_member_id,idempotency_key,confirmed_at,
         request_hash) values($1,$2,$3,$4,$5,now(),repeat('e',64))`,
      [
        ids.publication,
        ids.campaign,
        ids.version,
        f.memberId,
        `tri12-${ids.publication}`,
      ],
    ],
    [
      `insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
         publication_batch_id,candidacy_id,role_id,person_id,published_at,status,
         selected_contact_method_id)
       values($1,$2,$3,$4,$5,$6,$7,now(),'email_eligible',$8)`,
      [
        ids.membership,
        ids.campaign,
        ids.version,
        ids.publication,
        ids.candidacy,
        ids.role,
        f.personId,
        f.contactMethodId,
      ],
    ],
    [
      `insert into app.sending_domains(id,company_id,role_id,domain_name,
         created_by_member_id,provider_connection_id)
       values($1,$2,$3,$4,$5,$6)`,
      [
        ids.domain,
        f.companyId,
        ids.role,
        `tri12-${ids.domain}.example.invalid`,
        f.memberId,
        harness.connectionId,
      ],
    ],
    [
      `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,
         email,first_name,last_name,title,provider_connection_id)
       values($1,$2,$3,'sender',$4,'Synthetic','Sender','Recruiter',$5)`,
      [ids.inbox, ids.domain, f.companyId, mailbox, harness.connectionId],
    ],
    [
      `insert into app.provider_object_mappings(id,provider_connection_id,
         object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
       values($1,$2,'campaign','provider_campaign',$3,$4,'{}',now())`,
      [
        ids.mapping,
        harness.connectionId,
        ids.providerCampaign,
        ids.externalCampaign,
      ],
    ],
    [
      `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
         sending_inbox_id,provider_connection_id,provider_mapping_id)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [
        ids.providerCampaign,
        ids.campaign,
        ids.role,
        f.companyId,
        ids.inbox,
        harness.connectionId,
        ids.mapping,
      ],
    ],
    [
      `insert into app.sequence_enrollments(id,campaign_membership_id,
         campaign_version_id,candidacy_id,person_id,channel,contact_method_id,
         status,provider_connection_id,idempotency_key,company_id,sending_inbox_id)
       values($1,$2,$3,$4,$5,'email',$6,'active',$7,$8,$9,$10)`,
      [
        ids.enrollment,
        ids.membership,
        ids.version,
        ids.candidacy,
        f.personId,
        f.contactMethodId,
        harness.connectionId,
        `tri12-${ids.enrollment}`,
        f.companyId,
        ids.inbox,
      ],
    ],
    [
      `insert into app.sending_address_ownership(sending_inbox_id,company_id,
         normalized_email,person_id,provider_campaign_id,sequence_enrollment_id,
         provider_lead_id)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [
        ids.inbox,
        f.companyId,
        f.leadEmail,
        f.personId,
        ids.providerCampaign,
        ids.enrollment,
        `lead-${ids.enrollment}`,
      ],
    ],
  ];
  await harness.fixtureOwner.query("begin");
  try {
    await harness.fixtureOwner.query("set constraints all deferred");
    await harness.fixtureOwner.query("set local role provena_migrator");
    for (const [text, values] of statements) {
      await harness.fixtureOwner.query(text, values as unknown[]);
    }
    await harness.fixtureOwner.query("commit");
  } catch (error) {
    await harness.fixtureOwner.query("rollback").catch(() => undefined);
    throw error;
  }
  return Object.freeze({
    enrollmentId: ids.enrollment,
    externalCampaignId: ids.externalCampaign,
  });
}

/** The stops a Company suppression's hold queued for one enrollment. */
async function suppressionStopIds(
  harness: Harness,
  enrollmentId: string,
): Promise<readonly string[]> {
  const result = await harness.owner.query<{ id: string }>(
    `select transition.id::text
     from app.enrollment_control_transitions as transition
     join app.enrollment_holds as hold
       on hold.sequence_enrollment_id=transition.sequence_enrollment_id
      and hold.source_transition_id=transition.id and hold.cause='suppression'
     where transition.sequence_enrollment_id=$1::uuid and transition.kind='stop'`,
    [enrollmentId],
  );
  return result.rows.map((row) => row.id);
}

async function stopDelivery(
  harness: Harness,
  event: Captured,
  provider: SendingCampaignPort,
) {
  const transitionId = (event.data as { recordId: string }).recordId;
  let readbackAt: Date | null = null;
  // PostgreSQL records dispatch in microseconds, but the worker's Date clock
  // has millisecond precision. An immediate fake can otherwise return inside
  // the dispatch millisecond and correctly fail the production ordering fence.
  // Wait for a causally later real clock reading in this fake transport only;
  // never round dispatch down or fabricate a future observation.
  const observedProvider: SendingCampaignPort = {
    ...provider,
    async listLeads(...args) {
      const observation = await provider.listLeads(...args);
      const dispatch = await one<{ firstObservableMillisecond: number }>(
        harness.owner,
        `select ceil(extract(epoch from dispatched_at) * 1000)::double precision
           as "firstObservableMillisecond"
         from app.enrollment_control_transitions where id=$1::uuid`,
        [transitionId],
      );
      assert.ok(Number.isFinite(dispatch.firstObservableMillisecond));
      const deadline = Date.now() + 2_000;
      for (;;) {
        const now = new Date();
        if (now.getTime() >= dispatch.firstObservableMillisecond) {
          readbackAt = now;
          return observation;
        }
        assert.ok(
          Date.now() < deadline,
          "the fake readback clock did not reach dispatch",
        );
        await delay(
          Math.min(dispatch.firstObservableMillisecond - now.getTime(), 10),
        );
      }
    },
  };
  const result = await new InngestTestEngine({
    function: createStopEnrollment(
      inngest(),
      createEnrollmentControlRepository(executor(harness.worker)),
      observedProvider,
      { now: () => readbackAt ?? new Date(), uuid: randomUUID },
    ),
  }).execute({ events: [{ data: event.data, name: event.name }] });
  assert.equal(result.error, undefined);
}

/** Story 1: Decline suppresses nobody; Not interested suppresses and stops. */
async function declineAndNotInterested(harness: Harness): Promise<void> {
  const declinedStory = await createStory(harness);
  const declinedElsewhere = await enrollOnSecondRole(harness, declinedStory);
  const declined = await acceptedReply(
    harness,
    declinedStory,
    "Thanks, but I only want remote roles.",
  );
  const enrollmentBefore = await one<{ status: string }>(
    harness.owner,
    `select status::text from app.sequence_enrollments where id=$1::uuid`,
    [declinedStory.fixture.enrollmentId],
  );
  const declineResult = await decisions(harness).declineTriageThread({
    actor: declinedStory.actor,
    chips: ["location_does_not_work"],
    conversationId: declined.conversationId,
    correlationId: randomUUID(),
    expectedLockVersion: await lockVersion(
      harness,
      declinedStory.actor,
      declined.conversationId,
    ),
    idempotencyKey: randomUUID(),
    text: null,
  });
  assert.equal(declineResult.outcome, "declined");
  assert.deepEqual(await feedback(harness, declined.conversationId), [
    {
      actor_kind: "member",
      actor_member_id: declinedStory.actor.actorMemberId,
      actor_person_id: null,
      kind: "triage_decline",
      reason_code: "location_does_not_work",
    },
  ]);
  assert.deepEqual(await activeSuppressions(harness, declinedStory), []);
  assert.deepEqual(
    await suppressionStopIds(harness, declinedElsewhere.enrollmentId),
    [],
  );
  const declinedThread = await thread(
    harness,
    declinedStory.actor,
    declined.conversationId,
  );
  assert.equal(declinedThread.triageState, "handled");
  assert.equal(declinedThread.closing.closeOutcome, "declined");
  assert.equal(declinedThread.candidate?.suppressed, false);
  assert.equal(declinedThread.facts.providerStopPending, false);
  assert.equal(
    (
      await one<{ status: string }>(
        harness.owner,
        `select status::text from app.sequence_enrollments where id=$1::uuid`,
        [declinedStory.fixture.enrollmentId],
      )
    ).status,
    enrollmentBefore.status,
  );
  const declinedRow = await membersRow(harness, declinedStory);
  assert.deepEqual(declinedRow.state, { kind: "known", value: "replied" });
  assert.ok(declinedRow.triageOutcome);
  assert.deepEqual(declinedRow.triageOutcome.outcome, {
    kind: "known",
    value: "declined",
  });
  assert.equal(
    declinedRow.triageOutcome.reasonSummary,
    "location_does_not_work",
  );
  assert.deepEqual(declinedRow.triageOutcome.reasonSource, {
    kind: "known",
    value: "chip",
  });
  assert.equal(
    Date.parse(declinedRow.triageOutcome.handledAt),
    Date.parse(declinedThread.closing.handledAt ?? ""),
  );

  const refusedStory = await createStory(harness);
  const secondRole = await enrollOnSecondRole(harness, refusedStory);
  const refused = await acceptedReply(
    harness,
    refusedStory,
    "Please take me off your list, I am happy where I am.",
  );
  const closed = await decisions(harness).closeTriageThreadNotInterested({
    actor: refusedStory.actor,
    chips: ["happy_where_they_are"],
    conversationId: refused.conversationId,
    correlationId: randomUUID(),
    expectedLockVersion: await lockVersion(
      harness,
      refusedStory.actor,
      refused.conversationId,
    ),
    idempotencyKey: randomUUID(),
    text: null,
  });
  assert.equal(closed.outcome, "closed_not_interested");
  assert.deepEqual(await feedback(harness, refused.conversationId), [
    {
      actor_kind: "person",
      actor_member_id: null,
      actor_person_id: refusedStory.fixture.personId,
      kind: "candidate_not_interested",
      reason_code: "happy_where_they_are",
    },
  ]);
  assert.deepEqual(await activeSuppressions(harness, refusedStory), [
    { reason: "not_interested", source_type: "triage" },
  ]);
  const stopping = await thread(
    harness,
    refusedStory.actor,
    refused.conversationId,
  );
  assert.equal(stopping.closing.closeOutcome, "not_interested");
  assert.equal(stopping.candidate?.suppressed, true);
  assert.equal(stopping.facts.providerStopPending, true);

  // Sending's stop: the queued control is published, performed against the
  // lead port and confirmed by its read-back.
  const suppressionStops = await suppressionStopIds(
    harness,
    secondRole.enrollmentId,
  );
  assert.equal(suppressionStops.length, 1);
  const stopId = suppressionStops[0]!;
  const stops = (await dispatch(harness, [stopEventName])).filter(
    (event) => (event.data as { recordId?: unknown }).recordId === stopId,
  );
  assert.equal(stops.length, 1);
  const leads = instantlyLeads({
    email: refusedStory.fixture.leadEmail,
    enrollmentId: secondRole.enrollmentId,
    externalCampaignId: secondRole.externalCampaignId,
  });
  await stopDelivery(harness, stops[0]!, leads.port);
  await stopDelivery(harness, stops[0]!, leads.port);
  assert.equal(leads.stopCalls(), 1);
  const settled = await one<{
    enrollment_status: string;
    resolution: string;
    state: string;
  }>(
    harness.owner,
    `select transition.state, transition.resolution,
       enrollment.status::text as enrollment_status
     from app.enrollment_control_transitions as transition
     join app.sequence_enrollments as enrollment
       on enrollment.id=transition.sequence_enrollment_id
     where transition.id=$1::uuid`,
    [stopId],
  );
  assert.deepEqual(settled, {
    enrollment_status: "suppressed",
    resolution: "confirmed",
    state: "done",
  });
  const stopped = await thread(
    harness,
    refusedStory.actor,
    refused.conversationId,
  );
  assert.equal(stopped.facts.providerStopPending, false);
  assert.equal(stopped.operatorTasks.stopUnconfirmedOpen, false);
}

/** Story 2: Submit drafts a note and holds the submission for delivery. */
async function submitAndHold(harness: Harness): Promise<void> {
  const story = await createStory(harness);
  const replyBody = "Yes please, and I asked about the team's build system.";
  const reply = await acceptedReply(harness, story, replyBody);
  const linkedinHandle = `tri12-${story.fixture.personId.slice(0, 8)}`;
  const savedProfile = await seedSubmissionInputs(
    harness,
    story,
    linkedinHandle,
  );
  const pipelineBefore = await pipelineState(harness, story);

  const requested = await drafts(harness).requestMessageDraft({
    actor: story.actor,
    complaint: null,
    conversationId: reply.conversationId,
    correlationId: randomUUID(),
    draftKind: "submission_note",
    idempotencyKey: randomUUID(),
    previousDraftId: null,
  });
  assert.equal(requested.outcome, "created");
  if (requested.outcome !== "created") return;
  const [draftEvent] = (
    await dispatch(harness, [messageDraftGenerateRequestedEventName])
  ).filter(
    (event) =>
      (event.data as { recordId?: unknown }).recordId === requested.jobId,
  );
  assert.ok(draftEvent);
  const drafter = new FakeMessageDrafter("success");
  const generate = createGenerateMessageDraft(
    inngest(),
    createTriageDraftRepository(executor(harness.worker)),
    drafter,
  );
  for (let delivery = 0; delivery < 2; delivery += 1) {
    const result: Awaited<ReturnType<InngestTestEngine["execute"]>> =
      await new InngestTestEngine({ function: generate }).execute({
        events: [{ data: draftEvent.data, name: draftEvent.name }],
      });
    assert.equal(result.error, undefined);
  }
  assert.equal(drafter.requests.length, 1);
  const input = drafter.requests[0]?.input;
  assert.equal(input?.draftKind, "submission_note");
  if (input?.draftKind === "submission_note") {
    assert.deepEqual(input.candidateMessages, [replyBody]);
    assert.ok(input.profileSnapshotText.includes("Synthetic Payments Co"));
    assert.ok(input.profileSnapshotText.includes("Platform Engineer"));
    assert.ok(input.profileSnapshotText.includes("Synthetic University"));
    assert.ok(input.profileSnapshotText.includes("Computer Science"));
    const profileContext: unknown = JSON.parse(input.profileSnapshotText);
    assert.deepEqual(profileContext, {
      fullName: "TRI-12 candidate",
      headline: "Leads platform work today at a payments company",
      currentTitle: null,
      currentCompanyName: null,
      savedProfile: sourcingProfileV3Schema.parse(JSON.parse(savedProfile)),
    });
    assert.ok(input.roleBrainText);
    const roleContext: unknown = JSON.parse(input.roleBrainText);
    assert.deepEqual(roleContext, { sectionCoverage: {}, items: [] });
  }

  const state = await drafts(harness).loadMessageDraftState({
    actor: story.actor,
    conversationId: reply.conversationId,
    draftKind: "submission_note",
  });
  assert.equal(state.outcome, "loaded");
  if (state.outcome !== "loaded" || state.draft === null) {
    assert.fail("the drafted note was not readable");
  }
  assert.equal(state.draft.status, "suggested");
  assert.equal(state.included.profileSnapshotAvailable, true);

  const note = state.draft.text;
  assert.ok(!note.includes("https://"));
  const submitted = await decisions(harness).submitFromTriage({
    actor: story.actor,
    conversationId: reply.conversationId,
    correlationId: randomUUID(),
    expectedLockVersion: await lockVersion(
      harness,
      story.actor,
      reply.conversationId,
    ),
    idempotencyKey: randomUUID(),
    noteText: note,
    removeEmployerLogo: false,
    sourceDraftId: state.draft.draftId,
  });
  assert.equal(submitted.outcome, "submitted");
  if (submitted.outcome !== "submitted") return;

  const submission = await one<{
    draft_status: string;
    linkedin_url_snapshot: string | null;
    note_text: string;
    status: string;
    transcript_messages: number;
  }>(
    harness.owner,
    `select submission.status::text, submission.note_text,
       submission.linkedin_url_snapshot,
       draft.status::text as draft_status,
       (select pg_catalog.count(*)::int4 from app.submission_transcript_messages as line
        where line.submission_id=submission.id) as transcript_messages
     from app.submissions as submission
     join app.message_drafts as draft on draft.id=submission.source_draft_id
     where submission.id=$1::uuid`,
    [submitted.submissionId],
  );
  assert.equal(submission.status, "awaiting_delivery");
  assert.equal(submission.note_text, note);
  assert.equal(submission.draft_status, "approved");
  assert.ok(submission.linkedin_url_snapshot?.endsWith(linkedinHandle));
  const threadMessages = await one<{ count: number }>(
    harness.owner,
    `select pg_catalog.count(*)::int4 as count from app.messages
     where conversation_id=$1::uuid`,
    [reply.conversationId],
  );
  assert.equal(submission.transcript_messages, threadMessages.count);
  // Submit-and-hold: the candidacy stays put; the one thing queued is the
  // identifiers-only delivery request the Slack worker will claim, which holds
  // again until the Company has a connected channel.
  assert.equal(await pipelineState(harness, story), pipelineBefore);
  const queued = await one<{
    count: number;
    event_names: string[];
    personal_keys: number;
  }>(
    harness.owner,
    `select pg_catalog.count(*)::int4 as count,
       pg_catalog.array_agg(event_type order by event_type) as event_names,
       pg_catalog.count(*) filter (
         where payload_json ?| array['noteText', 'candidateName', 'email', 'transcript']
       )::int4 as personal_keys
     from app.outbox_events
     where aggregate_id=$1::uuid`,
    [submitted.submissionId],
  );
  assert.equal(queued.count, 1);
  assert.deepEqual(queued.event_names, [
    "provena/submission.delivery.requested.v1",
  ]);
  assert.equal(queued.personal_keys, 0);

  const closedThread = await thread(harness, story.actor, reply.conversationId);
  assert.equal(closedThread.closing.closeOutcome, "submitted");
  assert.equal(closedThread.closing.submissionId, submitted.submissionId);
  const row = await membersRow(harness, story);
  assert.deepEqual(row.state, { kind: "known", value: "replied" });
  assert.deepEqual(row.triageOutcome?.outcome, {
    kind: "known",
    value: "submitted",
  });
  assert.equal(row.triageOutcome?.reasonSummary, null);
}

/**
 * The inputs Submit's draft needs that nothing in V1 produces for a replied
 * candidate: an approved Role Brain, a stored profile and a LinkedIn URL.
 */
export async function seedSubmissionInputs(
  harness: Harness,
  story: Story,
  linkedinHandle: string,
): Promise<string> {
  const brainId = randomUUID();
  const versionId = randomUUID();
  const profile = JSON.stringify(
    sourcingProfileV3Schema.parse({
      schemaVersion: 3,
      fullName: "TRI-12 candidate",
      headline: "Leads platform work today at a payments company",
      currentTitle: "Platform Engineer",
      currentCompanyName: "Synthetic Payments Co",
      location: "Synthetic City",
      linkedinUrl: `https://www.linkedin.com/in/${linkedinHandle}`,
      photoUrl: "https://images.example.test/synthetic.png",
      currentEmployment: [
        {
          companyId: null,
          employerName: "Synthetic Payments Co",
          title: "Platform Engineer",
          startDate: { precision: "month", value: "2023-04" },
          endDate: null,
        },
      ],
      pastEmployment: [],
      schools: [
        {
          name: "Synthetic University",
          degree: "Computer Science",
          degreeTruncated: false,
          description: null,
          descriptionTruncated: false,
          location: null,
          locationTruncated: false,
          startDate: { precision: "year", value: "2016" },
          endDate: { precision: "year", value: "2020" },
        },
      ],
      collectionEvidence: {
        currentEmployment: {
          receivedCount: 1,
          omittedByLimitCount: 0,
          invalidWithinLimitCount: 0,
        },
        pastEmployment: {
          receivedCount: 0,
          omittedByLimitCount: 0,
          invalidWithinLimitCount: 0,
        },
        schools: {
          receivedCount: 1,
          omittedByLimitCount: 0,
          invalidWithinLimitCount: 0,
        },
      },
    }),
  );
  await harness.owner.query("begin");
  try {
    await harness.owner.query("set constraints all deferred");
    await harness.owner.query(
      `insert into app.role_brains(id,role_id,current_version_id,latest_approved_version_id)
       values($1::uuid,$2::uuid,$3::uuid,$3::uuid)`,
      [brainId, story.fixture.roleId, versionId],
    );
    await harness.owner.query(
      `insert into app.role_brain_versions(id,role_brain_id,version_number,source,
         schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values($1::uuid,$2::uuid,1,'human_edit',1,repeat('c',64),'{}',$3::uuid)`,
      [versionId, brainId, story.fixture.memberId],
    );
    await harness.owner.query(
      `insert into app.person_profile_snapshots(id,person_id,profile_schema_version,
         full_name,current_headline,profile_json,content_checksum,observed_at)
       values($1::uuid,$2::uuid,3,'TRI-12 candidate',
         'Leads platform work today at a payments company',$3::jsonb,$4,now())`,
      [
        randomUUID(),
        story.fixture.personId,
        profile,
        createHash("sha256").update(profile).digest("hex"),
      ],
    );
    await harness.owner.query(
      `insert into app.person_identifiers(person_id,kind,raw_value,
         normalized_value,first_seen_at,last_seen_at)
       values($1::uuid,'linkedin_url',$2,$3,now(),now())`,
      [
        story.fixture.personId,
        `https://www.linkedin.com/in/${linkedinHandle}`,
        `linkedin.com/in/${linkedinHandle}`,
      ],
    );
    await harness.owner.query("commit");
    return profile;
  } catch (error) {
    await harness.owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function pipelineState(harness: Harness, story: Story): Promise<string> {
  return (
    await one<{ state: string }>(
      harness.owner,
      `select event.to_state::text as state
       from app.candidacies as candidacy
       join app.candidate_state_events as event
         on event.id=candidacy.current_state_event_id
       where candidacy.id=$1::uuid`,
      [story.fixture.candidacyId],
    )
  ).state;
}

/** Story 3: a hand-linked unmatched reply is Replied in Outreach and in Triage. */
async function unmatchedLinkedByHand(harness: Harness): Promise<void> {
  const story = await createStory(harness);
  const senderAddress = `tri12-personal-${randomUUID().slice(0, 8)}@example.test`;
  const reply = {
    body: "Saw your note to my work address. I am interested, can we talk?",
    emailId: "tri12-unmatched-" + randomUUID(),
    occurredAt: new Date(Date.now() - 60_000),
    threadId: "tri12-unmatched-thread-" + randomUUID(),
    unknownSender: senderAddress,
  };
  await deliverWebhook(harness, story, reply);
  const source = await messageFor(harness, reply.emailId);
  const handoffs = forMessage(
    await dispatch(harness, ["provena/reply.classify.requested.v1"]),
    source.messageId,
  );
  for (const handoff of handoffs) await acceptDelivery(harness, handoff);

  const unmatchedThread = await thread(
    harness,
    story.actor,
    source.conversationId,
  );
  assert.equal(unmatchedThread.status, "unmatched");
  assert.equal(unmatchedThread.candidacyId, null);
  const rowBefore = await membersRow(harness, story);
  assert.notDeepEqual(rowBefore.state, { kind: "known", value: "replied" });

  const search = await unmatched(harness).searchUnmatchedLinkCandidates({
    actor: story.actor,
    conversationId: source.conversationId,
    limit: 20,
    query: null,
  });
  assert.equal(search.outcome, "loaded");
  if (search.outcome !== "loaded") return;
  assert.equal(search.roleId, story.fixture.roleId);
  assert.ok(
    search.rows.some((row) => row.candidacyId === story.fixture.candidacyId),
  );

  const linked = await unmatched(harness).linkUnmatchedReply({
    actor: story.actor,
    candidacyId: story.fixture.candidacyId,
    classifierEnabled: true,
    correlationId: randomUUID(),
    expectedLockVersion: unmatchedThread.triageLockVersion,
    idempotencyKey: randomUUID(),
    replyMessageId: source.messageId,
  });
  assert.equal(linked.outcome, "linked");
  if (linked.outcome !== "linked") return;

  const facts = await one<{
    audits: number;
    conversation_id: string;
    linked_from_address: string | null;
    match_status: string;
    replied: number;
  }>(
    harness.owner,
    `select message.conversation_id::text, reply.match_status::text,
       reply.linked_from_address,
       (select pg_catalog.count(*)::int4 from app.candidate_state_events as event
        where event.candidacy_id=$2::uuid and event.to_state='replied') as replied,
       (select pg_catalog.count(*)::int4 from app.audit_events as audit
        where audit.action='triage.unmatched_reply_linked'
          and audit.member_id=$3::uuid
          and audit.resource_id=$1::uuid) as audits
     from app.messages as message
     join app.replies as reply on reply.message_id=message.id
     where message.id=$1::uuid`,
    [source.messageId, story.fixture.candidacyId, story.actor.actorMemberId],
  );
  assert.equal(facts.conversation_id, linked.conversationId);
  assert.equal(facts.match_status, "manually_matched");
  assert.equal(facts.linked_from_address, senderAddress);
  assert.equal(facts.replied, 1);
  assert.ok(facts.audits >= 1);

  // The link asks for the reply's classification; the fake labels it.
  const job = await one<{ id: string }>(
    harness.owner,
    `select id::text from app.reply_classification_jobs where message_id=$1::uuid`,
    [source.messageId],
  );
  const [classification] = forMessage(
    await dispatch(harness, [triageClassificationRunRequestedEventName]),
    job.id,
  );
  assert.ok(classification);
  await classifyDelivery(
    harness,
    classification,
    new FakeReplyClassifier("success"),
  );

  const row = await membersRow(harness, story);
  assert.deepEqual(row.state, { kind: "known", value: "replied" });
  assert.deepEqual(row.reply?.matchStatus, {
    kind: "known",
    value: "manually_matched",
  });

  const inbox = await webPorts(harness).reads.loadTriageInbox({
    actor: story.actor,
    companyId: null,
    cursor: null,
    includeClosed: false,
    limit: 50,
    roleId: story.fixture.roleId,
    scope: "all_roles",
    search: null,
    tab: "interested",
  });
  assert.equal(inbox.outcome, "loaded");
  if (inbox.outcome !== "loaded") return;
  assert.deepEqual(
    inbox.rows.map((row) => row.conversationId),
    [linked.conversationId],
  );
  const linkedThread = await thread(
    harness,
    story.actor,
    linked.conversationId,
  );
  assert.equal(linkedThread.candidacyId, story.fixture.candidacyId);
  assert.equal(linkedThread.label.current, "interested");
  assert.equal(linkedThread.operatorTasks.unattributedInboundOpen, false);
}

/** A second active Member, acting on the same Role's threads. */
async function secondMember(
  harness: Harness,
  displayName: string,
): Promise<TriageActor> {
  const actor = {
    actorAuthUserId: randomUUID(),
    actorMemberId: randomUUID(),
  };
  await harness.fixtureOwner.query("begin");
  try {
    await harness.fixtureOwner.query(
      "insert into auth.users(id) values($1::uuid)",
      [actor.actorAuthUserId],
    );
    await harness.fixtureOwner.query("set local role provena_migrator");
    await harness.fixtureOwner.query(
      `insert into app.members(id,auth_user_id,email,display_name)
       values($1::uuid,$2::uuid,$3,$4)`,
      [
        actor.actorMemberId,
        actor.actorAuthUserId,
        `tri12-${actor.actorMemberId}@example.invalid`,
        displayName,
      ],
    );
    await harness.fixtureOwner.query("commit");
  } catch (error) {
    await harness.fixtureOwner.query("rollback").catch(() => undefined);
    throw error;
  }
  return Object.freeze(actor);
}

/** Story 4: two Members on one thread never silently overwrite each other. */
async function twoMembersConflict(harness: Harness): Promise<void> {
  const story = await createStory(harness);
  const reply = await acceptedReply(
    harness,
    story,
    "Could be interesting. What is the team like?",
  );
  const first = await one<{ display_name: string }>(
    harness.owner,
    `select display_name from app.members where id=$1::uuid`,
    [story.actor.actorMemberId],
  );
  const other = await secondMember(harness, "TRI-12 second Member");
  // Both Members have the thread open at the same version.
  const seen = await lockVersion(harness, story.actor, reply.conversationId);
  assert.equal(await lockVersion(harness, other, reply.conversationId), seen);

  const relabelled = await webPorts(harness).threads.relabelTriageThread({
    actor: story.actor,
    conversationId: reply.conversationId,
    correlationId: randomUUID(),
    expectedLockVersion: seen,
    idempotencyKey: randomUUID(),
    label: "interested",
  });
  assert.equal(relabelled.outcome, "relabelled");

  // Every decision the second Member makes on what it saw is refused by name.
  const staleCommands = [
    () =>
      decisions(harness).declineTriageThread({
        actor: other,
        chips: ["too_junior"],
        conversationId: reply.conversationId,
        correlationId: randomUUID(),
        expectedLockVersion: seen,
        idempotencyKey: randomUUID(),
        text: null,
      }),
    () =>
      decisions(harness).closeTriageThreadNotInterested({
        actor: other,
        chips: ["not_looking"],
        conversationId: reply.conversationId,
        correlationId: randomUUID(),
        expectedLockVersion: seen,
        idempotencyKey: randomUUID(),
        text: null,
      }),
    () =>
      decisions(harness).submitFromTriage({
        actor: other,
        conversationId: reply.conversationId,
        correlationId: randomUUID(),
        expectedLockVersion: seen,
        idempotencyKey: randomUUID(),
        noteText:
          "A note written against the version the other Member replaced.",
        removeEmployerLogo: false,
        sourceDraftId: null,
      }),
    () =>
      webPorts(harness).threads.relabelTriageThread({
        actor: other,
        conversationId: reply.conversationId,
        correlationId: randomUUID(),
        expectedLockVersion: seen,
        idempotencyKey: randomUUID(),
        label: "not_interested",
      }),
  ];
  for (const stale of staleCommands) {
    const result = await stale();
    assert.equal(result.outcome, "triage_conflict");
    if (result.outcome === "triage_conflict") {
      assert.equal(result.lastActorDisplayName, first.display_name);
    }
  }

  // Nothing the stale writes asked for happened.
  const unchanged = await thread(harness, other, reply.conversationId);
  assert.notEqual(unchanged.triageState, "handled");
  assert.equal(unchanged.label.current, "interested");
  assert.equal(unchanged.label.setByMemberDisplayName, first.display_name);
  assert.deepEqual(await activeSuppressions(harness, story), []);
  // No decision recorded feedback: the reply carries none of its own.
  assert.deepEqual(await feedback(harness, reply.conversationId), []);
  const submissions = await one<{ count: number }>(
    harness.owner,
    `select pg_catalog.count(*)::int4 as count from app.submissions
     where candidacy_id=$1::uuid`,
    [story.fixture.candidacyId],
  );
  assert.equal(submissions.count, 0);

  // Reloaded, the second Member declines; the first Member's view is now stale
  // and closed, so its Not interested suppresses nobody.
  const firstSeen = await lockVersion(
    harness,
    story.actor,
    reply.conversationId,
  );
  const declined = await decisions(harness).declineTriageThread({
    actor: other,
    chips: ["too_junior"],
    conversationId: reply.conversationId,
    correlationId: randomUUID(),
    expectedLockVersion: unchanged.triageLockVersion,
    idempotencyKey: randomUUID(),
    text: null,
  });
  assert.equal(declined.outcome, "declined");
  const late = await decisions(harness).closeTriageThreadNotInterested({
    actor: story.actor,
    chips: ["not_looking"],
    conversationId: reply.conversationId,
    correlationId: randomUUID(),
    expectedLockVersion: firstSeen,
    idempotencyKey: randomUUID(),
    text: null,
  });
  assert.equal(late.outcome, "thread_closed");
  assert.deepEqual(await activeSuppressions(harness, story), []);
  const closed = await thread(harness, story.actor, reply.conversationId);
  assert.equal(closed.closing.closeOutcome, "declined");
  assert.equal(closed.closing.handledByDisplayName, "TRI-12 second Member");
}

/**
 * The thread as a launched campaign leaves it: a live domain and mailbox, and
 * the opening outbound message the send command derives the mailbox from. The
 * shared webhook fixture stops short of all three, because an inbound reply
 * needs none of them to arrive.
 */
async function makeThreadReplyable(
  harness: Harness,
  story: Story,
  conversationId: string,
): Promise<void> {
  const f = story.fixture;
  await harness.worker.query(
    "select private.record_sending_inbox_provisioned($1,$2)",
    [f.inboxId, f.mailboxAddress],
  );
  const identity = await one<{
    identity_revision: bigint;
    provider_mapping_id: string;
    first_name: string;
    last_name: string;
  }>(
    harness.owner,
    "select identity_revision,provider_mapping_id,first_name,last_name from app.sending_inboxes where id=$1",
    [f.inboxId],
  );
  const verified = await one<{ status: string }>(
    harness.worker,
    "select private.record_sending_mailbox_identity_observation($1,$2,$3,$4,$5,$6,clock_timestamp()) as status",
    [
      f.inboxId,
      identity.identity_revision,
      identity.provider_mapping_id,
      f.mailboxAddress,
      identity.first_name,
      identity.last_name,
    ],
  );
  assert.equal(verified.status, "verified");
  await harness.owner.query(
    `update app.sending_domains set status='ready' where id=$1::uuid`,
    [f.sendingDomainId],
  );
  await harness.owner.query(
    `update app.sending_inboxes
       set warmup_status='ready', warmup_started_at=now() - interval '21 days'
     where id=$1::uuid`,
    [f.inboxId],
  );
  await harness.owner.query(
    `insert into app.messages(
       id,conversation_id,company_id,role_id,candidacy_id,person_id,channel,
       direction,sender_actor_kind,sender_sending_inbox_id,
       sender_provider_connection_id,subject,body_text,provider_connection_id,
       delivery_status,occurred_at)
     values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'email',
       'outbound','provider',$7::uuid,$8::uuid,'Synthetic role',
       'The opening message the synthetic campaign sent.',$8::uuid,'delivered',
       now() - interval '2 days')`,
    [
      randomUUID(),
      conversationId,
      f.companyId,
      f.roleId,
      f.candidacyId,
      f.personId,
      f.inboxId,
      harness.connectionId,
    ],
  );
}

/**
 * The worker's real reply-send repository, keeping what each claim mapped. The
 * story asserts those values, so a renamed or reordered `out` column in
 * `private.claim_triage_reply_send` fails here rather than in production.
 */
function watchedReplySends(
  harness: Harness,
  claims: ClaimTriageReplySendPortResult[],
) {
  const store = createTriageReplySendRepository(executor(harness.worker));
  return Object.freeze({
    claimTriageReplySend: async (
      command: Parameters<TriageReplySendStorePort["claimTriageReplySend"]>[0],
    ) => {
      const claimed = await store.claimTriageReplySend(command);
      claims.push(claimed);
      return claimed;
    },
    recordTriageReplySent: store.recordTriageReplySent,
    settleTriageReplySend: store.settleTriageReplySend,
  });
}

/** One delivery of `send-triage-reply-v1`, as the registered function runs it. */
async function deliverSend(
  harness: Harness,
  event: Captured,
  reply: FakeSendingReplyPort,
  claims: ClaimTriageReplySendPortResult[],
): Promise<unknown> {
  const result = await new InngestTestEngine({
    function: createSendTriageReply(inngest(), {
      available: true,
      ports: {
        idempotency: providerIdempotencyFor(
          createProviderEffectRepository(executor(harness.worker)),
        ),
        reply,
        store: watchedReplySends(harness, claims),
      },
    }),
  }).execute({ events: [{ data: event.data, name: event.name }] });
  assert.equal(result.error, undefined);
  return result.result;
}

/** A Member's reply, requested through the web repository and published. */
async function queueSend(
  harness: Harness,
  story: Story,
  conversationId: string,
  bodyText: string,
): Promise<Readonly<{ event: Captured; sendId: string }>> {
  const requested = await createTriageReplySendRepository(
    executor(harness.web),
  ).requestTriageReplySend({
    actor: story.actor,
    bodyText,
    conversationId,
    correlationId: randomUUID(),
    draftId: null,
    expectedLockVersion: await lockVersion(
      harness,
      story.actor,
      conversationId,
    ),
    idempotencyKey: randomUUID(),
    replySendEnabled: true,
  });
  assert.equal(requested.outcome, "queued");
  if (requested.outcome !== "queued") throw new Error("the send was refused");
  const [event] = (
    await dispatch(harness, [triageReplySendRequestedEventName])
  ).filter(
    (published) =>
      (published.data as { recordId?: unknown }).recordId === requested.sendId,
  );
  assert.ok(event);
  return Object.freeze({ event, sendId: requested.sendId });
}

type ReplySendRow = Readonly<{
  ambiguous_code: string | null;
  delivered_body_text: string | null;
  error_code: string | null;
  provider_email_id: string | null;
  provider_thread_id: string | null;
  status: string;
}>;

/** The send row and, when it sent, the outbound message it recorded. */
async function replySendRow(
  harness: Harness,
  sendId: string,
): Promise<ReplySendRow> {
  return one<ReplySendRow>(
    harness.owner,
    `select send.status::text, send.error_code, send.ambiguous_code,
       send.provider_email_id, send.provider_thread_id,
       sent.body_text as delivered_body_text
     from app.triage_reply_sends as send
     left join app.messages as sent on sent.id=send.sent_message_id
     where send.id=$1::uuid`,
    [sendId],
  );
}

/**
 * Story 5: a Member's reply, sent through the real repositories.
 *
 * Every reply-send call here crosses `@provena/database` against the real
 * functions: the web's request, and the worker's claim, record and settlement.
 * Instantly is the testkit reply port, so nothing leaves the process, but the
 * mapping between what the SQL returns and what the worker reads is exercised
 * rather than assumed — the gap a mocked executor and raw-SQL browser fixture
 * leave between pgTAP and the repository unit tests.
 */
async function replySendThroughTheRealRepository(
  harness: Harness,
): Promise<void> {
  await sentReplySend(harness);
  await ambiguousReplySend(harness);
  await refusedReplySend(harness);
}

/** The provider accepted the reply: the send records it and never calls twice. */
async function sentReplySend(harness: Harness): Promise<void> {
  const story = await createStory(harness);
  const reply = await acceptedReply(
    harness,
    story,
    "That sounds interesting. What does the interview process look like?",
  );
  await makeThreadReplyable(harness, story, reply.conversationId);
  const bodyText =
    "Happy to walk you through it: three conversations, all remote.";
  const queued = await queueSend(
    harness,
    story,
    reply.conversationId,
    bodyText,
  );

  // Read the mailbox person, Company and subject from their own rows, so the
  // claim is compared against values it did not itself produce.
  const expected = await one<{
    company_name: string;
    first_name: string;
    last_name: string;
    mailbox_address: string;
    subject: string;
    title: string;
  }>(
    harness.owner,
    `select inbox.first_name, inbox.last_name, inbox.title,
       pg_catalog.lower(inbox.email::text) as mailbox_address,
       company.name as company_name, message.subject
     from app.sending_inboxes as inbox
     join app.companies as company on company.id=$2::uuid
     join app.messages as message on message.id=$3::uuid
     where inbox.id=$1::uuid`,
    [story.fixture.inboxId, story.fixture.companyId, reply.messageId],
  );

  const provider = new FakeSendingReplyPort("accepted");
  const claims: ClaimTriageReplySendPortResult[] = [];
  assert.deepEqual(await deliverSend(harness, queued.event, provider, claims), {
    outcome: "sent",
    replayed: false,
  });

  const claimed = claims[0];
  assert.equal(claimed?.outcome, "claimed");
  if (claimed?.outcome !== "claimed")
    throw new Error("the send was not claimed");
  const sender = Object.freeze({
    firstName: expected.first_name,
    lastName: expected.last_name,
    title: expected.title,
  });
  assert.deepEqual(
    { ...claimed.claim, claimToken: "…", leaseExpiresAt: "…" },
    {
      bodyText,
      candidacyId: story.fixture.candidacyId,
      claimToken: "…",
      companyId: story.fixture.companyId,
      companyName: expected.company_name,
      conversationId: reply.conversationId,
      isIntro: false,
      leaseExpiresAt: "…",
      mailboxAddress: expected.mailbox_address,
      replyToExternalEmailId: reply.externalEmailId,
      roleId: story.fixture.roleId,
      sendId: queued.sendId,
      sender,
      sendingInboxId: story.fixture.inboxId,
      subject: expected.subject,
    },
  );
  // The two columns the row cannot be compared against: a token the claim mints
  // and a lease the database clock grants.
  assert.match(
    claimed.claim.claimToken,
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u,
  );
  assert.ok(Date.parse(claimed.claim.leaseExpiresAt) > Date.now());

  // What the candidate received: the Member's text and the composed closing.
  const delivered = composeTriageReplyDeliveredText({
    bodyText,
    companyName: expected.company_name,
    sender,
  });
  assert.deepEqual(provider.requests, [
    {
      bodyText: delivered,
      eaccount: expected.mailbox_address,
      replyToUuid: reply.externalEmailId,
      subject: expected.subject,
    },
  ]);
  assert.deepEqual(await replySendRow(harness, queued.sendId), {
    ambiguous_code: null,
    delivered_body_text: delivered,
    error_code: null,
    provider_email_id: `synthetic-email-of-${reply.externalEmailId}`,
    provider_thread_id: `synthetic-thread-of-${reply.externalEmailId}`,
    status: "sent",
  });

  // A duplicated delivery finds the send settled and never calls again.
  assert.deepEqual(await deliverSend(harness, queued.event, provider, claims), {
    outcome: "stale",
  });
  assert.equal(provider.requests.length, 1);
  assert.equal(claims[1]?.outcome, "stale");
}

/** An answer that may or may not have gone, and reconciliation's two passes. */
async function ambiguousReplySend(harness: Harness): Promise<void> {
  const story = await createStory(harness);
  const reply = await acceptedReply(
    harness,
    story,
    "Interested, though I am mid-process elsewhere.",
  );
  await makeThreadReplyable(harness, story, reply.conversationId);
  const queued = await queueSend(
    harness,
    story,
    reply.conversationId,
    "Understood. Shall we speak next week once you know more?",
  );
  const provider = new FakeSendingReplyPort("ambiguous");
  const claims: ClaimTriageReplySendPortResult[] = [];
  assert.deepEqual(await deliverSend(harness, queued.event, provider, claims), {
    code: "provider_timeout",
    outcome: "ambiguous",
  });
  assert.equal(claims[0]?.outcome, "claimed");
  const settled = await replySendRow(harness, queued.sendId);
  assert.equal(settled.status, "ambiguous");
  assert.equal(settled.ambiguous_code, "provider_timeout");
  assert.equal(settled.delivered_body_text, null);

  // Reconciliation, which the worker drives on its own clock: a pass five
  // minutes after the send, then a second fifteen minutes after the first.
  const store = createTriageReplySendRepository(executor(harness.worker));
  const ambiguousAt = await one<{ at: Date }>(
    harness.owner,
    `select ambiguous_at as at from app.triage_reply_sends where id=$1::uuid`,
    [queued.sendId],
  );
  const firstPassAt = new Date(ambiguousAt.at.getTime() + 6 * 60_000);
  const firstRunId = randomUUID();
  const firstPass = {
    now: firstPassAt,
    reconcileRunId: firstRunId,
    sendId: queued.sendId,
  };
  assert.deepEqual(
    await store.settleUnmatchedAmbiguousTriageReplySend(firstPass),
    { outcome: "pending_second_pass" },
  );
  // The same run again is the same pass, never a second one.
  assert.deepEqual(
    await store.settleUnmatchedAmbiguousTriageReplySend(firstPass),
    { outcome: "pending_second_pass" },
  );
  assert.deepEqual(
    await store.settleUnmatchedAmbiguousTriageReplySend({
      now: new Date(firstPassAt.getTime() + 16 * 60_000),
      reconcileRunId: randomUUID(),
      sendId: queued.sendId,
    }),
    { errorCode: "provider_lost_no_evidence", outcome: "failed" },
  );
  const lost = await replySendRow(harness, queued.sendId);
  assert.equal(lost.status, "failed");
  assert.equal(lost.error_code, "provider_lost_no_evidence");
}

/** The claim re-checks the mailbox; a refusal settles the send and calls nobody. */
async function refusedReplySend(harness: Harness): Promise<void> {
  const story = await createStory(harness);
  const reply = await acceptedReply(
    harness,
    story,
    "Keen to hear more about the team.",
  );
  await makeThreadReplyable(harness, story, reply.conversationId);
  const queued = await queueSend(
    harness,
    story,
    reply.conversationId,
    "It is six engineers, all on the payments platform.",
  );
  // The mailbox is retired while the send waits, as retiring a refused domain
  // leaves it.
  await harness.owner.query(
    `update app.sending_inboxes
       set warmup_status='retired', retired_at=now() where id=$1::uuid`,
    [story.fixture.inboxId],
  );
  const provider = new FakeSendingReplyPort("accepted");
  const claims: ClaimTriageReplySendPortResult[] = [];
  assert.deepEqual(await deliverSend(harness, queued.event, provider, claims), {
    code: "mailbox_unusable",
    outcome: "refused",
  });
  assert.deepEqual(claims, [{ code: "mailbox_unusable", outcome: "refused" }]);
  assert.deepEqual(provider.requests, []);
  const refused = await replySendRow(harness, queued.sendId);
  assert.equal(refused.status, "refused");
  assert.equal(refused.error_code, "mailbox_unusable");
}

export async function verifyTriagePhase2Acceptance(
  databaseUrl: string,
): Promise<void> {
  await runTriageAcceptanceStories(
    databaseUrl,
    "tri12",
    [
      [
        "Decline does not suppress and Not interested does",
        declineAndNotInterested,
      ],
      ["Submit drafts a note and holds the submission", submitAndHold],
      ["an unmatched reply linked by hand", unmatchedLinkedByHand],
      ["two Members acting on one thread", twoMembersConflict],
      [
        "a reply sent through the real reply-send repository",
        replySendThroughTheRealRepository,
      ],
    ],
    true,
  );
}
