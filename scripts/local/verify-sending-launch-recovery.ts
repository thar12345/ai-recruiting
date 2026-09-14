import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import {
  runSendingLaunch,
  type CampaignBodySanitizerPort,
  type SendingCampaignPort,
  type SendingCampaignSnapshot,
} from "../../packages/application/src/index.js";
import {
  createSendingLaunchRepository,
  type SendingLaunchQueryExecutor,
} from "../../packages/database/src/sending-launch-repository.js";
import { Client } from "pg";

let databaseUrl = "";

const sanitizer: CampaignBodySanitizerPort = {
  sanitizeBody(body) {
    if (body === "<p>Hello {first_name}.</p>")
      return {
        ok: true,
        html: body,
        model: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "Hello {first_name}." }],
          },
        ],
        links: [],
        variables: ["{first_name}"],
      };
    if (body === "<p>Synthetic follow-up.</p>")
      return {
        ok: true,
        html: body,
        model: [
          {
            kind: "paragraph",
            children: [{ kind: "text", text: "Synthetic follow-up." }],
          },
        ],
        links: [],
        variables: [],
      };
    return { ok: false, refusals: [{ code: "body_empty" }] };
  },
};

function queryExecutor(client: Client): SendingLaunchQueryExecutor {
  return async (parts, ...values) => {
    let text = parts[0] ?? "";
    for (let index = 0; index < values.length; index++)
      text += `$${index + 1}${parts[index + 1] ?? ""}`;
    return (await client.query(text, [...values])).rows;
  };
}

