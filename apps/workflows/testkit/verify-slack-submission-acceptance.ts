import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { InngestTestEngine } from "@inngest/test";
import {
  createFakeSlackPort,
  type SlackSubmissionPorts,
} from "@provena/application";
import {
  messageDraftGenerateRequestedEventName,
  submissionDeliveryRequestedEventName,
} from "@provena/contracts";
import { FakeMessageDrafter } from "@provena/testkit";
import {
  createProviderEffectRepository,
  createSlackChannelRepository,
  createSlackChannelWebRepository,
  createSlackSubmissionRepository,
  createTriageDecisionRepository,
  createTriageDraftRepository,
  providerIdempotencyFor,
} from "@provena/database";
import { createGenerateMessageDraft } from "../src/inngest/generate-message-draft.js";
import { createPostSubmissionCard } from "../src/inngest/post-submission-card.js";
import { slackSubmissionComposer } from "../src/lib/slack-submission.js";
import {
  createStory,
  dispatch,
  executor,
  inngest,
  one,
  runTriageAcceptanceStories,
  type Harness,
} from "./verify-triage-phase1-acceptance.js";
import {
  acceptedReply,
  lockVersion,
  seedSubmissionInputs,
} from "./verify-triage-phase2-acceptance.js";

/** Protected Submit → generic outbox → registered worker → real worker SQL, with an injected Slack. */
async function duplicateSubmissionDelivery(harness: Harness): Promise<void> {
  const story = await createStory(harness);
  const reply = await acceptedReply(
    harness,
    story,
    "Yes please, and I asked about the team's build system.",
  );
  await seedSubmissionInputs(
    harness,
    story,
    `slk07-${story.fixture.personId.slice(0, 8)}`,
  );
  const channelStore = createSlackChannelRepository(executor(harness.worker));
  await channelStore.recordSlackConnectionProbe({
    status: "connected",
    errorCode: null,
    teamId: "T0SLK07",
    enterpriseId: null,
    botUserId: "U0SLK07BOT",
    teamName: "Synthetic Slack",
    appId: null,
  });
  const channels = createSlackChannelWebRepository(
    executor(harness.web),
    () => new Error("slack_acceptance_channel_repository_failed"),
  );
  const channelName = `slk07-${randomUUID()}`;
  const request = await channels.requestSlackChannel({
    ...story.actor,
    companyId: story.fixture.companyId,
    channelName,
    inviteEmail: "synthetic-client@example.invalid",
    replacesChannelId: null,
    idempotencyKey: randomUUID(),
    correlationId: randomUUID(),
  });
  assert.equal(request.outcome, "requested");
  if (request.outcome !== "requested") return;
  const created = await channelStore.settleSlackChannelRequest({
    requestId: request.requestId,
    outcome: "created",
    channelExternalId: `C${randomUUID().replaceAll("-", "").slice(0, 25).toUpperCase()}`,
    channelName,
    inviteId: "I0SLK07",
    correlationId: randomUUID(),
  });
  assert.ok(created.slackChannelId);
  await channelStore.recordSlackChannelObservation({
    channelId: created.slackChannelId,
    observed: "healthy",
    healthReason: null,
    remoteTeamIds: ["T0SLK07CLIENT"],
    correlationId: randomUUID(),
  });
  const draftStore = createTriageDraftRepository(executor(harness.web));
  const requested = await draftStore.requestMessageDraft({
    actor: story.actor,
    conversationId: reply.conversationId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    draftKind: "submission_note",
    previousDraftId: null,
    complaint: null,
  });
  assert.equal(requested.outcome, "created");
  if (requested.outcome !== "created") return;
  const draftEvents = await dispatch(harness, [
    messageDraftGenerateRequestedEventName,
  ]);
  const draftEvent = draftEvents.find(
    (event) =>
      typeof event.data === "object" &&
      event.data !== null &&
      "recordId" in event.data &&
      event.data.recordId === requested.jobId,
  );
  assert.ok(draftEvent);
  const drafter = new FakeMessageDrafter("success");
  const generate = createGenerateMessageDraft(
    inngest(),
    createTriageDraftRepository(executor(harness.worker)),
    drafter,
  );
  for (let delivery = 0; delivery < 2; delivery += 1) {
    const generated: Awaited<ReturnType<InngestTestEngine["execute"]>> =
      await new InngestTestEngine({
        function: generate,
      }).execute({
        events: [{ data: draftEvent.data, name: draftEvent.name }],
      });
    assert.equal(generated.error, undefined);
  }
  assert.equal(drafter.requests.length, 1);
  const draftState = await draftStore.loadMessageDraftState({
    actor: story.actor,
    conversationId: reply.conversationId,
    draftKind: "submission_note",
  });
  assert.equal(draftState.outcome, "loaded");
  if (draftState.outcome !== "loaded" || draftState.draft === null)
    assert.fail("Generated note unavailable");
  assert.equal(draftState.draft.status, "suggested");
  const note = draftState.draft.text;
  const submitted = await createTriageDecisionRepository(
    executor(harness.web),
  ).submitFromTriage({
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
    sourceDraftId: draftState.draft.draftId,
  });
  assert.equal(submitted.outcome, "submitted");
  if (submitted.outcome !== "submitted") return;
  const events = await dispatch(harness, [
    submissionDeliveryRequestedEventName,
  ]);
  const delivery = events.find(
    (event) =>
      typeof event.data === "object" &&
      event.data !== null &&
      "recordId" in event.data &&
      event.data.recordId === submitted.submissionId,
  );
  assert.ok(delivery);
  const slack = createFakeSlackPort();
  const ports: SlackSubmissionPorts = {
    store: createSlackSubmissionRepository(
      executor(harness.worker),
      () => new Error("Slack submission acceptance persistence failed"),
    ),
    idempotency: providerIdempotencyFor(
      createProviderEffectRepository(executor(harness.worker)),
    ),
    slack,
    composer: slackSubmissionComposer,
    signingSecret: "synthetic-slack-action-secret",
    enabled: true,
    now: () => new Date(),
    claimToken: randomUUID,
    observeFailure: async () => undefined,
  };
  const worker = createPostSubmissionCard(inngest(), ports);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const completed: { error?: unknown; result?: unknown } =
      await new InngestTestEngine({ function: worker }).execute({
        events: [{ data: delivery.data, name: delivery.name }],
      });
    assert.equal(completed.error, undefined);
    assert.ok(!JSON.stringify(completed.result).includes("Synthetic"));
    if (attempt === 0) {
      await harness.owner.query(
        `insert into app.person_profile_snapshots(
          id,person_id,profile_schema_version,full_name,current_headline,
          profile_json,content_checksum,observed_at)
         select $1::uuid,person_id,profile_schema_version,full_name,
          'Newer synthetic headline must not rewrite an existing card',
          profile_json,$2,now()+interval '1 minute'
         from app.person_profile_snapshots where person_id=$3::uuid
         order by observed_at desc,id desc limit 1`,
        [
          randomUUID(),
          randomUUID().replaceAll("-", "").repeat(2),
          story.fixture.personId,
        ],
      );
    }
  }
  const posted = await one<{
    status: string;
    posted: boolean;
    transcript_posted: boolean;
    state: string;
    messages: number;
  }>(
    harness.owner,
    `select s.status::text, s.posted_at is not null as posted, s.transcript_posted_at is not null as transcript_posted,
      e.to_state::text as state, (select count(*)::int4 from app.messages m where m.conversation_id=s.slack_conversation_id) as messages
     from app.submissions s join app.candidacies c on c.id=s.candidacy_id join app.candidate_state_events e on e.id=c.current_state_event_id where s.id=$1::uuid`,
    [submitted.submissionId],
  );
  assert.equal(posted.status, "pending");
  assert.equal(posted.posted, true);
  assert.equal(posted.transcript_posted, true);
  assert.equal(posted.state, "submitted");
  const calls = slack.calls.filter((call) => call.method === "postMessage");
  assert.equal(calls.length, 2);
  const card = JSON.stringify(calls[0]?.input);
  assert.ok(card.includes("Leads platform work today at a payments company"));
  assert.ok(card.includes(note));
  assert.ok(!card.includes("Newer synthetic headline"));
  const frozen = await one<{ headline: string }>(
    harness.owner,
    "select delivery_snapshot_json->>'headline' as headline from app.submissions where id=$1::uuid",
    [submitted.submissionId],
  );
  assert.equal(
    frozen.headline,
    "Leads platform work today at a payments company",
  );
  assert.equal(posted.messages, 1);
}

export async function verifySlackSubmissionAcceptance(
  databaseUrl: string,
): Promise<void> {
  await runTriageAcceptanceStories(databaseUrl, "slk07", [
    [
      "duplicate submission delivery posts one card and transcript",
      duplicateSubmissionDelivery,
    ],
  ]);
}
