import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { Client, type QueryResultRow } from "pg";

const failureMessage =
  "M11 enrollment-control concurrency verification failed.";
const databasePortArgument = "--database-port=";
const alternatePortAcknowledgement = "--allow-alternate-local-port";

const idNames = [
  "auth",
  "member",
  "companyA",
  "companyB",
  "roleA",
  "roleB",
  "connection",
  "mappingA",
  "mappingB",
  "domainA",
  "domainB",
  "inboxA",
  "inboxB",
  "campaignA",
  "campaignB",
  "versionA",
  "versionB",
  "providerA",
  "providerB",
  "publicationA",
  "publicationB",
  "sharedPerson",
  "sharedContact",
  "suppressionFirstPerson",
  "suppressionFirstContact",
  "settlementFirstPerson",
  "settlementFirstContact",
  "resumePerson",
  "resumeContact",
  "addPerson",
  "addContact",
  "sharedCandidacyA",
  "sharedCandidacyB",
  "suppressionFirstCandidacy",
  "settlementFirstCandidacy",
  "resumeCandidacy",
  "addCandidacy",
  "sharedEventA",
  "sharedEventB",
  "suppressionFirstEvent",
  "settlementFirstEvent",
  "resumeEvent",
  "addEvent",
  "sharedMembershipA",
  "sharedMembershipB",
  "suppressionFirstMembership",
  "settlementFirstMembership",
  "resumeMembership",
  "addMembership",
  "suppressionFirstEnrollment",
  "settlementFirstEnrollment",
  "resumeEnrollment",
  "addEnrollment",
  "suppressionFirstTransition",
  "settlementFirstTransition",
  "resumeTransition",
  "releaseTransition",
  "serialization",
  "releaseBatch",
  "releaseMember",
  "run",
] as const;

type Ids = Readonly<Record<(typeof idNames)[number], string>>;

function fail(message: string): never {
  throw new Error(`${failureMessage} ${message}`);
}

function databasePort(): number {
  const raw = process.argv.find((value) =>
    value.startsWith(databasePortArgument),
  );
  const value = Number(raw?.slice(databasePortArgument.length));
  const explicitlyAcknowledged = process.argv.includes(
    alternatePortAcknowledgement,
  );
  if (
    !Number.isSafeInteger(value) ||
    value < 1_024 ||
    value > 65_535 ||
    (value !== 54_322 && !explicitlyAcknowledged)
  ) {
    fail(
      "Run against port 54322, or explicitly acknowledge an alternate disposable local port.",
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
    options: "-c statement_timeout=10s",
  });
}

function makeIds(): Ids {
  return Object.freeze(
    Object.fromEntries(idNames.map((name) => [name, randomUUID()])),
  ) as Ids;
}