function workerClient(name: string) {
  return new Client({
    application_name: name,
    connectionString: databaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

interface Fixture {
  readonly campaignId: string;
  readonly correlationId: string;
  readonly domainId: string;
  readonly inboxId: string;
  readonly outboxEventId: string;
  readonly providerCampaignId: string;
  readonly roleId: string;
  readonly transitionId: string;
}

const actor = {
  authUserId: randomUUID(),
  companyId: randomUUID(),
  connectionId: randomUUID(),
  memberId: randomUUID(),
};
let verificationStage = "connect";

async function seedCommon(owner: Client) {
  await owner.query("insert into auth.users(id) values ($1)", [
    actor.authUserId,
  ]);
  await owner.query(
    "grant provena_web, provena_worker to postgres with inherit false, set true",
  );
  await owner.query("set role provena_migrator");
  await owner.query(
    `insert into app.members(id,auth_user_id,email,display_name)
     values ($1,$2,'snd06-recovery@example.test','SND06 Recovery')`,
    [actor.memberId, actor.authUserId],
  );
  await owner.query(
    `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
     values ($1,'SND06 Recovery Company',$2,'UTC',$3)`,
    [actor.companyId, `snd06-${actor.companyId}`, actor.memberId],
  );
  await owner.query(
    `insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,
       status,config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id)
     values ($1,'instantly','global','global','Synthetic Instantly','connected','{}','{}',now(),now(),$2)`,
    [actor.connectionId, actor.memberId],
  );
}

async function seedFixture(owner: Client, ordinal: number): Promise<Fixture> {
  const roleId = randomUUID(),
    domainId = randomUUID(),
    inboxId = randomUUID(),
    campaignId = randomUUID(),
    versionId = randomUUID(),
    providerCampaignId = randomUUID(),
    transitionId = randomUUID();
  verificationStage = `seed_role_${ordinal}`;
  await owner.query(
    `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
     values ($1,$2,$3,'active','UTC',$4)`,
    [roleId, actor.companyId, `SND06 Role ${ordinal}`, actor.memberId],
  );
  verificationStage = `seed_domain_${ordinal}`;
  await owner.query(
    `insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,
       provisioning_started_at,provider_connection_id,created_by_member_id)
     values ($1,$2,$3,$4::extensions.citext,'warming',now()-interval '30 days',
       now()-interval '29 days',$5,$6)`,
    [
      domainId,
      actor.companyId,
      roleId,
      `snd06-${ordinal}.example`,
      actor.connectionId,
      actor.memberId,
    ],
  );
  verificationStage = `seed_inbox_${ordinal}`;
  await owner.query(
    `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
       first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,
       warmup_health_score,provider_connection_id)
     values ($1,$2,$3,'sender',$4::extensions.citext,'Original','Sender','Recruiter',
       'ready',true,now()-interval '500 hours',99,$5)`,
    [
      inboxId,
      domainId,
      actor.companyId,
      `sender@snd06-${ordinal}.example`,
      actor.connectionId,
    ],
  );
  verificationStage = `seed_campaign_${ordinal}`;
  await owner.query(
    `insert into app.campaigns(id,company_id,role_id,created_by_member_id) values ($1,$2,$3,$4)`,
    [campaignId, actor.companyId, roleId, actor.memberId],
  );
  verificationStage = `seed_version_${ordinal}`;
  await owner.query(
    `insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
       created_by_member_id,origin,content_hash)
     values ($1,$2,$3,1,1,$4,'cpl_edited',repeat('a',64))`,
    [versionId, campaignId, actor.companyId, actor.memberId],
  );
  verificationStage = `seed_steps_${ordinal}`;
  await owner.query(
    `insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,
       body_template,template_variables_json) values
       ($1,1,0,'Synthetic subject','<p>Hello {first_name}.</p>','["{first_name}"]'),
       ($1,2,3,null,'<p>Synthetic follow-up.</p>','[]')`,
    [versionId],
  );
  verificationStage = `seed_provider_campaign_${ordinal}`;
  await owner.query(
    `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,sending_inbox_id,
       provider_connection_id,launch_state,desired_state,desired_generation)
     values ($1,$2,$3,$4,$5,$6,'queued','inactive',1)`,
    [
      providerCampaignId,
      campaignId,
      roleId,
      actor.companyId,
      inboxId,
      actor.connectionId,
    ],
  );
  verificationStage = `launch_campaign_${ordinal}`;
  await owner.query(
    `update app.campaigns set status='launched',current_version_id=$2,launched_version_id=$2,
       launched_at=now(),client_reviewed_version_id=$2,client_reviewed_by_member_id=$3,
       client_reviewed_at=now() where id=$1`,
    [campaignId, versionId, actor.memberId],
  );
  verificationStage = `seed_transition_${ordinal}`;
  await owner.query(
    `insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,
       company_id,kind,step,state,desired_generation,request_hash,inputs_json,created_by_member_id)
     values ($1,$2,$3,$4,$5,'launch','create','pending',1,repeat('b',64),
       jsonb_build_object('schemaVersion',1,'targetState','active','campaignVersionId',$6::uuid,
         'sendingInboxId',$7::uuid,'mailboxAddress',$8::text,'desiredGeneration',1),$9)`,
    [
      transitionId,
      providerCampaignId,
      campaignId,
      roleId,
      actor.companyId,
      versionId,
      inboxId,
      `sender@snd06-${ordinal}.example`,
      actor.memberId,
    ],
  );
  verificationStage = `load_event_${ordinal}`;
  const event = await owner.query<{
    correlation_id: string;
    outbox_event_id: string;
  }>(
    `select t.outbox_event_id,o.correlation_id from app.provider_campaign_transitions t
     join app.outbox_events o on o.id=t.outbox_event_id where t.id=$1`,
    [transitionId],
  );
  const row = event.rows[0];
  if (row === undefined) throw new Error("fixture_event_missing");
  return {
    campaignId,
    correlationId: row.correlation_id,
    domainId,
    inboxId,
    outboxEventId: row.outbox_event_id,
    providerCampaignId,
    roleId,
    transitionId,
  };
}

function immediateProvider(externalId: string) {
  let snapshot: SendingCampaignSnapshot | null = null,
    creates = 0;
  const provider: Pick<
    SendingCampaignPort,
    | "createCampaign"
    | "updateCampaignSequence"
    | "readCampaign"
    | "listCampaigns"
  > = {
    async createCampaign(input) {
      creates++;
      snapshot = {
        id: externalId,
        name: input.name,
        status: "draft",
        rawStatus: 0,
        mailboxEmails: [input.mailboxEmail],
        dailyLimit: input.day.totalDailyLimit,
        dailyMaxLeads: 30,
        day: input.day,
        stopOnReply: true,
        openTracking: false,
        linkTracking: false,
        unsubscribeHeader: false,
        sequences: input.copy.sequences,
      };
      return { outcome: "accepted", value: snapshot };
    },
    async updateCampaignSequence() {
      return snapshot === null
        ? { outcome: "ambiguous", reasonCode: "synthetic_not_observed" }
        : { outcome: "accepted", value: snapshot };
    },
    async readCampaign() {
      return snapshot === null
        ? { outcome: "ambiguous", reasonCode: "synthetic_not_observed" }
        : { outcome: "accepted", value: snapshot };
    },
    async listCampaigns() {
      return {
        outcome: "accepted",
        value: { items: [], nextCursor: null, pagination: "exhausted" },
      };
    },
  };
  return { provider, createCount: () => creates };
}

function barrier() {
  let release: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, wait };
}

function fakeProvider(externalId: string) {
  let snapshot: SendingCampaignSnapshot | null = null;
  let creates = 0;
  const entered = barrier(),
    createRelease = barrier();
  const provider: Pick<
    SendingCampaignPort,
    | "createCampaign"
    | "updateCampaignSequence"
    | "readCampaign"
    | "listCampaigns"
  > = {
    async createCampaign(input) {
      creates++;
      entered.release();
      await createRelease.wait;
      snapshot = {
        id: externalId,
        name: input.name,
        status: "draft",
        rawStatus: 0,
        mailboxEmails: [input.mailboxEmail],
        dailyLimit: input.day.totalDailyLimit,
        dailyMaxLeads: 30,
        day: input.day,
        stopOnReply: true,
        openTracking: false,
        linkTracking: false,
        unsubscribeHeader: false,
        sequences: input.copy.sequences,
      };
      return { outcome: "accepted", value: snapshot };
    },
    async updateCampaignSequence() {
      return snapshot === null
        ? { outcome: "ambiguous", reasonCode: "synthetic_not_observed" }
        : { outcome: "accepted", value: snapshot };
    },
    async readCampaign() {
      return snapshot === null
        ? { outcome: "ambiguous", reasonCode: "synthetic_not_observed" }
        : { outcome: "accepted", value: snapshot };
    },
    async listCampaigns() {
      return {
        outcome: "accepted",
        value: { items: [], nextCursor: null, pagination: "exhausted" },
      };
    },
  };
  return {
    provider,
    createCount: () => creates,
    createEntered: entered.wait,
    releaseCreate: createRelease.release,
  };
}

async function runDuplicateDelivery(
  fixture: Fixture,
  first: ReturnType<typeof createSendingLaunchRepository>,
  second: ReturnType<typeof createSendingLaunchRepository>,
  externalId: string,
) {
  const loaded = (await first.loadSendingLaunchEvent({
    transitionId: fixture.transitionId,
    correlationId: fixture.correlationId,
  })) as { intent?: unknown };
  if (loaded.intent === undefined) throw new Error("fixture_intent_missing");
  const fake = fakeProvider(externalId);
  const invoke = (store: ReturnType<typeof createSendingLaunchRepository>) =>
    runSendingLaunch(
      {
        launch: {
          bindsPreparedRequestHash: store.bindsPreparedRequestHash,
          load: store.loadSendingLaunch,
          recordSerialization: store.recordSendingLaunchSerialization,
        },
        controls: {
          admit: async () => ({ outcome: "admitted" as const }),
          claim: store.claimSendingLaunchControl,
          recheck: store.recheckSendingLaunchControl,
          settle: store.settleSendingLaunchControl,
          readSettlement: store.readSendingLaunchSettlement,
        },
        provider: fake.provider,
        sanitizer,
      },
      {
        intent: loaded.intent,
        correlationId: fixture.correlationId,
        priorUnknownSettlement: null,
      },
      { now: () => new Date() },
    );
  const firstDelivery = invoke(first);
  await Promise.race([
    fake.createEntered,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("provider_create_not_reached")), 5_000),
    ),
  ]);
  let deadLetter: unknown, duplicate: Awaited<ReturnType<typeof invoke>>;
  try {
    deadLetter = await second.failSendingLaunch(
      fixture.transitionId,
      "retries_exhausted",
    );
    duplicate = await invoke(second);
  } finally {
    fake.releaseCreate();
  }
  const initial = [await firstDelivery, duplicate];
  const recovered = await invoke(second);
  if (
    (deadLetter as { outcome?: string }).outcome !== "in_flight" ||
    ![...initial, recovered].some((result) => result.outcome === "settled") ||
    fake.createCount() !== 1
  )
    throw new Error("duplicate_delivery_not_reconciled");
  return fixture.outboxEventId;
}

