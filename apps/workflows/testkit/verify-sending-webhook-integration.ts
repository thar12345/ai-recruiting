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
import { createInstantlyWebhookHandler } from "../src/app/api/webhooks/instantly/[connectionPublicId]/route.js";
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
  let connected = false;
  let transactionOpen = false;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    await owner.connect();
    connected = true;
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
       values($1::uuid,'instantly','workspace',$1::text,
         'M12 webhook integration','connected',now(),'{}','{}',$2::uuid)`,
      [connectionId, publicId],
    );
    await owner.query("set local role provena_worker");

    const repository = createSendingWebhookRepository(executor(owner));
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
    await owner.query("set local role provena_worker");

    const database = {
      ...repository,
      raise: async () => {
        throw new Error("unexpected_operator_alert");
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
      retried: 0,
      unknown: 1,
      unmatched: 0,
    });
    assert.equal(telemetry.length, 1);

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
    await owner.query("rollback");
    transactionOpen = false;
  } finally {
    if (connected && transactionOpen)
      await owner.query("rollback").catch(() => undefined);
    if (connected) await owner.end();
    prepared.session.dispose();
  }
}