async function seed(owner: Client, ids: Ids): Promise<void> {
  await owner.query("begin");
  await owner.query("set constraints all deferred");
  await owner.query("insert into auth.users(id) values ($1)", [ids.auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,display_name) values ($1,$2,$3,$4)",
    [ids.member, ids.auth, `m11-${ids.member}@example.test`, "M11 concurrency"],
  );
  await owner.query(
    `insert into app.companies(id,name,slug,time_zone,created_by_member_id) values
      ($1,'M11 concurrency A',$3,'UTC',$5),($2,'M11 concurrency B',$4,'UTC',$5)`,
    [
      ids.companyA,
      ids.companyB,
      `m11-a-${ids.companyA}`,
      `m11-b-${ids.companyB}`,
      ids.member,
    ],
  );
  await owner.query(
    `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values
      ($1,$3,'M11 A','active','UTC',$5),($2,$4,'M11 B','active','UTC',$5)`,
    [ids.roleA, ids.roleB, ids.companyA, ids.companyB, ids.member],
  );
  await owner.query(
    `insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,
      status,config_json,capabilities_json,connected_at,last_health_check_at,
      created_by_member_id)
     values($1,'instantly','global','global','M11 isolated','connected','{}','{}',now(),now(),$2)
     on conflict(provider,scope_type,scope_key) do nothing`,
    [ids.connection, ids.member],
  );
  await owner.query(
    `insert into app.provider_object_mappings(id,provider_connection_id,object_type,
      internal_type,internal_id,external_id,metadata_json,first_seen_at) values
      ($1,$3,'campaign','provider_campaign',$4,$6,'{}',now()),
      ($2,$3,'campaign','provider_campaign',$5,$7,'{}',now())`,
    [
      ids.mappingA,
      ids.mappingB,
      ids.connection,
      ids.providerA,
      ids.providerB,
      `m11-a-${ids.providerA}`,
      `m11-b-${ids.providerB}`,
    ],
  );
  await owner.query(
    `insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
      provisioning_started_at,created_by_member_id) values
      ($1,$3,$5,$7,'warming',now()-interval '30 days',now()-interval '29 days',$9),
      ($2,$4,$6,$8,'warming',now()-interval '30 days',now()-interval '29 days',$9)`,
    [
      ids.domainA,
      ids.domainB,
      ids.companyA,
      ids.companyB,
      ids.roleA,
      ids.roleB,
      `a-${ids.domainA}.example.test`,
      `b-${ids.domainB}.example.test`,
      ids.member,
    ],
  );
  await owner.query(
    `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
      first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
      warmup_health_score,health_status,provider_connection_id) values
      ($1,$3,$5,'sender',$7,'M11','A','Recruiter','ready',true,now()-interval '500 hours',99,'healthy',$9),
      ($2,$4,$6,'sender',$8,'M11','B','Recruiter','ready',true,now()-interval '500 hours',99,'healthy',$9)`,
    [
      ids.inboxA,
      ids.inboxB,
      ids.domainA,
      ids.domainB,
      ids.companyA,
      ids.companyB,
      `sender@a-${ids.domainA}.example.test`,
      `sender@b-${ids.domainB}.example.test`,
      ids.connection,
    ],
  );
  await owner.query(
    `insert into app.campaigns(id,company_id,role_id,status,created_by_member_id) values
      ($1,$3,$5,'draft',$7),($2,$4,$6,'draft',$7)`,
    [
      ids.campaignA,
      ids.campaignB,
      ids.companyA,
      ids.companyB,
      ids.roleA,
      ids.roleB,
      ids.member,
    ],
  );
  await owner.query(
    `insert into app.campaign_versions(id,campaign_id,company_id,version_number,
      schema_version,created_by_member_id,origin,content_hash) values
      ($1,$3,$5,1,1,$7,'cpl_edited',repeat('a',64)),
      ($2,$4,$6,1,1,$7,'cpl_edited',repeat('b',64))`,
    [
      ids.versionA,
      ids.versionB,
      ids.campaignA,
      ids.campaignB,
      ids.companyA,
      ids.companyB,
      ids.member,
    ],
  );
  await owner.query(
    `update app.campaigns set current_version_id=$2,client_reviewed_version_id=$2,
      client_reviewed_by_member_id=$3,client_reviewed_at=now(),launched_version_id=$2,
      launched_at=now(),status='launched' where id=$1`,
    [ids.campaignA, ids.versionA, ids.member],
  );
  await owner.query(
    `update app.campaigns set current_version_id=$2,client_reviewed_version_id=$2,
      client_reviewed_by_member_id=$3,client_reviewed_at=now(),launched_version_id=$2,
      launched_at=now(),status='launched' where id=$1`,
    [ids.campaignB, ids.versionB, ids.member],
  );
  await owner.query(
    `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
      provider_connection_id,launch_state,desired_state,observed_state,observed_generation,
      provider_mapping_id) values
      ($1,$3,$5,$7,$9,$11,'live','active','active',1,$12),
      ($2,$4,$6,$8,$10,$11,'live','active','active',1,$13)`,
    [
      ids.providerA,
      ids.providerB,
      ids.campaignA,
      ids.campaignB,
      ids.roleA,
      ids.roleB,
      ids.companyA,
      ids.companyB,
      ids.inboxA,
      ids.inboxB,
      ids.connection,
      ids.mappingA,
      ids.mappingB,
    ],
  );

  const people = [
    [ids.sharedPerson, ids.sharedContact, "shared"],
    [ids.suppressionFirstPerson, ids.suppressionFirstContact, "suppress-first"],
    [ids.settlementFirstPerson, ids.settlementFirstContact, "settle-first"],
    [ids.resumePerson, ids.resumeContact, "resume"],
    [ids.addPerson, ids.addContact, "add"],
  ] as const;
  for (const [personId, contactId, label] of people) {
    await owner.query("insert into app.people(id,full_name) values($1,$2)", [
      personId,
      `M11 ${label}`,
    ]);
    await owner.query(
      `insert into app.contact_methods(id,person_id,kind,classification,value,
       normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
       values($1,$2,'email','personal',$3,$3,'verified',now(),now(),now())`,
      [contactId, personId, `${label}-${personId}@example.test`],
    );
  }

  const subjects = [
    [
      ids.sharedCandidacyA,
      ids.sharedEventA,
      ids.sharedMembershipA,
      ids.sharedPerson,
      ids.roleA,
      ids.companyA,
      ids.campaignA,
      ids.versionA,
      ids.publicationA,
    ],
    [
      ids.sharedCandidacyB,
      ids.sharedEventB,
      ids.sharedMembershipB,
      ids.sharedPerson,
      ids.roleB,
      ids.companyB,
      ids.campaignB,
      ids.versionB,
      ids.publicationB,
    ],
    [
      ids.suppressionFirstCandidacy,
      ids.suppressionFirstEvent,
      ids.suppressionFirstMembership,
      ids.suppressionFirstPerson,
      ids.roleA,
      ids.companyA,
      ids.campaignA,
      ids.versionA,
      ids.publicationA,
    ],
    [
      ids.settlementFirstCandidacy,
      ids.settlementFirstEvent,
      ids.settlementFirstMembership,
      ids.settlementFirstPerson,
      ids.roleA,
      ids.companyA,
      ids.campaignA,
      ids.versionA,
      ids.publicationA,
    ],
    [
      ids.resumeCandidacy,
      ids.resumeEvent,
      ids.resumeMembership,
      ids.resumePerson,
      ids.roleA,
      ids.companyA,
      ids.campaignA,
      ids.versionA,
      ids.publicationA,
    ],
    [
      ids.addCandidacy,
      ids.addEvent,
      ids.addMembership,
      ids.addPerson,
      ids.roleA,
      ids.companyA,
      ids.campaignA,
      ids.versionA,
      ids.publicationA,
    ],
  ] as const;
  await owner.query(
    `insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
      published_by_member_id,idempotency_key,confirmed_at,request_hash) values
      ($1,$3,$5,$7,$8,now(),repeat('c',64)),
      ($2,$4,$6,$7,$9,now(),repeat('d',64))`,
    [
      ids.publicationA,
      ids.publicationB,
      ids.campaignA,
      ids.campaignB,
      ids.versionA,
      ids.versionB,
      ids.member,
      `m11-${ids.publicationA}`,
      `m11-${ids.publicationB}`,
    ],
  );
  for (const [
    candidacy,
    event,
    membership,
    person,
    role,
    company,
    campaign,
    version,
    publication,
  ] of subjects) {
    await owner.query(
      "insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at) values($1,$2,$3,$4,now())",
      [candidacy, role, person, event],
    );
    await owner.query(
      `insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
       company_id,to_state,actor_kind,source_type,occurred_at)
       values($1,$2,1,$3,$4,'surfaced','system','manual',now())`,
      [event, candidacy, role, company],
    );
    await owner.query(
      `insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
       publication_batch_id,candidacy_id,role_id,person_id,published_at,status)
       values($1,$2,$3,$4,$5,$6,$7,now(),'enrolled')`,
      [membership, campaign, version, publication, candidacy, role, person],
    );
  }
  await owner.query(
    `select outcome from private.transition_candidate(
      $1,'cpl_approved','member',$2,null,null,null,'manual',null,
      'M11 concurrency fixture',null,now(),$3,null,'{}')`,
    [ids.addCandidacy, ids.member, randomUUID()],
  );
  await owner.query(
    `select outcome from private.transition_candidate(
      $1,'published','member',$2,null,null,null,'campaign_membership',$3,
      null,null,now(),$4,null,'{}')`,
    [ids.addCandidacy, ids.member, ids.addMembership, randomUUID()],
  );

  const enrollments = [
    [
      ids.suppressionFirstEnrollment,
      ids.suppressionFirstMembership,
      ids.suppressionFirstCandidacy,
      ids.suppressionFirstPerson,
      ids.suppressionFirstContact,
      "active",
    ],
    [
      ids.settlementFirstEnrollment,
      ids.settlementFirstMembership,
      ids.settlementFirstCandidacy,
      ids.settlementFirstPerson,
      ids.settlementFirstContact,
      "active",
    ],
    [
      ids.resumeEnrollment,
      ids.resumeMembership,
      ids.resumeCandidacy,
      ids.resumePerson,
      ids.resumeContact,
      "paused",
    ],
  ] as const;
  for (const [
    enrollment,
    membership,
    candidacy,
    person,
    contact,
    status,
  ] of enrollments) {
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
       candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
       idempotency_key,company_id,sending_inbox_id)
       values($1,$2,$3,$4,$5,'email',$6,$7,$8,$9,$10,$11)`,
      [
        enrollment,
        membership,
        ids.versionA,
        candidacy,
        person,
        contact,
        status,
        ids.connection,
        `m11-${enrollment}`,
        ids.companyA,
        ids.inboxA,
      ],
    );
  }

  await owner.query(
    `insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,
      role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json,settled_at)
     values($1,$2,$3,$4,$5,'launch','serialise','done',1,repeat('8',64),'{}',now())`,
    [
      ids.releaseTransition,
      ids.providerA,
      ids.campaignA,
      ids.roleA,
      ids.companyA,
    ],
  );
  await owner.query(
    `insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,
      transition_id,source_version_id,payload_hash,step_mapping_json,desired_generation,acknowledged_at)
     values($1,$2,$3,$4,$5,repeat('9',64),'[]',1,now())`,
    [
      ids.serialization,
      ids.providerA,
      ids.campaignA,
      ids.releaseTransition,
      ids.versionA,
    ],
  );
  await owner.query(
    `insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
      policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,ramp_day)
     values($1,$2,current_date,'{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,
      "minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,
      "rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC",
      "weekdays":[1,2,3,4,5],"windowStartMinute":0,"windowEndMinute":1439},
      "releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,
      "rateMinimumSends":50}', 'UTC',date_trunc('day',now()),
      date_trunc('day',now())+interval '23 hours 59 minutes',10,1)`,
    [ids.companyA, ids.inboxA],
  );
  await owner.query(
    `insert into app.send_release_batches(id,company_id,role_id,campaign_id,
      provider_campaign_id,sending_inbox_id,ledger_day,campaign_version_id,run_id,
      slot_key,request_hash,serialization_id,desired_generation,sender_inputs_json,
      policy_snapshot_json,frozen_member_count,excluded_json,correlation_id)
     values($1,$2,$3,$4,$5,$6,current_date,$7,$8,$9,repeat('7',64),$10,1,'{}',
      (select policy_snapshot_json from app.mailbox_send_ledger
       where sending_inbox_id=$6 and policy_day=current_date),
      1,'{"excluded":[],"schemaVersion":1}',$11)`,
    [
      ids.releaseBatch,
      ids.companyA,
      ids.roleA,
      ids.campaignA,
      ids.providerA,
      ids.inboxA,
      ids.versionA,
      ids.run,
      `m11-${ids.releaseBatch}`,
      ids.serialization,
      randomUUID(),
    ],
  );
  await owner.query(
    `insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
      candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
      idempotency_key,company_id,sending_inbox_id,release_batch_id,released_at)
     values($1,$2,$3,$4,$5,'email',$6,'pending',$7,$8,$9,$10,$11,now())`,
    [
      ids.addEnrollment,
      ids.addMembership,
      ids.versionA,
      ids.addCandidacy,
      ids.addPerson,
      ids.addContact,
      ids.connection,
      `m11-${ids.addEnrollment}`,
      ids.companyA,
      ids.inboxA,
      ids.releaseBatch,
    ],
  );
  await owner.query(
    `insert into app.send_release_batch_members(id,release_batch_id,sending_inbox_id,
      sequence_enrollment_id,campaign_membership_id,candidacy_id,person_id,contact_method_id,
      normalized_email,outcome) select $1,$2,$3,$4,$5,$6,$7,$8,normalized_value,'not_observed'
      from app.contact_methods where id=$8`,
    [
      ids.releaseMember,
      ids.releaseBatch,
      ids.inboxA,
      ids.addEnrollment,
      ids.addMembership,
      ids.addCandidacy,
      ids.addPerson,
      ids.addContact,
    ],
  );
  await owner.query("commit");
}

async function setRole(target: Client, role: "provena_web" | "provena_worker") {
  await target.query(`set role ${role}`);
}

async function suppression(
  target: Client,
  ids: Ids,
  companyId: string,
  personId: string,
) {
  const label =
    personId === ids.sharedPerson
      ? "shared"
      : personId === ids.suppressionFirstPerson
        ? "suppress-first"
        : personId === ids.settlementFirstPerson
          ? "settle-first"
          : personId === ids.resumePerson
            ? "resume"
            : "add";
  const email = `${label}-${personId}@example.test`;
  return target.query<{ outcome: string }>(
    `select outcome from private.apply_company_suppression(
      $1,$2,$3,'M11 concurrency','manual','manual',
      jsonb_build_array(jsonb_build_object('kind','email','rawValue',$5::text,
        'normalizedValue',$5::text)),now(),$4)`,
    [ids.member, ids.auth, companyId, randomUUID(), email],
  );
}

async function createClaimedControl(
  owner: Client,
  worker: Client,
  ids: Ids,
  transitionId: string,
  enrollmentId: string,
  membershipId: string,
  personId: string,
  contactId: string,
  kind: "resume" | "stop",
) {
  await owner.query(
    `insert into app.enrollment_control_transitions(id,sequence_enrollment_id,
      provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
      person_id,contact_method_id,kind,cause,control_generation,desired_target,
      request_hash,actor_kind) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
      'mailbox_health',1,$11,encode(extensions.digest($1::uuid::text,'sha256'),'hex'),'system')`,
    [
      transitionId,
      enrollmentId,
      ids.providerA,
      ids.campaignA,
      ids.roleA,
      ids.companyA,
      membershipId,
      personId,
      contactId,
      kind,
      kind === "stop" ? "stopped" : "active",
    ],
  );
  await owner.query("select private.append_enrollment_control_event($1,$2)", [
    transitionId,
    randomUUID(),
  ]);
  const ownerToken = randomUUID();
  const claim = await worker.query<{ outcome: string }>(
    "select outcome from private.claim_enrollment_control_request($1,$2,$3,$4,300)",
    [transitionId, "m11-concurrency", ownerToken, randomUUID()],
  );
  assert.equal(claim.rows[0]?.outcome, "claimed");
  const marked = await worker.query<{ result: string }>(
    "select private.mark_enrollment_control_request_dispatched($1,$2) as result",
    [transitionId, ownerToken],
  );
  assert.equal(marked.rows[0]?.result, "dispatched");
  return ownerToken;
}

function expectBlocked<T>(promise: Promise<T>, label: string): Promise<T> {
  let completed = false;
  const observed = promise.finally(() => {
    completed = true;
  });
  // A different assertion can fail while this query is still blocked. Observe
  // rejections immediately so closing its client cannot hide that first error;
  // callers still await the original check and receive its failure normally.
  void observed.catch(() => undefined);
  const check = (async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (completed) {
      const early = await observed;
      assert.fail(`${label} completed early: ${JSON.stringify(early)}`);
    }
    assert.equal(
      completed,
      false,
      `${label} did not block on the first transaction`,
    );
    return observed;
  })();
  void check.catch(() => undefined);
  return check;
}

async function one<T extends QueryResultRow>(
  target: Client,
  sql: string,
  values: unknown[],
) {
  const result = await target.query<T>(sql, values);
  return result.rows[0];
}

async function main(): Promise<void> {
  const port = databasePort();
  let ids = makeIds();
  const owner = client(port, "m11-concurrency-owner");
  const webA = client(port, "m11-concurrency-web-a");
  const webB = client(port, "m11-concurrency-web-b");
  const workerA = client(port, "m11-concurrency-worker-a");
  const workerB = client(port, "m11-concurrency-worker-b");
  const clients = [owner, webA, webB, workerA, workerB];
  try {
    await Promise.all(clients.map((target) => target.connect()));
    const deadlockBound = await owner.query<{ milliseconds: number }>(
      `select setting::integer milliseconds from pg_settings
       where name='deadlock_timeout'`,
    );
    assert.ok(
      (deadlockBound.rows[0]?.milliseconds ?? Number.POSITIVE_INFINITY) <=
        1_000,
      "local deadlock_timeout must detect a lock cycle within one second",
    );
    const existingConnection = await owner.query<{ id: string }>(
      "select id from app.provider_connections where provider='instantly' and scope_type='global' and scope_key='global'",
    );
    if (existingConnection.rows[0]?.id !== undefined) {
      ids = Object.freeze({
        ...ids,
        connection: existingConnection.rows[0].id,
      });
    }
    await seed(owner, ids);
    await owner.query(
      "grant provena_web, provena_worker to postgres with inherit false, set true",
    );
    await owner.query("set role provena_migrator");
    await Promise.all([
      setRole(webA, "provena_web"),
      setRole(webB, "provena_web"),
      setRole(workerA, "provena_worker"),
      setRole(workerB, "provena_worker"),
    ]);

    // SND-16: prove the canonical campaign -> provider -> inbox -> enrollment
    // order with two real sessions. Health waits for the Member Resume
    // transaction, then records an owed Stop because the Resume crossed the
    // durable intent boundary first. Confirming that exact dispatched Resume
    // appends the compensating Stop in the same settlement transaction.
    const healthEnrollment = randomUUID();
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,
       campaign_version_id,candidacy_id,person_id,channel,contact_method_id,status,
       provider_connection_id,idempotency_key,company_id,sending_inbox_id)
       values($1,$2,$3,$4,$5,'email',$6,'paused',$7,$8,$9,$10)`,
      [
        healthEnrollment,
        ids.sharedMembershipB,
        ids.versionB,
        ids.sharedCandidacyB,
        ids.sharedPerson,
        ids.sharedContact,
        ids.connection,
        `m13-health-${healthEnrollment}`,
        ids.companyB,
        ids.inboxB,
      ],
    );
    await owner.query(
      `insert into app.enrollment_holds(sequence_enrollment_id,company_id,
       campaign_membership_id,cause,applied_by_actor_kind)
       values($1,$2,$3,'mailbox_unusable','system')`,
      [healthEnrollment, ids.companyB, ids.sharedMembershipB],
    );
    const healthAsOf = (
      await owner.query<{ value: string }>(
        "select clock_timestamp()::text as value",
      )
    ).rows[0]?.value;
    assert.ok(healthAsOf);
    // Health requires seven days in the sending policy's calendar, which can
    // differ from the session's UTC date. Pin the same instant for both races.
    await owner.query(
      `insert into app.mailbox_send_ledger(company_id,sending_inbox_id,policy_day,
       policy_snapshot_json,send_time_zone,window_start_at,window_end_at,total_allowance,
       ramp_day,sent_count,bounced_count,complained_count,released_count,
       projected_followup_count)
       select $1,$2,day::date,jsonb_set('{"schemaVersion":1,"readiness":{"minimumWarmupHours":336,
       "minimumHealthScore":80,"inboxDailySendCap":30},"dayPolicy":{"dailyCap":30,
       "rampStart":10,"rampIncrement":4,"rampRestartDays":7,"timeZone":"UTC",
       "weekdays":[1,2,3,4,5],"windowStartMinute":0,"windowEndMinute":1439},
       "releaseIntervalMinutes":30,"bounceRateHalt":0.02,"complaintRateHalt":0.001,
       "rateMinimumSends":50}'::jsonb,'{dayPolicy,timeZone}',
       to_jsonb(policy.send_time_zone)),policy.send_time_zone,
       day at time zone policy.send_time_zone,
       (day+interval '23 hours 59 minutes') at time zone policy.send_time_zone,
       30,1,10,1,0,10,0
       from app.sending_policy policy
       cross join lateral generate_series(
         (($3::timestamptz at time zone policy.send_time_zone)::date-6)::timestamp,
         ($3::timestamptz at time zone policy.send_time_zone)::date::timestamp,
         interval '1 day') days(day)
       where policy.id`,
      [ids.companyB, ids.inboxB, healthAsOf],
    );
    // A connection revocation owns the connection row. Resume must lock and
    // recheck it before clearing the hold, so an overlapping revocation wins
    // honestly and leaves the enrollment paused.
    await owner.query("begin");
    await owner.query(
      `update app.provider_connections set status='disconnected',revoked_at=clock_timestamp(),
       last_error_code='provider_unauthorized' where id=$1`,
      [ids.connection],
    );
    const racedResume = webA.query<{ outcome: string }>(
      `select private.resume_enrollment($1,$2,$3,$4,$5)->>'outcome' outcome`,
      [ids.member, ids.auth, ids.roleB, healthEnrollment, randomUUID()],
    );
    const blockedResume = expectBlocked(
      racedResume,
      "connection revocation before Resume",
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    await owner.query("commit");
    assert.equal(
      (await blockedResume).rows[0]?.outcome,
      "mailbox_not_releasable",
    );
    assert.equal(
      (
        await owner.query<{ count: string }>(
          `select count(*)::text count from app.enrollment_holds
           where sequence_enrollment_id=$1 and cleared_at is null`,
          [healthEnrollment],
        )
      ).rows[0]?.count,
      "1",
    );
    await owner.query(
      `update app.provider_connections set status='connected',revoked_at=null,
       last_error_code=null,last_health_check_at=clock_timestamp() where id=$1`,
      [ids.connection],
    );
    const resumeBeforeHealth = await webA.query<{
      outcome: string;
      transitionId: string;
    }>(
      `select result->>'outcome' as outcome,result->>'transitionId' as "transitionId"
       from (select private.resume_enrollment($1,$2,$3,$4,$5) result) invoked`,
      [ids.member, ids.auth, ids.roleB, healthEnrollment, randomUUID()],
    );
    assert.equal(resumeBeforeHealth.rows[0]?.outcome, "resume_requested");
    const firstHealthTransition = resumeBeforeHealth.rows[0]?.transitionId;
    assert.ok(firstHealthTransition);

    // Claim must wait at the provider parent before touching the enrollment.
    await owner.query("begin");
    await owner.query(
      "select 1 from app.provider_campaigns where id=$1 for update",
      [ids.providerB],
    );
    const concurrentClaim = workerA.query<{ outcome: string }>(
      "select outcome from private.claim_enrollment_control_request($1,$2,$3,$4,300)",
      [
        firstHealthTransition,
        "m13-health-claim-race",
        randomUUID(),
        randomUUID(),
      ],
    );
    const blockedClaim = expectBlocked(
      concurrentClaim,
      "provider-first health/claim ordering",
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(
      (
        await owner.query<{ outcome: string }>(
          `select private.evaluate_mailbox_health($1,$2::timestamptz)->>'outcome' outcome`,
          [ids.inboxB, healthAsOf],
        )
      ).rows[0]?.outcome,
      "halted",
    );
    await owner.query("commit");
    assert.equal((await blockedClaim).rows[0]?.outcome, "already_settled");
    const leakedClaim = await one<{ count: string }>(
      owner,
      `select count(*)::text count from app.enrollment_control_transitions
       where id=$1 and (claim_token is not null or state='running')`,
      [firstHealthTransition],
    );
    assert.equal(leakedClaim?.count, "0");

    // Reset only the synthetic health fixture so release can race a fresh
    // dispatched Resume on the same canonical provider lane.
    await owner.query(
      `update app.provider_campaign_control_requests set state='abandoned',
         claim_token=null,claim_generation=null,lease_expires_at=null
       where provider_campaign_id=$1 and state in ('queued','claimed')`,
      [ids.providerB],
    );
    await owner.query(
      `update app.provider_campaign_transitions set state='superseded',settled_at=clock_timestamp()
       where provider_campaign_id=$1 and kind='halt'
         and state not in ('done','failed','superseded')`,
      [ids.providerB],
    );
    await owner.query(
      `update app.enrollment_control_transitions set state='superseded',
         resolution='not_dispatched',settled_at=clock_timestamp(),claimed_by=null,
         claim_token=null,lease_expires_at=null,owner_claim_generation=null,
         effect_claim_token=null,effect_claim_generation=null,claim_mode=null
       where sequence_enrollment_id=$1 and state not in ('done','failed','superseded')`,
      [healthEnrollment],
    );
    await owner.query(
      `update app.enrollment_holds set cleared_at=clock_timestamp(),
       cleared_by_member_id=$2 where sequence_enrollment_id=$1 and cleared_at is null`,
      [healthEnrollment, ids.member],
    );
    await owner.query(
      `insert into app.enrollment_holds(sequence_enrollment_id,company_id,
       campaign_membership_id,cause,applied_by_actor_kind)
       values($1,$2,$3,'mailbox_unusable','system')`,
      [healthEnrollment, ids.companyB, ids.sharedMembershipB],
    );
    await owner.query(
      `update app.sequence_enrollments set status='paused',mailbox_health_stop_owed_at=null
       where id=$1`,
      [healthEnrollment],
    );
    await owner.query(
      `update app.sending_inboxes set health_status='healthy',halted_at=null,halt_reason=null,
       halt_rate=null,halt_window_sent_count=null,halt_evidence_hash=null where id=$1`,
      [ids.inboxB],
    );
    await owner.query(
      `update app.provider_campaigns set desired_state='active',observed_state='active',
       observed_generation=desired_generation,owner_claim_token=null,
       owner_claim_generation=null,owner_lease_expires_at=null where id=$1`,
      [ids.providerB],
    );
    const releaseResume = await webA.query<{
      outcome: string;
      transitionId: string;
    }>(
      `select result->>'outcome' outcome,result->>'transitionId' as "transitionId"
       from (select private.resume_enrollment($1,$2,$3,$4,$5) result) invoked`,
      [ids.member, ids.auth, ids.roleB, healthEnrollment, randomUUID()],
    );
    assert.equal(releaseResume.rows[0]?.outcome, "resume_requested");
    const healthTransition = releaseResume.rows[0]?.transitionId;
    assert.ok(healthTransition);
    const firstOwnerToken = randomUUID();
    assert.equal(
      (
        await workerA.query<{ outcome: string }>(
          "select outcome from private.claim_enrollment_control_request($1,$2,$3,$4,300)",
          [
            healthTransition,
            "m13-health-release-race",
            firstOwnerToken,
            randomUUID(),
          ],
        )
      ).rows[0]?.outcome,
      "claimed",
    );
    assert.equal(
      (
        await workerA.query<{ result: string }>(
          "select private.mark_enrollment_control_request_dispatched($1,$2) result",
          [healthTransition, firstOwnerToken],
        )
      ).rows[0]?.result,
      "dispatched",
    );

    // Retryable release is the other former child-first path. It also waits
    // at the provider parent while evaluation records the owed Stop.
    await owner.query("begin");
    await owner.query(
      "select 1 from app.provider_campaigns where id=$1 for update",
      [ids.providerB],
    );
    const concurrentRelease = workerA.query<{ result: string }>(
      "select private.release_enrollment_control_request($1,$2) result",
      [healthTransition, firstOwnerToken],
    );
    const blockedRelease = expectBlocked(
      concurrentRelease,
      "provider-first health/release ordering",
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    const healthAfterResume = await owner.query<{ outcome: string }>(
      `select private.evaluate_mailbox_health($1,$2::timestamptz)->>'outcome' outcome`,
      [ids.inboxB, healthAsOf],
    );
    assert.equal(healthAfterResume.rows[0]?.outcome, "halted");
    await owner.query("commit");
    assert.equal((await blockedRelease).rows[0]?.result, "released");
    const releasedState = await one<{
      owed: boolean;
      clean: boolean;
      superseded: boolean;
    }>(
      owner,
      `select enrollment.mailbox_health_stop_owed_at is not null owed,
       transition.claim_token is null and transition.effect_claim_token is null
         and transition.owner_claim_generation is null clean,
       transition.state='superseded' superseded
       from app.sequence_enrollments enrollment
       join app.enrollment_control_transitions transition
         on transition.sequence_enrollment_id=enrollment.id
       where transition.id=$1`,
      [healthTransition],
    );
    assert.equal(releasedState?.owed, false);
    assert.equal(releasedState?.clean, true);
    assert.equal(releasedState?.superseded, true);
    const compensation = await one<{
      status: string;
      owed: boolean;
      stop_count: string;
    }>(
      owner,
      `select enrollment.status::text status,
       enrollment.mailbox_health_stop_owed_at is not null owed,
       count(transition.id) filter(where transition.kind='stop'
         and transition.cause='mailbox_health'
         and transition.state not in ('done','failed','superseded'))::text stop_count
       from app.sequence_enrollments enrollment
       left join app.enrollment_control_transitions transition
         on transition.sequence_enrollment_id=enrollment.id
       where enrollment.id=$1 group by enrollment.id`,
      [healthEnrollment],
    );
    assert.equal(compensation?.status, "stopping");
    assert.equal(compensation?.owed, false);
    assert.equal(compensation?.stop_count, "1");

    const companyRace = await Promise.all([
      suppression(webA, ids, ids.companyA, ids.sharedPerson),
      suppression(webB, ids, ids.companyB, ids.sharedPerson),
    ]);
    assert.deepEqual(
      companyRace.map((result) => result.rows[0]?.outcome),
      ["created", "created"],
    );
    const companyCount = await one<{ count: string }>(
      owner,
      "select count(distinct company_id)::text as count from app.company_suppressions where person_id=$1",
      [ids.sharedPerson],
    );
    assert.equal(companyCount?.count, "2");

    const suppressionFirstToken = await createClaimedControl(
      owner,
      workerA,
      ids,
      ids.suppressionFirstTransition,
      ids.suppressionFirstEnrollment,
      ids.suppressionFirstMembership,
      ids.suppressionFirstPerson,
      ids.suppressionFirstContact,
      "stop",
    );
    await webA.query("begin");
    await suppression(webA, ids, ids.companyA, ids.suppressionFirstPerson);
    const settlementAfterSuppression = workerA.query<{ outcome: string }>(
      `select outcome from private.record_enrollment_stopped($1,$2,1,
       jsonb_build_object('providerCampaignId',$3::uuid,'scope','lead',
         'observedAt',clock_timestamp(),'leadInterestStatus',-1))`,
      [ids.suppressionFirstTransition, suppressionFirstToken, ids.providerA],
    );
    const blockedSettlement = expectBlocked(
      settlementAfterSuppression,
      "suppression-first settlement",
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    await webA.query("commit");
    assert.equal((await blockedSettlement).rows[0]?.outcome, "stopped");

    // Run the real command, including its Company, Person, safety and
    // descendant work, and keep that transaction open. Its SND-15 wrapper must
    // already hold the provider campaign in KEY SHARE before the M11 body can
    // hold the enrollment. Recovery therefore waits at the provider lane
    // without retaining a descendant lock that could complete a 40P01 cycle.
    await webA.query("begin");
    const overlappingSuppression = await suppression(
      webA,
      ids,
      ids.companyA,
      ids.suppressionFirstPerson,
    );
    assert.equal(overlappingSuppression.rows[0]?.outcome, "already_suppressed");
    const suppressionPid = await one<{ pid: number }>(
      webA,
      "select pg_backend_pid() as pid",
      [],
    );
    const recoveryPid = await one<{ pid: number }>(
      workerB,
      "select pg_backend_pid() as pid",
      [],
    );
    assert.ok(suppressionPid && recoveryPid);
    const recovery = workerB.query<{
      outcome: string;
      transition_id: string | null;
    }>(
      `select outcome,transition_id
       from private.record_suppressed_lead_recovery(
         $1,$2,$3,'active',clock_timestamp(),$4)`,
      [
        ids.suppressionFirstEnrollment,
        ids.providerA,
        `m11-recovered-${ids.suppressionFirstEnrollment}`,
        randomUUID(),
      ],
    );
    const blockedRecovery = expectBlocked(
      recovery,
      "provider-first suppressed-lead recovery",
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    const providerBlocked = await one<{ blocked: boolean }>(
      owner,
      "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
      [suppressionPid.pid, recoveryPid.pid],
    );
    assert.equal(providerBlocked?.blocked, true);
    await webA.query("commit");
    const recovered = await blockedRecovery;
    assert.equal(recovered.rows[0]?.outcome, "stop_queued");
    assert.ok(recovered.rows[0]?.transition_id);
    const exactStops = await one<{ count: string }>(
      owner,
      `select count(*)::text as count
       from app.enrollment_control_transitions
       where sequence_enrollment_id=$1 and provider_campaign_id=$2
         and kind='stop' and state in ('pending','running','ambiguous')`,
      [ids.suppressionFirstEnrollment, ids.providerA],
    );
    assert.equal(exactStops?.count, "1");
    const durableSuppression = await one<{ count: string }>(
      owner,
      `select count(*)::text as count
       from app.company_suppressions as suppression
       where suppression.company_id=$1 and suppression.person_id=$2
         and suppression.is_active`,
      [ids.companyA, ids.suppressionFirstPerson],
    );
    assert.equal(durableSuppression?.count, "1");
    await owner.query(
      `update app.provider_campaign_control_requests
       set state='abandoned',claim_token=null,claim_generation=null,
         lease_expires_at=null,updated_at=clock_timestamp()
       where subject_kind='enrollment_control_transition' and subject_id=$1
         and state in ('queued','claimed')`,
      [recovered.rows[0]?.transition_id],
    );
    await owner.query(
      `update app.enrollment_control_transitions
       set state='superseded',resolution='not_dispatched',settled_at=clock_timestamp()
       where id=$1 and state='pending'`,
      [recovered.rows[0]?.transition_id],
    );

    const settlementFirstToken = await createClaimedControl(
      owner,
      workerA,
      ids,
      ids.settlementFirstTransition,
      ids.settlementFirstEnrollment,
      ids.settlementFirstMembership,
      ids.settlementFirstPerson,
      ids.settlementFirstContact,
      "stop",
    );
    await workerA.query("begin");
    const settled = await workerA.query<{ outcome: string }>(
      `select outcome from private.record_enrollment_stopped($1,$2,1,
       jsonb_build_object('providerCampaignId',$3::uuid,'scope','lead',
         'observedAt',clock_timestamp(),'leadInterestStatus',-1))`,
      [ids.settlementFirstTransition, settlementFirstToken, ids.providerA],
    );
    assert.equal(settled.rows[0]?.outcome, "stopped");
    const suppressionAfterSettlement = suppression(
      webB,
      ids,
      ids.companyA,
      ids.settlementFirstPerson,
    );
    const blockedSuppression = expectBlocked(
      suppressionAfterSettlement,
      "settlement-first suppression",
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    await workerA.query("commit");
    assert.equal((await blockedSuppression).rows[0]?.outcome, "created");
    await owner.query(
      "update app.provider_campaign_control_requests set state='abandoned' where provider_campaign_id=$1 and state='queued'",
      [ids.providerA],
    );

    const resumeToken = await createClaimedControl(
      owner,
      workerA,
      ids,
      ids.resumeTransition,
      ids.resumeEnrollment,
      ids.resumeMembership,
      ids.resumePerson,
      ids.resumeContact,
      "resume",
    );
    const resumeSuppression = await suppression(
      webA,
      ids,
      ids.companyA,
      ids.resumePerson,
    );
    assert.equal(resumeSuppression.rows[0]?.outcome, "created");
    const staleResume = await workerA.query<{ outcome: string }>(
      `select outcome from private.record_enrollment_resumed($1,$2,1,
       jsonb_build_object('providerCampaignId',$3::uuid,'scope','lead',
         'observedAt',clock_timestamp(),'leadState','active','leadInterestStatus',null))`,
      [ids.resumeTransition, resumeToken, ids.providerA],
    );
    assert.equal(staleResume.rows[0]?.outcome, "already_settled");
    const resumeState = await one<{ status: string }>(
      owner,
      "select status::text from app.sequence_enrollments where id=$1",
      [ids.resumeEnrollment],
    );
    assert.equal(resumeState?.status, "stopping");
    await owner.query(
      "update app.provider_campaign_control_requests set state='abandoned' where provider_campaign_id=$1 and state='queued'",
      [ids.providerA],
    );

    await workerB.query("begin");
    const addSettlement = await workerB.query<{ outcome: string }>(
      `select outcome from private.settle_pending_enrollments($1,'per_item_response',true,
       jsonb_build_array(jsonb_build_object('sequenceEnrollmentId',$2::uuid,
         'outcome','accepted','providerLeadId',$8::text,
         'connectionId',$3::uuid,'providerCampaignId',$4::uuid,
         'sendingInboxId',$5::uuid,'normalizedEmail',$7::text)),$6)`,
      [
        ids.releaseBatch,
        ids.addEnrollment,
        ids.connection,
        ids.providerA,
        ids.inboxA,
        randomUUID(),
        `add-${ids.addPerson}@example.test`,
        `m11-provider-lead-${ids.addEnrollment}`,
      ],
    );
    assert.equal(addSettlement.rows[0]?.outcome, "accepted");
    const stopDuringAdd = suppression(webB, ids, ids.companyA, ids.addPerson);
    const blockedStop = expectBlocked(stopDuringAdd, "Stop/add overlap");
    await new Promise((resolve) => setTimeout(resolve, 250));
    await workerB.query("commit");
    assert.equal((await blockedStop).rows[0]?.outcome, "created");
    const addState = await one<{ status: string; transitions: string }>(
      owner,
      `select enrollment.status::text,
        count(transition.id)::text as transitions
       from app.sequence_enrollments as enrollment
       left join app.enrollment_control_transitions as transition
         on transition.sequence_enrollment_id=enrollment.id
       where enrollment.id=$1 group by enrollment.status`,
      [ids.addEnrollment],
    );
    assert.equal(addState?.status, "stopping");
    assert.equal(addState?.transitions, "1");

    // The overlap assertion deliberately leaves its synthetic stop queued. It
    // has proved the M11 ordering already; retire that fixture-only predecessor
    // before exercising SND-09's independent leads_add claim race.
    await owner.query(
      "update app.provider_campaign_control_requests set state='abandoned' where provider_campaign_id=$1 and state='queued'",
      [ids.providerA],
    );

    const releaseIdentity = await one<{
      request_hash: string;
      desired_generation: string;
    }>(
      owner,
      `select batch.request_hash, batch.desired_generation::text
       from app.send_release_batches as batch where batch.id=$1`,
      [ids.releaseBatch],
    );
    assert.ok(releaseIdentity);
    const enqueued = await workerA.query<{
      outcome: string;
      control_ordinal: string;
    }>(
      `select outcome,control_ordinal::text
       from private.enqueue_provider_campaign_control(
         $1,$2,'send_release_batch',$1,'leads_add',$3,$4::bigint
       )`,
      [
        ids.releaseBatch,
        ids.providerA,
        releaseIdentity.request_hash,
        releaseIdentity.desired_generation,
      ],
    );
    assert.equal(enqueued.rows[0]?.outcome, "enqueued");

    const firstOwner = randomUUID();
    const secondOwner = randomUUID();
    const firstEffect = randomUUID();
    const secondEffect = randomUUID();
    const firstClaims = await Promise.all([
      workerA.query<{
        outcome: string;
        owner_token: string | null;
        owner_generation: string | null;
      }>(
        "select outcome,owner_token,owner_generation::text from private.claim_provider_campaign_control($1,$2,$3,30)",
        [ids.releaseBatch, firstOwner, firstEffect],
      ),
      workerB.query<{
        outcome: string;
        owner_token: string | null;
        owner_generation: string | null;
      }>(
        "select outcome,owner_token,owner_generation::text from private.claim_provider_campaign_control($1,$2,$3,30)",
        [ids.releaseBatch, secondOwner, secondEffect],
      ),
    ]);
    assert.deepEqual(
      firstClaims.map((result) => result.rows[0]?.outcome).sort(),
      ["claimed", "in_flight"],
    );

    await owner.query(
      `update app.provider_campaign_control_requests
       set lease_expires_at=clock_timestamp()-interval '1 second'
       where id=$1`,
      [ids.releaseBatch],
    );
    const recoveries = await Promise.all([
      workerA.query<{ result: string }>(
        "select private.recover_pre_dispatch_release_control($1) as result",
        [ids.releaseBatch],
      ),
      workerB.query<{ result: string }>(
        "select private.recover_pre_dispatch_release_control($1) as result",
        [ids.releaseBatch],
      ),
    ]);
    assert.deepEqual(
      recoveries.map((result) => result.rows[0]?.result).sort(),
      ["not_recoverable", "recovered"],
    );

    const reclaimedOwner = randomUUID();
    const reclaimedEffect = randomUUID();
    const reclaimed = await workerA.query<{
      outcome: string;
      owner_generation: string;
    }>(
      "select outcome,owner_generation::text from private.claim_provider_campaign_control($1,$2,$3,30)",
      [ids.releaseBatch, reclaimedOwner, reclaimedEffect],
    );
    assert.equal(reclaimed.rows[0]?.outcome, "claimed");
    const reclaimedGeneration = reclaimed.rows[0]?.owner_generation;
    assert.ok(reclaimedGeneration);
    const markers = await Promise.all([
      workerA.query<{ result: string }>(
        "select private.mark_release_control_dispatched($1,$2,$3::bigint) as result",
        [ids.releaseBatch, reclaimedOwner, reclaimedGeneration],
      ),
      workerB.query<{ result: string }>(
        "select private.mark_release_control_dispatched($1,$2,$3::bigint) as result",
        [ids.releaseBatch, reclaimedOwner, reclaimedGeneration],
      ),
    ]);
    assert.deepEqual(markers.map((result) => result.rows[0]?.result).sort(), [
      "already_marked",
      "marked",
    ]);
    const storedHash = await one<{ request_hash: string }>(
      owner,
      "select request_hash from app.provider_campaign_control_requests where id=$1",
      [ids.releaseBatch],
    );
    assert.equal(storedHash?.request_hash, releaseIdentity.request_hash);

    console.log(
      "M11 concurrency verification passed: two-Company race, Stop/add overlap, " +
        "actual suppression/SND-15 recovery without lock inversion, both suppression/settlement interleavings, delayed stale Resume, and " +
        "SND-09 release claim/recovery/dispatch fencing, plus the SND-16 " +
        "Resume/health ordering and compensating Stop.",
    );
  } catch (cause) {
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