async function runAdmissionRace(
  fixture: Fixture,
  owner: Client,
  store: ReturnType<typeof createSendingLaunchRepository>,
  expectedReason: "held" | "lifecycle_unavailable",
  mutate: () => Promise<unknown>,
  restore: () => Promise<unknown>,
) {
  const loaded = (await store.loadSendingLaunchEvent({
    transitionId: fixture.transitionId,
    correlationId: fixture.correlationId,
  })) as { intent?: unknown };
  if (loaded.intent === undefined) throw new Error("race_intent_missing");
  const fake = immediateProvider(randomUUID()),
    entered = barrier(),
    release = barrier();
  const invoke = (recheck: typeof store.recheckSendingLaunchControl) =>
    runSendingLaunch(
      {
        launch: {
          bindsPreparedRequestHash: store.bindsPreparedRequestHash,
          load: store.loadSendingLaunch,
          recordSerialization: store.recordSendingLaunchSerialization,
        },
        controls: {
          admit: async () => ({ outcome: "admitted" as const }),
          claim: store.claimSendingLaunchControl,
          recheck,
          settle: store.settleSendingLaunchControl,
          readSettlement: store.readSendingLaunchSettlement,
        },
        provider: fake.provider,
        sanitizer,
      },
      {
        intent: loaded.intent,
        correlationId: fixture.correlationId,
        priorUnknownSettlement: null,
      },
      { now: () => new Date() },
    );
  const raced = invoke(async (input) => {
    entered.release();
    await release.wait;
    return store.recheckSendingLaunchControl(input);
  });
  await Promise.race([
    entered.wait,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error("precreate_recheck_not_reached")),
        5_000,
      ),
    ),
  ]);
  await mutate();
  release.release();
  const held = await raced;
  const queued = await owner.query<{ state: string }>(
    "select state from app.provider_campaign_control_requests where id=$1",
    [fixture.outboxEventId],
  );
  if (
    held.outcome !== "blocked" ||
    held.reason !== expectedReason ||
    fake.createCount() !== 0 ||
    queued.rows[0]?.state !== "queued"
  )
    throw new Error("warmup_downgrade_not_fenced");
  await restore();
  const recovered = await invoke(store.recheckSendingLaunchControl);
  if (recovered.outcome !== "settled" || fake.createCount() !== 1)
    throw new Error("warmup_recovery_not_replayed");
  const finalized = await store.finalizeSendingLaunch({
    transitionId: fixture.transitionId,
    requestId: fixture.outboxEventId,
    desiredGeneration: 1,
  });
  if ((finalized as { outcome?: string }).outcome !== "prepared")
    throw new Error("warmup_recovery_not_finalized");
}

