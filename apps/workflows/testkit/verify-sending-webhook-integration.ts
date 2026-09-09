import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import {
  createSendingWebhookRepository,
  type SendingWebhookQueryExecutor,
} from "@provena/database";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import { createInstantlyWebhookHandler } from "../src/app/api/webhooks/instantly/[connectionPublicId]/handler.js";
import {
  createProcessWebhookInbox,
  type ProcessWebhookInboxDatabase,
} from "../src/inngest/process-webhook-inbox.js";

const failureMessage =
  "The local sending-webhook workflow integration check failed.";

function fail(): never {
  throw new Error(failureMessage);
}

function inngest(): Inngest {
  return new Inngest({
    id: "sending-webhook-runtime-proof",
    isDev: true,
    fetch: async () => {
      throw new Error("sending_webhook_test_network_forbidden");
    },
  });
}

function executor(client: Client): SendingWebhookQueryExecutor {
  return async (strings, ...values) => {
    let text = strings[0] ?? "";
    for (let index = 0; index < values.length; index += 1) {
      text += "$" + String(index + 1) + (strings[index + 1] ?? "");
    }
    const result = await client.query(text, values as unknown[]);
    return result.rows;
  };
}

async function verifyConcurrentConversationBinding(
  connectionId: string,
): Promise<void> {
  const firstConversationId = randomUUID();
  const secondConversationId = randomUUID();
  const threadId = "concurrent-thread-" + randomUUID();
  const owner = new Client({
    application_name: "provena_sending_thread_race_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const first = new Client({
    application_name: "provena_sending_thread_race_first",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const second = new Client({
    application_name: "provena_sending_thread_race_second",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let ownerConnected = false;
  let firstConnected = false;
  let secondConnected = false;
  try {
    await owner.connect();
    ownerConnected = true;
    await first.connect();
    firstConnected = true;
    await second.connect();
    secondConnected = true;
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.conversations(
         id,channel,provider_connection_id,status)
       values($1::uuid,'email',$3::uuid,'unmatched'),
         ($2::uuid,'email',$3::uuid,'unmatched')`,
      [firstConversationId, secondConversationId, connectionId],
    );
    await owner.query("commit");

    const bind = async (client: Client, conversationId: string) => {
      await client.query("begin");
      try {
        const result = await client.query<{ outcome: string }>(
          `select outcome from private.bind_sending_conversation_thread(
             $1::uuid,$2::text,$3::uuid)`,
          [conversationId, threadId, connectionId],
        );
        await client.query("commit");
        return result.rows[0]?.outcome;
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      }
    };
    const outcomes = await Promise.all([
      bind(first, firstConversationId),
      bind(second, secondConversationId),
    ]);
    assert.deepEqual(outcomes.toSorted(), ["bound", "merged"]);
    const canonical = await owner.query<{ count: string }>(
      `select count(*)::text as count from app.conversations
       where id=any($1::uuid[]) and external_thread_id=$2::text`,
      [[firstConversationId, secondConversationId], threadId],
    );
    assert.equal(canonical.rows[0]?.count, "1");
  } finally {
    if (firstConnected) await first.query("rollback").catch(() => undefined);
    if (secondConnected) await second.query("rollback").catch(() => undefined);
    if (ownerConnected) {
      await owner.query("rollback").catch(() => undefined);
      await owner.query("begin");
      try {
        await owner.query("set local session_replication_role='replica'");
        await owner.query("set local role provena_migrator");
        await owner.query(
          "delete from app.conversations where id=any($1::uuid[])",
          [[firstConversationId, secondConversationId]],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
    }
    if (firstConnected) await first.end();
    if (secondConnected) await second.end();
    if (ownerConnected) await owner.end();
  }
}

export async function verifySendingWebhookIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) fail();
  const connectionId = randomUUID();
  const publicId = randomUUID();
  const correlationId = randomUUID();
  const secret = "local-webhook-" + randomUUID();
  const owner = new Client({
    application_name: "provena_sending_webhook_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const worker = new Client({
    application_name: "provena_sending_webhook_integration_worker",
    connectionString: localWorkerDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let connected = false;
  let workerConnected = false;
  let transactionOpen = false;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    await owner.connect();
    connected = true;
    await worker.connect();
    workerConnected = true;
    await owner.query("begin");
    transactionOpen = true;
    await owner.query("set constraints all deferred");
    await owner.query("set local role provena_migrator");
    const pending = await owner.query<{ count: string }>(
      "select count(*)::text as count from app.webhook_inbox where status in ('pending','processing')",
    );
    if (pending.rows[0]?.count !== "0") fail();
    await owner.query(
      `insert into app.provider_connections(
         id,provider,scope_type,scope_key,display_name,status,connected_at,
         config_json,capabilities_json,public_id)
       values($1::uuid,'instantly','global','global',
         'M12 webhook integration','connected',now(),'{}','{}',$2::uuid)`,
      [connectionId, publicId],
    );
    await owner.query("commit");
    transactionOpen = false;

    const repository = createSendingWebhookRepository(executor(worker));
    const handler = createInstantlyWebhookHandler({
      createStore: () => ({
        ...repository,
        close: async () => undefined,
      }),
      loadConfig: () =>
        ({
          instantlyWebhookSecret: secret,
          workerDatabaseUrl: "postgresql://unused.invalid/provena",
        }) as never,
      now: () => new Date("2026-09-09T12:00:01Z"),
      randomId: () => correlationId,
    });
    const response = await handler(
      new Request("http://127.0.0.1/webhook", {
        body: JSON.stringify({
          event_type: "future_provider_event",
          timestamp: "2026-09-09T12:00:00Z",
          workspace: "m12-workspace",
        }),
        headers: { Authorization: "Bearer " + secret },
        method: "POST",
      }),
      publicId,
    );
    assert.equal(response.status, 202);

    await owner.query("begin");
    transactionOpen = true;
    await owner.query("set local role provena_migrator");
    const accepted = await owner.query<{
      data: Record<string, unknown>;
      inbox_id: string;
      outbox_count: number;
    }>(
      `select inbox.id::text as inbox_id,event.payload_json as data,
         count(*) over()::integer as outbox_count
       from app.webhook_inbox as inbox
       join app.outbox_events as event
         on event.aggregate_type='webhook_inbox' and event.aggregate_id=inbox.id
       where inbox.provider_connection_id=$1::uuid
         and inbox.correlation_id=$2::uuid`,
      [connectionId, correlationId],
    );
    assert.equal(accepted.rows.length, 1);
    assert.equal(accepted.rows[0]?.outbox_count, 1);
    await owner.query("commit");
    transactionOpen = false;

    const database = {
      ...repository,
      acknowledge: async () => {
        throw new Error("unexpected_reply_handoff_acknowledgement");
      },
      bindConversationThread: async () => {
        throw new Error("unexpected_reply_thread_binding");
      },
      claimDue: async () => {
        throw new Error("unexpected_reply_handoff_claim");
      },
      ensureConversation: async () => {
        throw new Error("unexpected_reply_conversation");
      },
      invalidateContactMethodForBounce: async () => ({
        outcome: "unavailable" as const,
      }),
      raise: async () => {
        throw new Error("unexpected_operator_alert");
      },
      recordReply: async () => {
        throw new Error("unexpected_reply_record");
      },
      recordUnattributedInbound: async () => {
        throw new Error("unexpected_unattributed_reply");
      },
      settle: async () => {
        throw new Error("unexpected_reply_handoff_settlement");
      },
    } as ProcessWebhookInboxDatabase;
    const telemetry: Readonly<Record<string, unknown>>[] = [];
    const result = await new InngestTestEngine({
      function: createProcessWebhookInbox(
        inngest(),
        database,
        {
          claimToken: () => randomUUID(),
          now: () => new Date("2026-09-09T12:00:02Z"),
        },
        { record: (fields) => telemetry.push(fields) },
      ),
    }).execute({
      events: [
        {
          data: accepted.rows[0]!.data,
          name: "provena/webhook.process.requested.v1",
        },
      ],
    });
    assert.equal(result.error, undefined);
    assert.deepEqual(result.result, {
      applied: 0,
      claimLost: 0,
      deadLettered: 0,
      informational: 0,
      pendingConsumer: 0,
      retried: 0,
      unknown: 1,
      unmatched: 0,
    });
    assert.equal(telemetry.length, 1);

    await owner.query("begin");
    transactionOpen = true;
    await owner.query("set local role provena_migrator");
    const final = await owner.query<{
      application_state: string;
      inbox_status: string;
      kind: string;
      outcome_code: string;
      workspace_id: string;
    }>(
      `select inbox.status::text as inbox_status,inbox.outcome_code,
         observation.kind,observation.application_state,
         connection.config_json->>'workspace_id' as workspace_id
       from app.webhook_inbox as inbox
       join app.sending_observations as observation
         on observation.webhook_inbox_id=inbox.id
       join app.provider_connections as connection
         on connection.id=inbox.provider_connection_id
       where inbox.id=$1::uuid`,
      [accepted.rows[0]!.inbox_id],
    );
    assert.deepEqual(final.rows, [
      {
        application_state: "not_applicable",
        inbox_status: "succeeded",
        kind: "unknown_event",
        outcome_code: "unknown_event",
        workspace_id: "m12-workspace",
      },
    ]);
    await owner.query("commit");
    transactionOpen = false;
    await verifyConcurrentConversationBinding(connectionId);
  } finally {
    if (connected && transactionOpen)
      await owner.query("rollback").catch(() => undefined);
    if (connected) {
      await owner.query("begin");
      try {
        await owner.query("set local session_replication_role='replica'");
        await owner.query("set local role provena_migrator");
        await owner.query(
          `delete from app.operator_tasks
           where webhook_inbox_id in (
             select id from app.webhook_inbox where provider_connection_id=$1::uuid
           )`,
          [connectionId],
        );
        await owner.query(
          "delete from app.sending_observations where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          `delete from app.outbox_events where aggregate_type='webhook_inbox'
           and aggregate_id in (
             select id from app.webhook_inbox where provider_connection_id=$1::uuid
           )`,
          [connectionId],
        );
        await owner.query(
          "delete from app.webhook_inbox where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          "delete from app.webhook_dedupe_keys where provider_connection_id=$1::uuid",
          [connectionId],
        );
        await owner.query(
          "delete from app.provider_connections where id=$1::uuid",
          [connectionId],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
    }
    if (workerConnected) await worker.end();
    if (connected) await owner.end();
    prepared.session.dispose();
  }
}
