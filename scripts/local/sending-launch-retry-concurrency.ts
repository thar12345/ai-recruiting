import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client, QueryResult } from "pg";

type LaunchRaceIds = Readonly<{
  auth: string;
  member: string;
  campaign: string;
  version: string;
  inbox: string;
  correlation: string;
}>;

async function seedFailedLaunch(owner: Client, id: LaunchRaceIds) {
  const inbox = randomUUID();
  const provider = randomUUID();
  const transition = randomUUID();
  await owner.query("set role provena_migrator");
  await owner.query(`update app.campaigns set status='launched' where id=$1`, [
    id.campaign,
  ]);
  await owner.query(
    `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
       first_name,last_name,title,provider_connection_id)
     select $1,sending_domain_id,company_id,$2,$2||'@'||split_part(email::text,'@',2),
       first_name,last_name,title,provider_connection_id from app.sending_inboxes where id=$3`,
    [inbox, `retry-${inbox}`, id.inbox],
  );
  await owner.query(
    `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
       provider_connection_id,launch_state,desired_state,desired_generation)
     select $1,c.id,c.role_id,c.company_id,$2,i.provider_connection_id,'failed','inactive',1
     from app.campaigns c join app.sending_inboxes i on i.id=$2 where c.id=$3`,
    [provider, inbox, id.campaign],
  );
  await owner.query(
    `insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
       company_id,kind,step,state,failure_code,settled_at,desired_generation,request_hash,inputs_json,created_by_member_id)
     select $1,p.id,p.campaign_id,p.role_id,p.company_id,'launch','create','failed','retries_exhausted',
       clock_timestamp(),1,repeat('a',64),jsonb_build_object('schemaVersion',1,'targetState','active',
       'campaignVersionId',$3::uuid,'sendingInboxId',i.id,'mailboxAddress',i.email::text,'desiredGeneration',1),$4
     from app.provider_campaigns p join app.sending_inboxes i on i.id=p.sending_inbox_id where p.id=$2`,
    [transition, provider, id.version, id.member],
  );
  await owner.query(
    `select private.enqueue_provider_campaign_control(t.outbox_event_id,t.provider_campaign_id,
       'provider_campaign_transition',t.id,'create',t.request_hash,t.desired_generation)
     from app.provider_campaign_transitions t where t.id=$1`,
    [transition],
  );
  return { provider, transition };
}