async function runUnknownSettlementRecovery(
  fixture: Fixture,
  owner: Client,
  store: ReturnType<typeof createSendingLaunchRepository>,
) {
  const loaded = (await store.loadSendingLaunchEvent({
    transitionId: fixture.transitionId,
    correlationId: fixture.correlationId,
  })) as { intent?: unknown };
  if (loaded.intent === undefined) throw new Error("unknown_intent_missing");
  const fake = immediateProvider(randomUUID());
  let hideCommittedSettlement = true;
  const first = await runSendingLaunch(
    {
      launch: {
        bindsPreparedRequestHash: store.bindsPreparedRequestHash,
        load: store.loadSendingLaunch,
        recordSerialization: store.recordSendingLaunchSerialization,
      },
      controls: {
        admit: async () => ({ outcome: "admitted" as const }),
        claim: store.claimSendingLaunchControl,
        recheck: store.recheckSendingLaunchControl,
        async settle(input) {
          await store.settleSendingLaunchControl(input);
          throw new Error("synthetic_lost_settlement_response");
        },
        async readSettlement(input) {
          if (hideCommittedSettlement) {
            hideCommittedSettlement = false;
            return { outcome: "unavailable" };
          }
          return store.readSendingLaunchSettlement(input);
        },
      },
      provider: fake.provider,
      sanitizer,
    },
    {
      intent: loaded.intent,
      correlationId: fixture.correlationId,
      priorUnknownSettlement: null,
    },
    { now: () => new Date() },
  );
  if (first.outcome !== "settlement_unknown" || fake.createCount() !== 1)
    throw new Error("settlement_unknown_not_retained");
  await owner.query(
    "update app.roles set status='paused',paused_at=now() where id=$1",
    [fixture.roleId],
  );
  await owner.query(
    "update app.sending_inboxes set warmup_health_score=0 where id=$1",
    [fixture.inboxId],
  );
  const deadLetter = await store.failSendingLaunch(
    fixture.transitionId,
    "retries_exhausted",
  );
  if ((deadLetter as { outcome?: string }).outcome !== "recovery_required")
    throw new Error("unknown_settlement_dead_lettered");
  const recovered = await runSendingLaunch(
    {
      launch: {
        bindsPreparedRequestHash: store.bindsPreparedRequestHash,
        load: store.loadSendingLaunch,
        recordSerialization: store.recordSendingLaunchSerialization,
      },
      controls: {
        admit: async () => ({ outcome: "admitted" as const }),
        claim: store.claimSendingLaunchControl,
        recheck: store.recheckSendingLaunchControl,
        settle: store.settleSendingLaunchControl,
        readSettlement: store.readSendingLaunchSettlement,
      },
      provider: fake.provider,
      sanitizer,
    },
    {
      intent: loaded.intent,
      correlationId: fixture.correlationId,
      priorUnknownSettlement: first.settlementFence,
    },
    { now: () => new Date() },
  );
  if (
    recovered.outcome !== "settled" ||
    recovered.resolution !== "confirmed" ||
    fake.createCount() !== 1
  )
    throw new Error("unknown_settlement_not_recovered");
  const finalized = await store.finalizeSendingLaunch({
    transitionId: fixture.transitionId,
    requestId: fixture.outboxEventId,
    desiredGeneration: 1,
  });
  const evidence = await owner.query<{
    external_id: string | null;
    provider_mapping_id: string | null;
    state: string;
  }>(
    `select q.external_id,p.provider_mapping_id,t.state
       from app.provider_campaign_control_requests q
       join app.provider_campaigns p on p.id=q.provider_campaign_id
       join app.provider_campaign_transitions t on t.id=q.subject_id
      where q.id=$1`,
    [fixture.outboxEventId],
  );
  const row = evidence.rows[0];
  if (
    (finalized as { outcome?: string }).outcome !== "prepared" ||
    row?.external_id === null ||
    row?.provider_mapping_id === null ||
    row?.state !== "done"
  )
    throw new Error("unknown_settlement_provider_orphaned");
}

