import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { Client } from "pg";

const portArg = process.argv.find((value) =>
  value.startsWith("--database-port="),
);
const port = Number(portArg?.slice("--database-port=".length));
if (
  !Number.isInteger(port) ||
  port < 54_000 ||
  !process.argv.includes("--confirm-disposable-local")
) {
  throw new Error(
    "Use a disposable localhost database port with --confirm-disposable-local.",
  );
}

function client(name: string): Client {
  return new Client({
    application_name: name,
    connectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`,
    connectionTimeoutMillis: 5_000,
    query_timeout: 10_000,
  });
}

async function main(): Promise<void> {
  const owner = client("snd14-recovery-owner");
  const workerA = client("snd14-recovery-a");
  const workerB = client("snd14-recovery-b");
  const connectionId = randomUUID();
  const authUserId = randomUUID();
  const memberId = randomUUID();
  const correlationId = randomUUID();
  const messageIds = [randomUUID(), randomUUID()];

  await Promise.all([owner.connect(), workerA.connect(), workerB.connect()]);
  try {
    await owner.query(
      "grant provena_worker to postgres with inherit false, set true",
    );
    await owner.query("begin");
    await owner.query("set constraints all deferred");
    await owner.query("insert into auth.users(id) values($1)", [authUserId]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members(id,auth_user_id,email,display_name)
     values($1,$2,$3,'SND14 concurrency')`,
      [memberId, authUserId, `snd14-${memberId}@example.test`],
    );
    await owner.query(
      `insert into app.provider_connections(id,provider,scope_type,scope_key,
      display_name,status,connected_at,config_json,capabilities_json,
      created_by_member_id)
     values($1,'instantly','workspace',$2,'SND14 concurrency','connected',now(),
       '{}','{}',$3)`,
      [connectionId, `snd14-${connectionId}`, memberId],
    );
    for (const messageId of messageIds) {
      const conversationId = randomUUID();
      const outboxId = randomUUID();
      await owner.query(
        `insert into app.conversations(id,channel,provider_connection_id,status)
       values($1,'email',$2,'unmatched')`,
        [conversationId, connectionId],
      );
      await owner.query(
        `insert into app.messages(id,conversation_id,channel,direction,
        sender_actor_kind,body_text,provider_connection_id,delivery_status,occurred_at)
       values($1,$2,'email','inbound','system','synthetic',$3,'delivered',now())`,
        [messageId, conversationId, connectionId],
      );
      await owner.query(
        `insert into app.replies(message_id,match_status,triage_status,received_at,
        last_activity_at,address_differs)
       values($1,'unmatched','unread',now(),now(),false)`,
        [messageId],
      );
      await owner.query(
        `insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,
        payload_schema_version,idempotency_key,correlation_id,status,published_at)
       values($1,'reply',$2,'provena/reply.classify.requested.v1',
         jsonb_build_object('schemaVersion',1,'correlationId',$4::uuid,
           'causationId',null,'outboxEventId',$1::uuid,'dispatchGeneration',1,
           'companyId',null,'roleId',null,'candidacyId',null,'recordId',$2::uuid),
         1,$3,$4,'succeeded',now()-interval '100 years')`,
        [outboxId, messageId, `snd14:${messageId}:1`, correlationId],
      );
      await owner.query(
        `insert into app.reply_classification_handoffs(message_id,correlation_id,current_outbox_event_id)
       values($1,$2,$3)`,
        [messageId, correlationId, outboxId],
      );
      await owner.query(
        `insert into app.reply_handoff_dispatches(message_id,dispatch_generation,outbox_event_id)
       values($1,1,$2)`,
        [messageId, outboxId],
      );
    }
    await owner.query("commit");

    const recover = async (worker: Client) => {
      await worker.query("begin");
      await worker.query("set local role provena_worker");
      const result = await worker.query<{ message_id: string }>(
        "select message_id from private.recover_reply_classification_handoffs(1, now())",
      );
      await worker.query("commit");
      return result.rows.map(({ message_id }) => message_id);
    };
    const claimed = (
      await Promise.all([recover(workerA), recover(workerB)])
    ).flat();
    assert.equal(
      new Set(claimed).size,
      2,
      "concurrent workers must recover distinct handoffs",
    );
    const generations = await owner.query<{ count: string }>(
      `select count(*) from app.reply_handoff_dispatches
     where message_id = any($1::uuid[]) and dispatch_generation = 2`,
      [messageIds],
    );
    assert.equal(
      generations.rows[0]?.count,
      "2",
      "each handoff gets exactly one successor",
    );
    process.stdout.write(
      "SND-14 reply handoff concurrency verification passed.\n",
    );
  } finally {
    await Promise.allSettled([owner.end(), workerA.end(), workerB.end()]);
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : "unknown failure"}\n`,
  );
  process.exitCode = 1;
});
