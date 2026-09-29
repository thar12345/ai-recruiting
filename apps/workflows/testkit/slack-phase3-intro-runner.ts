import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { InngestTestEngine } from "@inngest/test";
import { Client } from "pg";

import { dispatchOutboxBatch } from "@provena/application";
import type { ClaimTriageReplySendPortResult } from "@provena/application";
import { providerFreeGithubCi } from "@provena/config/provider-free-test";
import { triageReplySendRequestedEventName } from "@provena/contracts";
import {
  createOperatorAlertRepository,
  createOutboxRepository,
  createProviderEffectRepository,
  createTriageReplySendRepository,
  providerIdempotencyFor,
} from "@provena/database";
import { FakeSendingReplyPort } from "@provena/testkit";

import { createSendTriageReply } from "../src/inngest/send-triage-reply.js";
import { createOutboxPublisher } from "../src/inngest/outbox-publisher.js";
import { executor, inngest } from "./verify-triage-phase1-acceptance.js";

type Input = Readonly<{
  sendId: string;
  ownerUrl: string;
  workerUrl: string;
}>;

type Result = Readonly<{
  firstOutcome: string;
  duplicateOutcome: string;
  isIntro: boolean;
  fakeRequests: number;
  providerEffects: number;
}>;

function assertDatabaseUrl(value: string, user: string): number {
  const url = new URL(value);
  const port = Number(url.port);
  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.hostname, "127.0.0.1");
  assert.ok(
    // 56172 belongs to the disposable phase-3 worker QA rig only.
    port === 56172 || (providerFreeGithubCi() && port === 54322),
    "Only the disposable private rig or CI database is admitted.",
  );
  assert.equal(url.username, user);
  assert.equal(url.pathname, "/postgres");
  assert.equal(url.hash, "");
  assert.ok(
    [...url.searchParams].every(
      ([key, option]) => key === "sslmode" && option === "disable",
    ),
  );
  return port;
}

function parseInput(raw: unknown): Input {
  assert.ok(raw && typeof raw === "object" && !Array.isArray(raw));
  const row = raw as Record<string, unknown>;
  assert.deepEqual(Object.keys(row).sort(), [
    "ownerUrl",
    "sendId",
    "workerUrl",
  ]);
  assert.ok(
    typeof row.sendId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
        row.sendId,
      ),
  );
  assert.equal(typeof row.ownerUrl, "string");
  assert.equal(typeof row.workerUrl, "string");
  const input = row as Input;
  const ownerPort = assertDatabaseUrl(input.ownerUrl, "postgres");
  assert.equal(
    assertDatabaseUrl(input.workerUrl, "provena_worker_login"),
    ownerPort,
  );
  return input;
}

/** Runs an exact queued synthetic intro through the registered worker and fake provider. */
export async function runSlackPhase3Intro(raw: unknown): Promise<Result> {
  const input = parseInput(raw);
  const owner = new Client({
    connectionString: input.ownerUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
  });
  const worker = new Client({
    connectionString: input.workerUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
  });
  try {
    await owner.connect();
    await worker.connect();
    await owner.query("set role provena_migrator");
    const send = await owner.query<{
      body_text: string;
      is_intro: boolean;
      status: string;
    }>(
      `select body_text,is_intro,status::text from app.triage_reply_sends where id=$1::uuid`,
      [input.sendId],
    );
    const queuedIntro = send.rows[0];
    assert.ok(queuedIntro?.body_text);
    assert.equal(queuedIntro.is_intro, true);
    assert.equal(queuedIntro.status, "queued");
    assert.equal(send.rows.length, 1);
    const outbox = await owner.query<{
      id: string;
      payload_json: Record<string, unknown>;
      status: string;
    }>(
      `select id,payload_json,status::text from app.outbox_events
       where event_type=$1 and payload_json->>'recordId'=$2
       order by created_at desc,id desc limit 1`,
      [triageReplySendRequestedEventName, input.sendId],
    );
    const target = outbox.rows[0];
    assert.ok(target && target.status === "pending");
    const published: { id: string; name: string; data: unknown }[] = [];
    await owner.query("begin");
    try {
      await owner.query("set local idle_in_transaction_session_timeout='30s'");
      await owner.query(
        `select id from app.outbox_events
         where event_type=$1 and id<>$2::uuid for update`,
        [triageReplySendRequestedEventName, target.id],
      );
      const batch = await dispatchOutboxBatch(
        {
          alerts: createOperatorAlertRepository(executor(worker)),
          dispatch: createOutboxRepository(executor(worker)),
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
          eventTypes: [triageReplySendRequestedEventName],
          leaseSeconds: 300,
          now: new Date(),
          workerId: "slack-phase3-provider-free",
        },
      );
      assert.equal(batch.outcomes.length, 1);
      assert.equal(batch.outcomes[0]?.outcome, "published");
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
    const event = published[0];
    assert.ok(event);
    assert.equal(event.name, triageReplySendRequestedEventName);
    assert.deepEqual(event.data, target.payload_json);

    const claims: ClaimTriageReplySendPortResult[] = [];
    const store = createTriageReplySendRepository(executor(worker));
    const fake = new FakeSendingReplyPort("accepted");
    const fn = createSendTriageReply(inngest(), {
      available: true,
      ports: {
        idempotency: providerIdempotencyFor(
          createProviderEffectRepository(executor(worker)),
        ),
        reply: fake,
        store: {
          ...store,
          claimTriageReplySend: async (command) => {
            const result = await store.claimTriageReplySend(command);
            claims.push(result);
            return result;
          },
        },
      },
    });
    const delivery = { name: event.name, data: event.data };
    const first = await new InngestTestEngine({ function: fn }).execute({
      events: [delivery],
    });
    assert.equal(first.error, undefined);
    assert.deepEqual(first.result, { outcome: "sent", replayed: false });
    assert.equal(fake.requests.length, 1);
    assert.equal(fake.requests[0]?.bodyText, queuedIntro.body_text);
    assert.equal(claims[0]?.outcome, "claimed");
    assert.equal(
      claims[0]?.outcome === "claimed" && claims[0].claim.isIntro,
      true,
    );

    const duplicate = await new InngestTestEngine({ function: fn }).execute({
      events: [delivery],
    });
    assert.equal(duplicate.error, undefined);
    assert.deepEqual(duplicate.result, { outcome: "stale" });
    assert.equal(claims[1]?.outcome, "stale");
    assert.equal(claims.length, 2);
    assert.equal(fake.requests.length, 1);
    const effects = await owner.query<{ count: string }>(
      `select count(*)::text from app.idempotency_records
       where scope='provider_effect:instantly'
         and idempotency_key='v1|instantly_email_reply|' || $1::uuid::text`,
      [input.sendId],
    );
    assert.equal(effects.rows[0]?.count, "1");
    return {
      firstOutcome: "sent",
      duplicateOutcome: "stale",
      isIntro: true,
      fakeRequests: fake.requests.length,
      providerEffects: 1,
    };
  } finally {
    await Promise.allSettled([owner.end(), worker.end()]);
  }
}