async function runEvidenceSettlementRecovery(
  fixture: Fixture,
  owner: Client,
  store: ReturnType<typeof createSendingLaunchRepository>,
  resolution: "ambiguous" | "not_dispatched" | "rejected_retryable",
  reason: "definite_rejection" | "not_dispatched" | "provider_unknown",
) {
  const loaded = (await store.loadSendingLaunchEvent({
    transitionId: fixture.transitionId,
    correlationId: fixture.correlationId,
  })) as { intent?: unknown };
  if (loaded.intent === undefined)
    throw new Error(`${resolution}_intent_missing`);
  const intent = loaded.intent as Parameters<
    typeof store.claimSendingLaunchControl
  >[0]["intent"];
  const claim = await store.claimSendingLaunchControl({
    intent,
    correlationId: fixture.correlationId,
  });
  if (claim.outcome !== "claimed")
    throw new Error(`${resolution}_claim_missing`);
  try {
    await store.settleSendingLaunchControl({
      intent,
      fence: claim.fence,
      observation: { resolution, externalId: null, reason },
      correlationId: fixture.correlationId,
    });
    throw new Error("synthetic_lost_settlement_response");
  } catch (error) {
    if (
      !(error instanceof Error) ||
      error.message !== "synthetic_lost_settlement_response"
    )
      throw error;
  }
  if (resolution === "ambiguous") {
    await owner.query(
      `update app.idempotency_records
          set started_at=started_at-interval '121 seconds'
        where scope='provider_effect:instantly'
          and idempotency_key=$1`,
      [`v1|instantly_campaign_create|${fixture.transitionId}`],
    );
  }
  const successor = await store.claimSendingLaunchControl({
    intent,
    correlationId: fixture.correlationId,
  });
  if (
    successor.outcome !== "claimed" ||
    successor.fence.ownerToken === claim.fence.ownerToken ||
    successor.fence.effectToken === claim.fence.effectToken
  )
    throw new Error(`${resolution}_successor_claim_${successor.outcome}`);
  const recovered = await store.readSendingLaunchSettlement({
    intent,
    fence: claim.fence,
    correlationId: fixture.correlationId,
  });
  if (
    recovered.outcome !== "settled" ||
    recovered.receipt.observation.resolution !== resolution ||
    recovered.receipt.observation.reason !== reason ||
    recovered.receipt.projection !== "evidence_only"
  )
    throw new Error(`${resolution}_lost_response_not_recovered`);
}

