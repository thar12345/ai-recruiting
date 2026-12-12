import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import { Client } from "pg";

import { verifyCapacityAmendmentRace } from "./sending-capacity-amendment-concurrency.ts";
import { verifyHistoryRepairRace } from "./sending-history-repair-concurrency.ts";
import { verifyLaunchRetryRace } from "./sending-launch-retry-concurrency.ts";

const databasePortArgument = "--database-port=";
const failureMessage = "SND-12 observation concurrency verification failed.";

function databasePort(): number {
  const raw = process.argv.find((value) =>
    value.startsWith(databasePortArgument),
  );
  const value = Number(raw?.slice(databasePortArgument.length));
  if (!Number.isSafeInteger(value) || value !== 54_322) {
    throw new Error(
      `${failureMessage} Run only against the disposable local database on port 54322.`,
    );
  }
  return value;
}

function client(port: number, applicationName: string): Client {
  return new Client({
    application_name: applicationName,
    connectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
}

const names = [
  "auth",
  "member",
  "company",
  "role",
  "campaign",
  "version",
  "publication",
  "membership",
  "person",
  "contact",
  "connection",
  "domain",
  "inbox",
  "providerCampaign",
  "enrollment",
  "executionA",
  "executionB",
  "correlation",
] as const;
type Ids = Readonly<Record<(typeof names)[number], string>>;

function ids(): Ids {
  return Object.freeze(
    Object.fromEntries(names.map((name) => [name, randomUUID()])),
  ) as Ids;
}

async function seed(
  owner: Client,
  id: Ids,
): Promise<{
  candidacyId: string;
  connectionId: string;
  mailboxAddress: string;
  leadEmail: string;
  messageA: string;
  messageB: string;
  observationA: string;
  observationB: string;
  stepA: string;
  stepB: string;
}> {
  await owner.query("begin");
  await owner.query("set constraints all deferred");
  await owner.query("insert into auth.users(id) values ($1)", [id.auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.members(id,auth_user_id,email,display_name)
     values($1,$2,$3,'SND-12 concurrency')`,
    [id.member, id.auth, `snd12-${id.member}@example.test`],
  );
  await owner.query(
    `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
     values($1,'SND-12 concurrency',$2,'UTC',$3)`,
    [id.company, `snd12-${id.company}`, id.member],
  );
  await owner.query(
    `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
     values($1,$2,'SND-12 concurrency','active','UTC',$3)`,
    [id.role, id.company, id.member],
  );
  const existingConnection = await owner.query<{ id: string }>(
    `select id from app.provider_connections
     where provider='instantly' and scope_type='global' and scope_key='global'`,
  );
  const connectionId = existingConnection.rows[0]?.id ?? id.connection;
  if (existingConnection.rowCount === 0) {
    await owner.query(
      `insert into app.provider_connections(
         id,provider,scope_type,scope_key,display_name,status,connected_at,
         config_json,capabilities_json,created_by_member_id)
       values($1,'instantly','global','global','SND-12 local','connected',now(),
         '{}','{}',$2)`,
      [connectionId, id.member],
    );
  }
  await owner.query(
    `insert into app.campaigns(id,company_id,role_id,created_by_member_id)
     values($1,$2,$3,$4)`,
    [id.campaign, id.company, id.role, id.member],
  );
  await owner.query(
    `insert into app.campaign_versions(
       id,campaign_id,company_id,version_number,schema_version,
       created_by_member_id,origin,content_hash)
     values($1,$2,$3,1,1,$4,'cpl_edited',repeat('c',64))`,
    [id.version, id.campaign, id.company, id.member],
  );
  const steps = await owner.query<{ id: string; position: number }>(
    `insert into app.campaign_steps(
       campaign_version_id,position,day_offset,subject_template,body_template,
       template_variables_json)
     values($1,1,0,'Subject A','<p>Body A</p>','[]'),
       ($1,2,3,null,'<p>Body B</p>','[]')
     returning id,position`,
    [id.version],
  );
  const stepA = steps.rows.find((step) => step.position === 1)?.id;
  const stepB = steps.rows.find((step) => step.position === 2)?.id;
  assert(stepA !== undefined && stepB !== undefined);
  await owner.query(
    "update app.campaigns set current_version_id=$2 where id=$1",
    [id.campaign, id.version],
  );
  await owner.query("insert into app.people(id,full_name) values($1,$2)", [
    id.person,
    "SND-12 synthetic person",
  ]);
  const address = `snd12-${id.person}@example.test`;
  await owner.query(
    `insert into app.contact_methods(
       id,person_id,classification,value,normalized_value,verification_status,
       verified_at,first_seen_at,last_seen_at)
     values($1,$2,'personal',$3::text,private.normalize_email($3::text),'verified',now(),now(),now())`,
    [id.contact, id.person, address],
  );
  const candidacy = await owner.query<{ candidacy_id: string }>(
    `select candidacy_id from private.open_candidacy(
       $1,$2,'system',null,null,null,null,'snd12_concurrency',null,now(),
       null,null)`,
    [id.role, id.person],
  );
  const candidacyId = candidacy.rows[0]?.candidacy_id;
  assert(candidacyId !== undefined);
  await owner.query(
    `select * from private.transition_candidate(
       $1,'cpl_approved','member',$2,null,null,null,'review_action',null,null,
       null,now(),null,null,null)`,
    [candidacyId, id.member],
  );
  await owner.query(
    `insert into app.campaign_publication_batches(
       id,campaign_id,campaign_version_id,published_by_member_id,idempotency_key,
       confirmed_at,request_hash)
     values($1,$2,$3,$4,$5,now(),private.campaign_publication_request_hash(array[$6::uuid]))`,
    [
      id.publication,
      id.campaign,
      id.version,
      id.member,
      `snd12-${id.publication}`,
      candidacyId,
    ],
  );
  await owner.query(
    `insert into app.campaign_memberships(
       id,campaign_id,campaign_version_id,publication_batch_id,candidacy_id,
       role_id,person_id,status,published_at,selected_contact_method_id)
     values($1,$2,$3,$4,$5,$6,$7,'email_eligible',now(),$8)`,
    [
      id.membership,
      id.campaign,
      id.version,
      id.publication,
      candidacyId,
      id.role,
      id.person,
      id.contact,
    ],
  );
  await owner.query(
    `select * from private.transition_candidate(
       $1,'published','member',$2,null,null,null,'campaign_membership',$3,null,
       null,now(),null,null,null)`,
    [candidacyId, id.member, id.membership],
  );
  await owner.query(
    `insert into app.sending_domains(
       id,company_id,role_id,domain_name,created_by_member_id,provider_connection_id)
     values($1,$2,$3,$4,$5,$6)`,
    [
      id.domain,
      id.company,
      id.role,
      `snd12-${id.domain}.example.test`,
      id.member,
      connectionId,
    ],
  );
  const mailboxAddress = `sender@${`snd12-${id.domain}.example.test`}`;
  await owner.query(
    `insert into app.sending_inboxes(
       id,sending_domain_id,company_id,local_part,email,first_name,last_name,
       title,provider_connection_id)
     values($1,$2,$3,'sender',$4,'Sender','Synthetic','Recruiter',$5)`,
    [id.inbox, id.domain, id.company, mailboxAddress, connectionId],
  );
  await owner.query(
    `insert into app.provider_campaigns(
       id,campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id)
     values($1,$2,$3,$4,$5,$6)`,
    [
      id.providerCampaign,
      id.campaign,
      id.role,
      id.company,
      id.inbox,
      connectionId,
    ],
  );
  await owner.query(
    `insert into app.sequence_enrollments(
       id,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
       channel,contact_method_id,status,provider_connection_id,company_id,
       sending_inbox_id,enrolled_at,idempotency_key)
     values($1,$2,$3,$4,$5,'email',$6,'active',$7,$8,$9,now(),$10)`,
    [
      id.enrollment,
      id.membership,
      id.version,
      candidacyId,
      id.person,
      id.contact,
      connectionId,
      id.company,
      id.inbox,
      `snd12-${id.enrollment}`,
    ],
  );
  await owner.query(
    `insert into app.sending_address_ownership(
       sending_inbox_id,company_id,normalized_email,person_id,
       provider_campaign_id,sequence_enrollment_id,claimed_at)
     values($1,$2,private.normalize_email($3),$4,$5,$6,now())`,
    [
      id.inbox,
      id.company,
      address,
      id.person,
      id.providerCampaign,
      id.enrollment,
    ],
  );
  await owner.query(
    `insert into app.sequence_step_executions(
       id,sequence_enrollment_id,campaign_version_id,provider_connection_id,
       channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
     values($1,$3,$4,$5,'email',$6,$7,'scheduled',now(),1),
       ($2,$3,$4,$5,'email',$6,$8,'scheduled',now(),1)`,
    [
      id.executionA,
      id.executionB,
      id.enrollment,
      id.version,
      connectionId,
      candidacyId,
      stepA,
      stepB,
    ],
  );
  await owner.query("commit");

  await owner.query("set role provena_worker");
  const observations = await Promise.all(
    ["a", "b"].map(async (suffix) => {
      const occurredAt = new Date();
      const result = await owner.query<{ observation_id: string }>(
        `select observation_id from private.record_sending_observation(
           $1,'send','reconcile',null,'email',$2,$6,$6,$3,$4,null,$5)`,
        [
          connectionId,
          `snd12-history-${suffix}-${id.enrollment}`,
          createHash("sha256")
            .update(`${suffix}:${id.enrollment}`)
            .digest("hex"),
          id.enrollment,
          id.correlation,
          occurredAt,
        ],
      );
      const observationId = result.rows[0]?.observation_id;
      assert(observationId !== undefined);
      const sent = await owner.query<{ message_id: string; outcome: string }>(
        `select outcome,message_id from private.record_send_confirmed(
           $1,$2,null,null,null,$3,null,$4)`,
        [id.enrollment, observationId, occurredAt, id.correlation],
      );
      const messageId = sent.rows[0]?.message_id;
      assert(typeof messageId === "string", sent.rows[0]?.outcome);
      return { messageId, observationId };
    }),
  );
  await owner.query("reset role");
  return {
    candidacyId,
    connectionId,
    mailboxAddress,
    leadEmail: address,
    messageA: observations[0]!.messageId,
    messageB: observations[1]!.messageId,
    observationA: observations[0]!.observationId,
    observationB: observations[1]!.observationId,
    stepA,
    stepB,
  };
}

async function verifyPhysicalSendRace(
  owner: Client,
  first: Client,
  second: Client,
  id: Ids,
  fixture: Awaited<ReturnType<typeof seed>>,
): Promise<void> {
  const resourceId = `physical-email-${id.enrollment}`;
  const firstAt = new Date();
  const secondAt = new Date(firstAt.getTime() + 1_482);
  await owner.query("set role provena_worker");
  const observations: string[] = [];
  for (const occurredAt of [firstAt, secondAt]) {
    const result = await owner.query<{ observation_id: string }>(
      `select observation_id from private.record_sending_observation(
        $1,'send','reconcile',null,'email',$2,$3,$3,$4,$5,null,$6,
        null,$7,$8,$9,null)`,
      [
        fixture.connectionId,
        resourceId,
        occurredAt,
        createHash("sha256").update(occurredAt.toISOString()).digest("hex"),
        id.enrollment,
        id.correlation,
        id.providerCampaign,
        fixture.mailboxAddress,
        fixture.leadEmail,
      ],
    );
    assert(typeof result.rows[0]?.observation_id === "string");
    observations.push(result.rows[0].observation_id);
  }
  await owner.query("reset role");

  const recordSql = `select outcome,message_id,ledger_counted
    from private.record_send_confirmed($1,$2,null,null,null,$3,null,$4)`;
  await first.query("begin");
  const winner = await first.query<{
    outcome: string;
    message_id: string;
  }>(recordSql, [id.enrollment, observations[0], firstAt, id.correlation]);
  assert.equal(winner.rows[0]?.outcome, "recorded");
  const secondPid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  const pending = second.query<{
    outcome: string;
    message_id: string;
    ledger_counted: boolean;
  }>(recordSql, [id.enrollment, observations[1], secondAt, id.correlation]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const blocked = await owner.query<{ blocked: boolean }>(
    "select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked",
    [secondPid.rows[0]?.pid],
  );
  assert.equal(blocked.rows[0]?.blocked, true);
  await first.query("commit");
  const duplicate = await pending;
  assert.equal(duplicate.rows[0]?.outcome, "duplicate");
  assert.equal(duplicate.rows[0]?.message_id, winner.rows[0]?.message_id);
  assert.equal(duplicate.rows[0]?.ledger_counted, false);
  const state = await owner.query<{ deliveries: number; handled: number }>(
    `select
      (select count(*)::integer from app.message_delivery_events
        where sending_observation_id=any($1::uuid[]) and status='sent') deliveries,
      (select count(*)::integer from app.sending_observations
        where id=any($1::uuid[]) and application_state='applied') handled`,
    [observations],
  );
  assert.deepEqual(state.rows[0], { deliveries: 1, handled: 2 });
}

async function main(): Promise<void> {
  const port = databasePort();
  const id = ids();
  const owner = client(port, "snd12-concurrency-owner");
  const first = client(port, "snd12-concurrency-first");
  const second = client(port, "snd12-concurrency-second");
  const clients = [owner, first, second];
  try {
    await Promise.all(clients.map((target) => target.connect()));
    await owner.query(
      "grant provena_web, provena_worker to postgres with inherit false, set true",
    );
    const fixture = await seed(owner, id);
    await Promise.all([
      first.query("set role provena_worker"),
      second.query("set role provena_worker"),
    ]);

    const duplicateOccurredAt = new Date();
    const duplicateEvidence = createHash("sha256")
      .update(`duplicate:${id.enrollment}`)
      .digest("hex");
    const recordSql = `select outcome,observation_id
      from private.record_sending_observation(
        $1,'informational','reconcile',null,null,null,$2,$2,$3,null,null,$4,
        null,null,$5)`;
    await first.query("begin");
    const firstDelivery = await first.query<{
      observation_id: string;
      outcome: string;
    }>(recordSql, [
      fixture.connectionId,
      duplicateOccurredAt,
      duplicateEvidence,
      id.correlation,
      fixture.mailboxAddress,
    ]);
    assert.equal(firstDelivery.rows[0]?.outcome, "recorded");

    const secondPidForDelivery = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const duplicatePromise = second.query<{
      observation_id: string;
      outcome: string;
    }>(recordSql, [
      fixture.connectionId,
      duplicateOccurredAt,
      duplicateEvidence,
      id.correlation,
      fixture.mailboxAddress,
    ]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const duplicateBlocked = await owner.query<{ blocked: boolean }>(
      `select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked`,
      [secondPidForDelivery.rows[0]?.pid],
    );
    assert.equal(duplicateBlocked.rows[0]?.blocked, true);
    await first.query("commit");
    const duplicateDelivery = await duplicatePromise;
    assert.equal(duplicateDelivery.rows[0]?.outcome, "duplicate");
    assert.equal(
      duplicateDelivery.rows[0]?.observation_id,
      firstDelivery.rows[0]?.observation_id,
    );

    const externalMessageId = `snd12-shared-${randomUUID()}`;
    const settleSql = `select outcome
      from private.settle_sending_observation_attribution(
        $1,$2,$3,$4,$5,$6,$7,now())`;
    await first.query("begin");
    const winner = await first.query<{ outcome: string }>(settleSql, [
      fixture.observationA,
      id.executionA,
      id.version,
      fixture.messageA,
      externalMessageId,
      "Body A",
      "Subject A",
    ]);
    assert.equal(winner.rows[0]?.outcome, "settled");

    const secondPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const loserPromise = second.query<{ outcome: string }>(settleSql, [
      fixture.observationB,
      id.executionB,
      id.version,
      fixture.messageB,
      externalMessageId,
      "Body B",
      "Subject B",
    ]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const blocked = await owner.query<{ blocked: boolean }>(
      `select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked`,
      [secondPid.rows[0]?.pid],
    );
    assert.equal(blocked.rows[0]?.blocked, true);
    await first.query("commit");
    const loser = await loserPromise;
    assert.equal(loser.rows[0]?.outcome, "conflict");

    const state = await owner.query<{
      loser_external_message_id: string | null;
      loser_execution_id: string | null;
      winner_external_message_id: string | null;
    }>(
      `select
         (select external_message_id from app.messages where id=$1)
           as winner_external_message_id,
         (select external_message_id from app.messages where id=$2)
           as loser_external_message_id,
         (select sequence_step_execution_id from app.sending_observations where id=$3)
           as loser_execution_id`,
      [fixture.messageA, fixture.messageB, fixture.observationB],
    );
    assert.equal(state.rows[0]?.winner_external_message_id, externalMessageId);
    assert.equal(state.rows[0]?.loser_external_message_id, null);
    assert.equal(state.rows[0]?.loser_execution_id, null);
    await verifyPhysicalSendRace(owner, first, second, id, fixture);
    await verifyHistoryRepairRace(
      owner,
      first,
      second,
      id,
      fixture.connectionId,
    );
    await verifyCapacityAmendmentRace(owner, first, second, id);
    await verifyLaunchRetryRace(owner, first, second, id);
    console.log(
      "SND-12 observation concurrency verification passed: duplicate evidence converged; conflicting attribution stayed provisional; two reports of one physical email blocked then converged to one delivery; concurrent historical repairs debit once; current-day capacity amendments and unattempted launch retries serialize and replay once.",
    );
  } catch (cause) {
    await first.query("rollback").catch(() => undefined);
    const detail = cause instanceof Error ? cause.message : "unknown failure";
    throw new Error(`${failureMessage} ${detail}`, { cause });
  } finally {
    await Promise.allSettled(clients.map((target) => target.end()));
  }
}

main().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : failureMessage);
  process.exitCode = 1;
});
