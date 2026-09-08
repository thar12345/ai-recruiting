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
  readonly inboxId: string;
  readonly outboxEventId: string;
  readonly providerCampaignId: string;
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
       status,config_json,capabilities_json,connected_at,created_by_member_id)
     values ($1,'instantly','global','global','Synthetic Instantly','connected','{}','{}',now(),$2)`,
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
       provisioning_started_at,created_by_member_id)
     values ($1,$2,$3,$4::extensions.citext,'warming',now()-interval '30 days',
       now()-interval '29 days',$5)`,
    [
      domainId,
      actor.companyId,
      roleId,
      `snd06-${ordinal}.example`,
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
  verificationStage = `launch_campaign_${ordinal}`;
  await owner.query(
    `update app.campaigns set status='launched',current_version_id=$2,launched_version_id=$2,
       launched_at=now(),client_reviewed_version_id=$2,client_reviewed_by_member_id=$3,
       client_reviewed_at=now() where id=$1`,
    [campaignId, versionId, actor.memberId],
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
    inboxId,
    outboxEventId: row.outbox_event_id,
    providerCampaignId,
    transitionId,
  };
}

function immediateProvider(externalId: string) {
  let snapshot: SendingCampaignSnapshot | null = null,
    creates = 0;
  const provider: Pick<
    SendingCampaignPort,
    "createCampaign" | "readCampaign" | "listCampaigns"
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
    "createCampaign" | "readCampaign" | "listCampaigns"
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

async function runWarmupDowngrade(
  fixture: Fixture,
  owner: Client,
  store: ReturnType<typeof createSendingLaunchRepository>,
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
  await owner.query(
    "update app.sending_inboxes set warmup_health_score=0 where id=$1",
    [fixture.inboxId],
  );
  release.release();
  const held = await raced;
  const queued = await owner.query<{ state: string }>(
    "select state from app.provider_campaign_control_requests where id=$1",
    [fixture.outboxEventId],
  );
  if (
    held.outcome !== "blocked" ||
    held.reason !== "held" ||
    fake.createCount() !== 0 ||
    queued.rows[0]?.state !== "queued"
  )
    throw new Error("warmup_downgrade_not_fenced");
  await owner.query(
    "update app.sending_inboxes set warmup_health_score=99 where id=$1",
    [fixture.inboxId],
  );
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
      downgraded = await seedFixture(owner, 3);
    verificationStage = "set_roles";
    await Promise.all([
      workerOne.query("set role provena_worker"),
      workerTwo.query("set role provena_worker"),
      pauseSession.query("set role provena_migrator"),
      finalizeSession.query("set role provena_worker"),
    ]);
    const first = createSendingLaunchRepository(queryExecutor(workerOne)),
      second = createSendingLaunchRepository(queryExecutor(workerTwo));

    verificationStage = "warmup_downgrade";
    await runWarmupDowngrade(downgraded, owner, first);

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