export async function verifyLaunchRetryRace(
  owner: Client,
  first: Client,
  second: Client,
  id: LaunchRaceIds,
): Promise<void> {
  const { provider, transition } = await seedFailedLaunch(owner, id);
  await owner.query("reset role");
  await Promise.all([
    first.query("set role provena_release_operator"),
    second.query("set role provena_release_operator"),
  ]);
  const sql = `select private.retry_unattempted_sending_launch($1,$2,$3,1,$4) result`;
  const args = [id.member, id.auth, transition, id.correlation];
  await first.query("begin");
  const winner = await first.query<{
    result: { outcome: string; transitionId: string };
  }>(sql, args);
  assert.equal(winner.rows[0]?.result.outcome, "queued");
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() pid",
  );
  const pending = second.query<{
    result: { outcome: string; transitionId: string };
  }>(sql, args);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(
    (
      await owner.query<{ blocked: boolean }>(
        "select cardinality(pg_blocking_pids($1::integer))>0 blocked",
        [pid.rows[0]?.pid],
      )
    ).rows[0]?.blocked,
    true,
  );
  await first.query("commit");
  const replay = await pending;
  assert.equal(replay.rows[0]?.result.outcome, "replayed");
  assert.equal(
    replay.rows[0]?.result.transitionId,
    winner.rows[0]?.result.transitionId,
  );
  const state = await owner.query<{
    generation: string;
    transitions: number;
    audit: number;
    outbox: number;
  }>(
    `select p.desired_generation::text generation,
       (select count(*)::integer from app.provider_campaign_transitions where provider_campaign_id=p.id) transitions,
       (select count(*)::integer from app.audit_events where action='sending.unattempted_launch_retried'
         and after_json->>'failedTransitionId'=$2::text) audit,
       (select count(*)::integer from app.outbox_events o join app.provider_campaign_transitions t
         on t.outbox_event_id=o.id where t.provider_campaign_id=p.id) outbox
     from app.provider_campaigns p where p.id=$1`,
    [provider, transition],
  );
  assert.deepEqual(state.rows[0], {
    generation: "2",
    transitions: 2,
    audit: 1,
    outbox: 2,
  });
  const successor = winner.rows[0]?.result.transitionId;
  assert(successor !== undefined);
  const event = await owner.query<{ correlation: string }>(
    `select o.correlation_id correlation from app.provider_campaign_transitions t
     join app.outbox_events o on o.id=t.outbox_event_id where t.id=$1`,
    [successor],
  );
  assert(event.rows[0] !== undefined);
  await second.query("set role provena_worker");
  for (const operation of ["serialize", "fail"] as const) {
    await first.query("begin");
    await first.query("set local role provena_migrator");
    await first.query("select id from app.campaigns where id=$1 for update", [
      id.campaign,
    ]);
    await first.query(
      "select id from app.provider_campaigns where id=$1 for update",
      [provider],
    );
    const load: Promise<QueryResult<{ outcome: string }>> = second.query(
      "select private.load_sending_launch_event($1,$2)->>'outcome' outcome",
      [successor, event.rows[0].correlation],
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(
      (
        await owner.query<{ blocked: boolean }>(
          "select cardinality(pg_blocking_pids($1::integer))>0 blocked",
          [pid.rows[0]?.pid],
        )
      ).rows[0]?.blocked,
      true,
    );
    await first.query("set local role provena_worker");
    const result =
      operation === "serialize"
        ? await first.query<{ outcome: string }>(
            "select private.record_sending_launch_serialization($1,repeat('b',64),repeat('c',64),'{}','[]')->>'outcome' outcome",
            [successor],
          )
        : await first.query<{ outcome: string }>(
            "select private.fail_sending_launch($1,'retries_exhausted')->>'outcome' outcome",
            [successor],
          );
    assert.equal(
      result.rows[0]?.outcome,
      operation === "serialize" ? "recorded" : "failed",
    );
    await first.query("commit");
    assert.equal((await load).rows[0]?.outcome, "blocked");
  }
  const other = await seedFailedLaunch(owner, id);
  const controls = await owner.query<{ subject_id: string; id: string }>(
    "select subject_id,id from app.provider_campaign_control_requests where subject_id=any($1::uuid[])",
    [[transition, other.transition]],
  );
  const firstControl = controls.rows.find(
    (row) => row.subject_id === transition,
  )?.id;
  const otherControl = controls.rows.find(
    (row) => row.subject_id === other.transition,
  )?.id;
  assert(firstControl !== undefined && otherControl !== undefined);
  await owner.query("reset role");
  await first.query("set role provena_worker");
  const recheckSql =
    "select private.recheck_sending_launch_control($1,$2,1,$3,1)->>'outcome' outcome";
  await first.query("begin");
  assert.equal(
    (
      await first.query<{ outcome: string }>(recheckSql, [
        firstControl,
        randomUUID(),
        randomUUID(),
      ])
    ).rows[0]?.outcome,
    "blocked",
  );
  const otherRecheck = second.query<{ outcome: string }>(recheckSql, [
    otherControl,
    randomUUID(),
    randomUUID(),
  ]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(
    (
      await owner.query<{ blocked: boolean }>(
        "select cardinality(pg_blocking_pids($1::integer))>0 blocked",
        [pid.rows[0]?.pid],
      )
    ).rows[0]?.blocked,
    true,
  );
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    // The second recheck must wait at the campaign, before locking its mailbox lane.
    await owner.query(
      "select id from app.provider_campaigns where id=$1 for update nowait",
      [other.provider],
    );
  } finally {
    await owner.query("rollback");
  }
  await first.query("commit");
  assert.equal((await otherRecheck).rows[0]?.outcome, "blocked");
}
