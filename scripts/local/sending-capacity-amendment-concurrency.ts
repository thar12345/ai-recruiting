import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { Client } from "pg";

export async function verifyCapacityAmendmentRace(
  owner: Client,
  first: Client,
  second: Client,
  id: Readonly<{
    auth: string;
    member: string;
    campaign: string;
    version: string;
    providerCampaign: string;
    inbox: string;
    correlation: string;
  }>,
): Promise<void> {
  // Keep the synthetic day in its first twelve hours, including at UTC midnight.
  await Promise.all(
    [owner, first, second].map((client) =>
      client.query(
        "select set_config('TimeZone',case when extract(hour from clock_timestamp() at time zone 'UTC')>=12 then 'Etc/GMT+12' else 'UTC' end,false)",
      ),
    ),
  );
  await owner.query("set role provena_migrator");
  await owner.query(
    `update app.sending_policy set send_time_zone=current_setting('TimeZone'),window_start_minute=0,
       window_end_minute=1439,send_weekdays='{1,2,3,4,5,6,7}',
       inbox_daily_send_cap=150,ramp_start=150 where id`,
  );
  await owner.query(
    `update app.campaigns set status='paused',current_version_id=$2,launched_version_id=$2,
       client_reviewed_version_id=$2,client_reviewed_by_member_id=$3,client_reviewed_at=now(),
       launched_at=now() where id=$1`,
    [id.campaign, id.version, id.member],
  );
  await owner.query(
    `update app.sending_inboxes set provider_reported_daily_cap=150,slow_ramp_enabled=false,
       warmup_enabled=true where id=$1`,
    [id.inbox],
  );
  await owner.query(
    `update app.mailbox_send_ledger set policy_day=current_date,send_time_zone=current_setting('TimeZone'),
       policy_snapshot_json=jsonb_set(policy_snapshot_json,'{dayPolicy,timeZone}',to_jsonb(current_setting('TimeZone'))),
       released_count=0,projected_followup_count=0,bounced_count=0,complained_count=0,carried_over_count=0,
       window_start_at=current_date::timestamp at time zone current_setting('TimeZone'),
       window_end_at=(current_date::timestamp+interval '23 hours 59 minutes') at time zone current_setting('TimeZone')
     where sending_inbox_id=$1`,
    [id.inbox],
  );
  await owner.query(
    "select private.request_provider_campaign_day_authorization($1,current_date,1)",
    [id.providerCampaign],
  );
  await owner.query(
    `update app.provider_campaign_transitions set state='done',settled_at=clock_timestamp()
     where provider_campaign_id=$1 and kind='authorize_day'`,
    [id.providerCampaign],
  );
  await owner.query(
    `update app.provider_campaigns p set launch_state='paused',desired_state='paused',observed_state='paused',observed_generation=desired_generation,
       authorization_state='confirmed',authorized_ledger_day=current_date,
       authorized_transition_id=(select id from app.provider_campaign_transitions where provider_campaign_id=p.id and kind='authorize_day'),
       confirmed_daily_limit=30,confirmed_window_start_at=l.window_start_at,
       confirmed_window_end_at=l.window_end_at,authorization_confirmed_at=now()
     from app.mailbox_send_ledger l where p.id=$1 and l.sending_inbox_id=p.sending_inbox_id`,
    [id.providerCampaign],
  );
  const prior = await owner.query<{ version: string; sent: number }>(
    `select c.lock_version::text version,l.sent_count sent from app.campaigns c
     join app.mailbox_send_ledger l on l.sending_inbox_id=$2 where c.id=$1`,
    [id.campaign, id.inbox],
  );
  assert(prior.rows[0] !== undefined);
  const args = [
    id.member,
    id.auth,
    id.campaign,
    prior.rows[0].version,
    randomUUID(),
    id.correlation,
  ];
  const sql = `select private.amend_current_sending_day_capacity($1,$2,$3,current_date,$4,$5,$6)->>'outcome' outcome`;
  await owner.query("reset role");
  await Promise.all([
    first.query("set role provena_release_operator"),
    second.query("set role provena_release_operator"),
  ]);
  await first.query("begin");
  assert.equal(
    (await first.query<{ outcome: string }>(sql, args)).rows[0]?.outcome,
    "amended",
  );
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() pid",
  );
  const pending = second.query<{ outcome: string }>(sql, args);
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
  assert.equal((await pending).rows[0]?.outcome, "replayed");
  assert.equal(
    (
      await second.query<{ outcome: string }>(sql, [
        ...args.slice(0, 4),
        randomUUID(),
        id.correlation,
      ])
    ).rows[0]?.outcome,
    "version_conflict",
  );
  const final = await owner.query<{
    sent: number;
    allowance: number;
    receipts: number;
  }>(
    `select sent_count sent,total_allowance allowance,
       (select count(*)::integer from app.audit_events where resource_id=$1 and action='sending.current_day_capacity_amended') receipts
     from app.mailbox_send_ledger where sending_inbox_id=$2`,
    [id.campaign, id.inbox],
  );
  assert.deepEqual(final.rows[0], {
    sent: prior.rows[0].sent,
    allowance: 150,
    receipts: 1,
  });
}
