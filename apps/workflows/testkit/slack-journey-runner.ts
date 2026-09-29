import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { InngestTestEngine } from "@inngest/test";
import { Client, types as pgTypes } from "pg";
import { providerFreeGithubCi } from "@provena/config/provider-free-test";
import {
  dispatchOutboxBatch,
  probeSlackConnection,
  type SlackSubmissionPorts,
} from "@provena/application";
import {
  createOperatorAlertRepository,
  createOutboxRepository,
  createProviderEffectRepository,
  createSlackClientThreadRepository,
  createSlackChannelRepository,
  createSlackSubmissionRepository,
  providerIdempotencyFor,
} from "@provena/database";
import { createProvisionSlackChannel } from "../src/inngest/provision-slack-channel.js";
import { createCheckSlackChannels } from "../src/inngest/check-slack-channels.js";
import { createPostSubmissionCard } from "../src/inngest/post-submission-card.js";
import { createUpdateSubmissionCard } from "../src/inngest/update-submission-card.js";
import { createOutboxPublisher } from "../src/inngest/outbox-publisher.js";
import { slackSubmissionComposer } from "../src/lib/slack-submission.js";
import { createSlackThreadRuntime } from "../src/lib/slack-threads.js";
import { executor, inngest } from "./verify-triage-phase1-acceptance.js";
import { slackJourneyFake } from "./slack-journey-fake.js";

const commands = [
  "probe",
  "provision",
  "check",
  "deliver",
  "duplicate",
  "gate_off",
  "fail",
  "withdraw",
  "update_card",
  "inspect",
] as const;
export type SlackJourneyInput = Readonly<{
  command: (typeof commands)[number];
  companyId: string;
  conversationId: string;
  ownerUrl: string;
  workerUrl: string;
}>;
function parseInput(raw: unknown): SlackJourneyInput {
  assert.ok(typeof raw === "object" && raw !== null && !Array.isArray(raw));
  const row = raw as Record<string, unknown>;
  assert.deepEqual(
    Object.keys(row).sort(),
    ["command", "companyId", "conversationId", "ownerUrl", "workerUrl"].sort(),
  );
  assert.ok(
    typeof row.command === "string" &&
      commands.some((value) => value === row.command),
  );
  for (const key of ["companyId", "conversationId"] as const)
    assert.ok(
      typeof row[key] === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
          row[key],
        ),
    );
  assert.ok(
    typeof row.ownerUrl === "string" && typeof row.workerUrl === "string",
  );
  return row as SlackJourneyInput;
}
export type SlackJourneyResult = Readonly<{
  status: string | null;
  holdReason: string | null;
  submissionId: string | null;
  channelStatus: string | null;
  cardTs: string | null;
  transcriptPosted: boolean;
  cardUpdated: boolean;
  cardUrl: string | null;
  failureTasks: number;
  postCalls: number;
  updateCalls: number;
  rootPosts: number;
  transcriptPosts: number;
  withdrawalNotices: number;
  noLinkedin: boolean;
  safeStepResults: boolean;
}>;
export function assertJourneyDatabaseUrl(
  value: string,
  worker: boolean,
  githubCi = providerFreeGithubCi(),
): void {
  const url = new URL(value);
  assert.equal(url.protocol, "postgresql:");
  assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
  assert.ok(url.port === "55922" || (githubCi && url.port === "54322"));
  assert.equal(url.username, worker ? "provena_worker_login" : "postgres");
  assert.equal(url.pathname, "/postgres");
  assert.equal(url.hash, "");
  assert.ok(
    [...url.searchParams].every(
      ([key, value]) => key === "sslmode" && value === "disable",
    ),
  );
}