async function verifySendingLaunchRecovery() {
  const owner = workerClient("snd06_recovery_owner"),
    workerOne = workerClient("snd06_recovery_worker_one"),
    workerTwo = workerClient("snd06_recovery_worker_two"),
    pauseSession = workerClient("snd06_recovery_pause"),
    finalizeSession = workerClient("snd06_recovery_finalize");
  try {
    await Promise.all([
      owner.connect(),
      workerOne.connect(),
      workerTwo.connect(),
      pauseSession.connect(),
      finalizeSession.connect(),
    ]);
    verificationStage = "seed_common";
    await seedCommon(owner);
    verificationStage = "seed_fixtures";
    const success = await seedFixture(owner, 1),
      raced = await seedFixture(owner, 2),
      unknown = await seedFixture(owner, 3),
      downgraded = await seedFixture(owner, 4),
      rolePaused = await seedFixture(owner, 5),
      domainFailed = await seedFixture(owner, 6),
      disconnected = await seedFixture(owner, 7),
      revoked = await seedFixture(owner, 8),
      wrongProvider = await seedFixture(owner, 9),
      wrongScope = await seedFixture(owner, 10),
      missingConnection = await seedFixture(owner, 11),
      unconfigured = await seedFixture(owner, 12),
      retryableSettlement = await seedFixture(owner, 13),
      notDispatchedSettlement = await seedFixture(owner, 14),
      ambiguousSettlement = await seedFixture(owner, 15);
    verificationStage = "set_roles";
    await Promise.all([
      workerOne.query("set role provena_worker"),
      workerTwo.query("set role provena_worker"),
      pauseSession.query("set role provena_migrator"),
      finalizeSession.query("set role provena_worker"),
    ]);
    const first = createSendingLaunchRepository(queryExecutor(workerOne)),
      second = createSendingLaunchRepository(queryExecutor(workerTwo));

    verificationStage = "unknown_settlement";
    await runUnknownSettlementRecovery(unknown, owner, first);
    verificationStage = "retryable_settlement_receipt";
    await runEvidenceSettlementRecovery(
      retryableSettlement,
      owner,
      first,
      "rejected_retryable",
      "definite_rejection",
    );
    verificationStage = "not_dispatched_settlement_receipt";
    await runEvidenceSettlementRecovery(
      notDispatchedSettlement,
      owner,
      first,
      "not_dispatched",
      "not_dispatched",
    );
    verificationStage = "ambiguous_settlement_receipt";
    await runEvidenceSettlementRecovery(
      ambiguousSettlement,
      owner,
      first,
      "ambiguous",
      "provider_unknown",
    );
    verificationStage = "warmup_downgrade";
    await runAdmissionRace(
      downgraded,
      owner,
      first,
      "held",
      () =>
        owner.query(
          "update app.sending_inboxes set warmup_health_score=0 where id=$1",
          [downgraded.inboxId],
        ),
      () =>
        owner.query(
          "update app.sending_inboxes set warmup_health_score=99 where id=$1",
          [downgraded.inboxId],
        ),
    );
    verificationStage = "role_paused";
    await runAdmissionRace(
      rolePaused,
      owner,
      first,
      "lifecycle_unavailable",
      () =>
        owner.query(
          "update app.roles set status='paused',paused_at=now() where id=$1",
          [rolePaused.roleId],
        ),
      () =>
        owner.query(
          "update app.roles set status='active',paused_at=null where id=$1",
          [rolePaused.roleId],
        ),
    );
    verificationStage = "domain_failed";
    await runAdmissionRace(
      domainFailed,
      owner,
      first,
      "lifecycle_unavailable",
      () =>
        owner.query(
          "update app.sending_domains set status='failed' where id=$1",
          [domainFailed.domainId],
        ),
      () =>
        owner.query(
          "update app.sending_domains set status='warming' where id=$1",
          [domainFailed.domainId],
        ),
    );
    verificationStage = "connection_disconnected";
    await runAdmissionRace(
      disconnected,
      owner,
      first,
      "lifecycle_unavailable",
      () =>
        owner.query(
          "update app.provider_connections set status='disconnected' where id=$1",
          [actor.connectionId],
        ),
      () =>
        owner.query(
          "update app.provider_connections set status='connected' where id=$1",
          [actor.connectionId],
        ),
    );
    verificationStage = "connection_revoked";
    await runAdmissionRace(
      revoked,
      owner,
      first,
      "lifecycle_unavailable",
      () =>
        owner.query(
          "update app.provider_connections set status='revoked',revoked_at=now() where id=$1",
          [actor.connectionId],
        ),
      () =>
        owner.query(
          "update app.provider_connections set status='connected',revoked_at=null where id=$1",
          [actor.connectionId],
        ),
    );
    verificationStage = "connection_wrong_provider";
    await runAdmissionRace(
      wrongProvider,
      owner,
      first,
      "lifecycle_unavailable",
      () =>
        owner.query(
          "update app.provider_connections set provider='heyreach' where id=$1",
          [actor.connectionId],
        ),
      () =>
        owner.query(
          "update app.provider_connections set provider='instantly' where id=$1",
          [actor.connectionId],
        ),
    );
    verificationStage = "connection_wrong_scope";
    await runAdmissionRace(
      wrongScope,
      owner,
      first,
      "lifecycle_unavailable",
      () =>
        owner.query(
          "update app.provider_connections set scope_type='workspace',scope_key='wrong-workspace' where id=$1",
          [actor.connectionId],
        ),
      () =>
        owner.query(
          "update app.provider_connections set scope_type='global',scope_key='global' where id=$1",
          [actor.connectionId],
        ),
    );
    verificationStage = "connection_missing";
    await runAdmissionRace(
      missingConnection,
      owner,
      first,
      "lifecycle_unavailable",
      async () => {
        await owner.query(
          "alter table app.provider_campaigns drop constraint provider_campaigns_provider_connection_id_fkey",
        );
        await owner.query(
          "update app.provider_campaigns set provider_connection_id=$2 where id=$1",
          [missingConnection.providerCampaignId, randomUUID()],
        );
      },
      async () => {
        await owner.query(
          "update app.provider_campaigns set provider_connection_id=$2 where id=$1",
          [missingConnection.providerCampaignId, actor.connectionId],
        );
        await owner.query(
          `alter table app.provider_campaigns
             add constraint provider_campaigns_provider_connection_id_fkey
             foreign key (provider_connection_id) references app.provider_connections(id) on delete restrict`,
        );
      },
    );
    verificationStage = "connection_unconfigured";
    await runAdmissionRace(
      unconfigured,
      owner,
      first,
      "lifecycle_unavailable",
      () =>
        owner.query(
          "update app.provider_connections set last_health_check_at=null where id=$1",
          [actor.connectionId],
        ),
      () =>
        owner.query(
          "update app.provider_connections set last_health_check_at=now() where id=$1",
          [actor.connectionId],
        ),
    );

    verificationStage = "success_run";
    const successRequest = await runDuplicateDelivery(
      success,
      first,
      second,
      randomUUID(),
    );
    verificationStage = "success_finalize";
    const prepared = await first.finalizeSendingLaunch({
      transitionId: success.transitionId,
      requestId: successRequest,
      desiredGeneration: 1,
    });
    if ((prepared as { outcome?: string }).outcome !== "prepared")
      throw new Error("composed_finalization_failed");
    const armed = await owner.query<{
      command_count: string;
      desired_state: string;
      launch_state: string;
      observed_state: string | null;
    }>(
      `select p.desired_state,p.launch_state,p.observed_state,
         count(o.id)::text as command_count
       from app.provider_campaigns p
       join app.provider_campaign_transitions t on t.provider_campaign_id=p.id
       left join app.outbox_events o on o.aggregate_id=t.id
         and o.event_type='provena/provider-command.execute.requested.v1'
       where p.id=$1 and t.id=$2
       group by p.id`,
      [success.providerCampaignId, success.transitionId],
    );
    if (
      armed.rows[0]?.desired_state !== "active" ||
      armed.rows[0]?.launch_state !== "created" ||
      armed.rows[0]?.observed_state !== "inactive" ||
      armed.rows[0]?.command_count !== "1"
    )
      throw new Error("composed_finalization_not_armed_once");

    verificationStage = "simultaneous_day_ledger";
    const ledgerNow = new Date();
    const [openedByFirst, openedBySecond] = await Promise.all([
      workerOne.query<{
        value: { ledgerId?: string; outcome?: string; policyDay?: string };
      }>("select private.ensure_mailbox_send_ledger($1,$2) as value", [
        success.providerCampaignId,
        ledgerNow,
      ]),
      workerTwo.query<{
        value: { ledgerId?: string; outcome?: string; policyDay?: string };
      }>("select private.ensure_mailbox_send_ledger($1,$2) as value", [
        success.providerCampaignId,
        ledgerNow,
      ]),
    ]);
    const firstLedger = openedByFirst.rows[0]?.value,
      secondLedger = openedBySecond.rows[0]?.value;
    const ledgerCount = await owner.query<{ count: string }>(
      "select count(*)::text from app.mailbox_send_ledger where sending_inbox_id=$1",
      [success.inboxId],
    );
    if (
      firstLedger?.outcome !== "ready" ||
      secondLedger?.outcome !== "ready" ||
      firstLedger.ledgerId !== secondLedger.ledgerId ||
      firstLedger.policyDay === undefined ||
      ledgerCount.rows[0]?.count !== "1"
    )
      throw new Error("simultaneous_day_ledger_not_converged");

    verificationStage = "day_control_claim_settlement_race";
    const authorization = await workerOne.query<{ transition_id: string }>(
      `select transition_id from private.request_provider_campaign_day_authorization(
         $1,$2::date,1)`,
      [success.providerCampaignId, firstLedger.policyDay],
    );
    const authorizationId = authorization.rows[0]?.transition_id,
      dayRequestId = randomUUID();
    if (authorizationId === undefined)
      throw new Error("day_authorization_missing");
    await workerOne.query(
      `select * from private.enqueue_provider_campaign_control(
         $1,$2,'provider_campaign_transition',$3,'configure_day',repeat('f',64),1)`,
      [dayRequestId, success.providerCampaignId, authorizationId],
    );
    const [firstClaim, secondClaim] = await Promise.all([
      workerOne.query<{
        outcome: string;
        owner_token: string;
        owner_generation: string;
        effect_token: string;
        effect_generation: string;
      }>(
        "select * from private.claim_provider_campaign_control($1,$2,$3,120)",
        [dayRequestId, randomUUID(), randomUUID()],
      ),
      workerTwo.query<{
        outcome: string;
        owner_token: string;
        owner_generation: string;
        effect_token: string;
        effect_generation: string;
      }>(
        "select * from private.claim_provider_campaign_control($1,$2,$3,120)",
        [dayRequestId, randomUUID(), randomUUID()],
      ),
    ]);
    const firstClaimRow = firstClaim.rows[0],
      secondClaimRow = secondClaim.rows[0],
      winner =
        firstClaimRow?.outcome === "claimed" ? firstClaimRow : secondClaimRow,
      loser =
        firstClaimRow?.outcome === "claimed" ? secondClaimRow : firstClaimRow;
    if (winner?.outcome !== "claimed" || loser?.outcome !== "in_flight")
      throw new Error("day_control_claim_not_exclusive");
    const settlementParameters = [
      dayRequestId,
      winner.owner_token,
      winner.owner_generation,
      winner.effect_token,
      winner.effect_generation,
    ];
    const [settledByFirst, settledBySecond] = await Promise.all([
      workerOne.query<{ value: { outcome: string } }>(
        "select private.settle_sending_day_control($1,$2,$3,$4,$5,'not_dispatched','not_dispatched',null,null) as value",
        settlementParameters,
      ),
      workerTwo.query<{ value: { outcome: string } }>(
        "select private.settle_sending_day_control($1,$2,$3,$4,$5,'not_dispatched','not_dispatched',null,null) as value",
        settlementParameters,
      ),
    ]);
    if (
      [
        settledByFirst.rows[0]?.value.outcome,
        settledBySecond.rows[0]?.value.outcome,
      ]
        .sort()
        .join(",") !== "settled,stale"
    )
      throw new Error("day_control_settlement_not_exclusive");

    verificationStage = "race_run";
    const racedRequest = await runDuplicateDelivery(
      raced,
      first,
      second,
      randomUUID(),
    );
    verificationStage = "race_lock";
    await pauseSession.query("begin");
    await pauseSession.query(
      "select id from app.campaigns where id=$1 for update",
      [raced.campaignId],
    );
    verificationStage = "race_finalize_start";
    const finalizing = createSendingLaunchRepository(
      queryExecutor(finalizeSession),
    ).finalizeSendingLaunch({
      transitionId: raced.transitionId,
      requestId: racedRequest,
      desiredGeneration: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    verificationStage = "race_pause";
    await pauseSession.query("set local role provena_web");
    const paused = await pauseSession.query<{ outcome: string }>(
      "select outcome from private.pause_campaign($1,$2,$3,0,$4)",
      [actor.memberId, actor.authUserId, raced.campaignId, randomUUID()],
    );
    await pauseSession.query("commit");
    verificationStage = "race_finalize_wait";
    const stale = await finalizing;
    if (
      paused.rows[0]?.outcome !== "paused" ||
      (stale as { outcome?: string }).outcome !== "stale"
    )
      throw new Error("pause_finalize_race_failed");

    verificationStage = "verify_state";
    const state = await owner.query<{
      desired_generation: string;
      desired_state: string;
      provider_mapping_id: string | null;
      state: string;
    }>(
      `select p.desired_generation::text,p.desired_state,p.provider_mapping_id,t.state
     from app.provider_campaigns p join app.provider_campaign_transitions t
       on t.provider_campaign_id=p.id where p.id=$1 and t.id=$2`,
      [raced.providerCampaignId, raced.transitionId],
    );
    const row = state.rows[0];
    if (
      row?.desired_generation !== "2" ||
      row.desired_state !== "paused" ||
      row.provider_mapping_id !== null ||
      row.state !== "superseded"
    )
      throw new Error("stale_finalize_overwrote_pause");
    console.log("sending_launch_recovery_verified");
  } finally {
    await pauseSession.query("rollback").catch(() => undefined);
    await owner.query("reset role").catch(() => undefined);
    await owner
      .query("revoke provena_web, provena_worker from postgres")
      .catch(() => undefined);
    await Promise.allSettled([
      owner.end(),
      workerOne.end(),
      workerTwo.end(),
      pauseSession.end(),
      finalizeSession.end(),
    ]);
  }
}

async function runCli(arguments_: readonly string[]) {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  const [url, ...unexpected] = normalized;
  if (
    url === undefined ||
    unexpected.length !== 0 ||
    !/^postgres(?:ql)?:\/\/[^@]+@127[.]0[.]0[.]1:(?!54322(?:\/|$))\d+\//u.test(
      url,
    )
  ) {
    console.error(
      "Usage: pnpm test:sending-launch-recovery -- <disposable-local-database-url>",
    );
    return 2;
  }
  databaseUrl = url;
  try {
    await verifySendingLaunchRecovery();
    return 0;
  } catch (error: unknown) {
    const database =
      typeof error === "object" && error !== null
        ? (error as { code?: unknown; constraint?: unknown })
        : {};
    const code =
      error instanceof Error && /^[a-z_]+$/u.test(error.message)
        ? error.message
        : `${verificationStage}_failed`;
    const sqlState = typeof database.code === "string" ? database.code : "none";
    const constraint =
      typeof database.constraint === "string" ? database.constraint : "none";
    console.error(`${code}:${sqlState}:${constraint}`);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