/** A test-only entry run under react-server; it never instantiates a network provider. */
export async function runSlackJourney(
  raw: unknown,
): Promise<SlackJourneyResult> {
  const input = parseInput(raw);
  assertJourneyDatabaseUrl(input.ownerUrl, false);
  assertJourneyDatabaseUrl(input.workerUrl, true);
  const client = (connectionString: string) =>
    new Client({
      connectionString,
      connectionTimeoutMillis: 10_000,
      query_timeout: 20_000,
      types: {
        getTypeParser: (oid, format) =>
          oid === 20
            ? (value: string) => BigInt(value)
            : pgTypes.getTypeParser(oid, format),
      },
    });
  const owner = client(input.ownerUrl);
  const worker = client(input.workerUrl);
  try {
    await owner.connect();
    await worker.connect();
    await owner.query("set role provena_migrator");
    const channels = createSlackChannelRepository(executor(worker));
    const effects = createProviderEffectRepository(executor(worker));
    const alerts = createOperatorAlertRepository(executor(worker));
    const outbox = createOutboxRepository(executor(worker));
    const store = createSlackSubmissionRepository(
      executor(worker),
      () => new Error("slack_journey_store_failed"),
    );
    const threadStore = createSlackClientThreadRepository(
      executor(worker),
      () => new Error("slack_journey_thread_store_failed"),
    );
    const fake = slackJourneyFake(input.command === "fail");
    const clock = () => new Date();
    const ports: SlackSubmissionPorts = {
      store,
      slack: fake.port,
      idempotency: providerIdempotencyFor(effects),
      composer: slackSubmissionComposer,
      signingSecret: "synthetic-journey-action-key",
      enabled: input.command !== "gate_off",
      now: clock,
      claimToken: randomUUID,
      observeFailure: async () => undefined,
    };
    const app = inngest();
    let safeStepResults = true;
    async function execute(
      fn:
        | ReturnType<typeof createPostSubmissionCard>
        | ReturnType<typeof createUpdateSubmissionCard>
        | ReturnType<typeof createProvisionSlackChannel>
        | ReturnType<typeof createCheckSlackChannels>,
      event: { name: string; data: Record<string, unknown> },
      allowRetry = false,
    ) {
      const completed: { error?: unknown; result?: unknown } =
        await new InngestTestEngine({ function: fn }).execute({
          events: [event],
        });
      if (!allowRetry) assert.equal(completed.error, undefined);
      const encoded = JSON.stringify(completed.result ?? {});
      safeStepResults &&=
        !encoded.includes("Synthetic") && !encoded.includes("@example");
    }
    const events = {
      provision: "provena/slack-channel.provision.requested.v1",
      check: "provena/slack-channel.check.requested.v1",
      deliver: "provena/submission.delivery.requested.v1",
      withdraw: "provena/submission.card.update.requested.v1",
    };
    async function event(name: string) {
      const rows = await owner.query<{
        id: string;
        status: string;
        payload_json: Record<string, unknown>;
      }>(
        `select event.id,event.status,event.payload_json from app.outbox_events event
         where event.event_type=$1 and event.payload_json->>'companyId'=$2
           and ($3::boolean or event.aggregate_id = (
             select submission.id from app.submissions submission
             join app.messages source on source.id=submission.submitted_from_reply_message_id
             where source.conversation_id=$4::uuid
             order by submission.attempt_number desc limit 1
           )) order by event.created_at desc,event.id desc limit 1`,
        [
          name,
          input.companyId,
          name === events.provision,
          input.conversationId,
        ],
      );
      const target = rows.rows[0];
      assert.ok(target);
      // Duplicate commands deliberately replay only this exact published envelope.
      if (target.status === "succeeded")
        return { name, data: target.payload_json };
      assert.equal(target.status, "pending");
      const published: { id: string; name: string; data: unknown }[] = [];
      await owner.query("begin");
      try {
        await owner.query(
          "set local idle_in_transaction_session_timeout='30s'",
        );
        // Serialized suite: other fixtures retain their intent. The real claim's
        // SKIP LOCKED excludes their rows without mutating or acknowledging them.
        await owner.query(
          "select id from app.outbox_events where event_type=$1 and id<>$2::uuid for update",
          [name, target.id],
        );
        const batch = await dispatchOutboxBatch(
          {
            alerts,
            dispatch: outbox,
            publisher: createOutboxPublisher({
              send: async (item) => {
                assert.equal(item.id, target.id);
                published.push(item);
                return { ids: [item.id] };
              },
            }),
          },
          {
            batchSize: 1,
            claimToken: randomUUID(),
            eventTypes: [name],
            leaseSeconds: 300,
            now: new Date(),
            workerId: "slack-browser-journey",
          },
        );
        assert.equal(batch.outcomes.length, 1);
        assert.equal(batch.outcomes[0]?.outcome, "published");
        assert.deepEqual(
          published.map((item) => item.id),
          [target.id],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback");
        throw error;
      }
      const item = published[0];
      assert.ok(item);
      assert.equal(item.name, name);
      assert.deepEqual(item.data, target.payload_json);
      return { name: item.name, data: item.data as Record<string, unknown> };
    }

    if (input.command === "probe") {
      await probeSlackConnection(
        {
          slack: fake.port,
          store: channels,
          telemetry: { record: () => undefined },
        },
        randomUUID(),
      );
    } else if (input.command === "provision") {
      await execute(
        createProvisionSlackChannel(
          app,
          { ...channels, ...effects, ...alerts },
          fake.port,
          {
            now: () => new Date(),
            coreMemberUserIds: ["U0FAKE0001", "U0FAKE0002", "U0FAKE0003"],
          },
        ),
        await event(events.provision),
      );
    } else if (input.command === "check") {
      const target = await owner.query<{ id: string }>(
        "select id from app.slack_channels where company_id=$1::uuid and retired_at is null",
        [input.companyId],
      );
      assert.ok(target.rows[0]);
      await execute(
        createCheckSlackChannels(
          app,
          {
            ...channels,
            listSlackChannelsToCheck: async () =>
              (await channels.listSlackChannelsToCheck()).filter(
                (row) => row.channelId === target.rows[0]?.id,
              ),
          },
          fake.port,
        ),
        { name: "inngest/scheduled.timer", data: {} },
      );
    } else if (
      input.command === "withdraw" ||
      input.command === "update_card"
    ) {
      await execute(
        createUpdateSubmissionCard(
          app,
          ports,
          createSlackThreadRuntime(ports, { ...store, ...threadStore }),
        ),
        await event(events.withdraw),
      );
    } else if (
      ["deliver", "duplicate", "gate_off", "fail"].includes(input.command)
    ) {
      const intent = await event(events.deliver);
      const fn = createPostSubmissionCard(app, ports);
      const attempts =
        input.command === "fail" ? 5 : input.command === "duplicate" ? 2 : 1;
      for (let i = 0; i < attempts; i++)
        await execute(fn, intent, input.command === "fail");
    }
    const rows = await owner.query<{
      status: string;
      hold_reason: string | null;
      submission_id: string;
      card_ts: string | null;
      transcript_posted: boolean;
      card_updated: boolean;
      card_url: string | null;
      failure_tasks: number;
    }>(
      `select s.status::text,s.delivery_hold_reason as hold_reason,s.id as submission_id,s.slack_message_external_id as card_ts,s.transcript_posted_at is not null as transcript_posted,case when s.status in ('approved','passed') then s.decision_card_updated_at is not null else s.card_updated_at is not null end as card_updated,s.card_permalink as card_url,(select count(*)::int from app.operator_tasks t where t.submission_id=s.id and t.type='submission_delivery_failed' and t.status='open') as failure_tasks from app.submissions s join app.messages m on m.id=s.submitted_from_reply_message_id where m.conversation_id=$1::uuid order by s.attempt_number desc limit 1`,
      [input.conversationId],
    );
    const state = rows.rows[0];
    const channel = await owner.query<{ status: string }>(
      "select status::text from app.slack_channels where company_id=$1::uuid and retired_at is null",
      [input.companyId],
    );
    const posts = fake.calls.filter((call) => call.method === "postMessage");
    const messages = posts.map(
      (call) =>
        call.input as { text: string; metadata?: { eventType: string } },
    );
    return {
      status: state?.status ?? null,
      holdReason: state?.hold_reason ?? null,
      submissionId: state?.submission_id ?? null,
      channelStatus: channel.rows[0]?.status ?? null,
      cardTs: state?.card_ts ?? null,
      transcriptPosted: state?.transcript_posted ?? false,
      cardUpdated: state?.card_updated ?? false,
      cardUrl: state?.card_url ?? null,
      failureTasks: state?.failure_tasks ?? 0,
      postCalls: posts.length,
      updateCalls: fake.calls.filter((call) => call.method === "updateMessage")
        .length,
      rootPosts: messages.filter(
        (m) => m.metadata?.eventType === "provena_submission",
      ).length,
      transcriptPosts: messages.filter(
        (m) => m.metadata?.eventType === "provena_submission_transcript",
      ).length,
      withdrawalNotices: messages.filter(
        (m) => m.metadata?.eventType === "provena_submission_withdrawn",
      ).length,
      noLinkedin: JSON.stringify(posts).includes("No LinkedIn on file"),
      safeStepResults,
    };
  } finally {
    await worker.end().catch(() => undefined);
    await owner.end().catch(() => undefined);
  }
}
