import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

import {
  campaignNewLeadCeiling,
  runEnrichmentMember,
  runSendingReleaseSweep,
  type CampaignBodySanitizerPort,
  type SendingCampaignPort,
  type SendingCampaignSnapshot,
} from "@provena/application";
import {
  campaignMemberEnrichmentRequestedSchema,
  outboxEventEnvelopeSchema,
  providerCampaignLaunchRequestedEnvelopeSchema,
} from "@provena/contracts";
import {
  createDatabase,
  sendingDayAuthorizationStoreFor,
  sendingReleaseStoreFor,
  type Database,
} from "@provena/database";
import { FakeContactEnrichmentProvider } from "@provena/testkit";
import { FakeCrustCapabilityDiscovery } from "@provena/testkit/crust-capability-discovery-fake";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import { createLaunchCampaign } from "../src/inngest/launch-campaign.js";
import { enrichPublication } from "../src/inngest/enrich-publication.js";
import { createProviderCampaignControlRunner } from "../src/lib/sending-day-control.js";

const failureMessage =
  "The provider-free Outreach production-port journey failed.";

type Fixture = Readonly<{
  authId: string;
  memberId: string;
  companyId: string;
  roleId: string;
  brainId: string;
  brainVersionId: string;
  campaignId: string;
  campaignVersionId: string;
  personId: string;
  candidacyId: string;
  sendingDomainId: string;
  sendingInboxId: string;
  instantlyConnectionId: string;
  crustConnectionId: string;
  discoveryCorrelationId: string;
  webhookInboxId: string;
}>;

type PolicySnapshot = Readonly<{
  sendTimeZone: string;
  sendWeekdays: number[];
  windowStartMinute: number;
  windowEndMinute: number;
  updatedAtMicros: string;
}>;

type HarnessTime = Readonly<{
  now: () => Date;
  policy: PolicySnapshot;
}>;

function fixture(): Fixture {
  return Object.freeze({
    authId: randomUUID(),
    memberId: randomUUID(),
    companyId: randomUUID(),
    roleId: randomUUID(),
    brainId: randomUUID(),
    brainVersionId: randomUUID(),
    campaignId: randomUUID(),
    campaignVersionId: randomUUID(),
    personId: randomUUID(),
    candidacyId: randomUUID(),
    sendingDomainId: randomUUID(),
    sendingInboxId: randomUUID(),
    instantlyConnectionId: randomUUID(),
    crustConnectionId: randomUUID(),
    discoveryCorrelationId: randomUUID(),
    webhookInboxId: randomUUID(),
  });
}

function connection(url: string, name: string) {
  return new Client({
    application_name: name,
    connectionString: url,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

const sanitizer: CampaignBodySanitizerPort = Object.freeze({
  sanitizeBody(body: string) {
    const text = body.replaceAll(/<[^>]+>/gu, "").trim();
    return text === ""
      ? { ok: false as const, refusals: [{ code: "body_empty" as const }] }
      : {
          ok: true as const,
          html: body,
          model: [
            {
              kind: "paragraph" as const,
              children: [{ kind: "text" as const, text }],
            },
          ],
          links: [],
          variables: body.includes("{first_name}")
            ? (["{first_name}"] as const)
            : [],
        };
  },
});

/** Stateful transport fake: every mutation still passes the production effect owner. */
class FakeSendingProvider {
  readonly provider = "instantly" as const;
  readonly calls: string[] = [];
  private campaign: SendingCampaignSnapshot | null = null;
  private leads = new Map<
    string,
    Readonly<{
      campaignId: string;
      enrollmentId: string;
      status: "active" | "paused" | "completed";
    }>
  >();

  campaignExternalId() {
    assert.ok(this.campaign);
    return this.campaign.id;
  }

  private accepted(value: SendingCampaignSnapshot) {
    return Promise.resolve({ outcome: "accepted" as const, value });
  }

  createCampaign(input: Parameters<SendingCampaignPort["createCampaign"]>[0]) {
    this.calls.push("createCampaign");
    this.campaign = Object.freeze({
      id: randomUUID(),
      name: input.name,
      status: "draft",
      rawStatus: 0,
      mailboxEmails: [input.mailboxEmail],
      dailyLimit: input.day.totalDailyLimit,
      dailyMaxLeads: campaignNewLeadCeiling(input.day.totalDailyLimit),
      day: input.day,
      stopOnReply: true,
      openTracking: false,
      linkTracking: false,
      unsubscribeHeader: false,
      sequences: input.copy.sequences,
    });
    return this.accepted(this.campaign);
  }

  readCampaign(id: string) {
    this.calls.push("readCampaign");
    if (this.campaign?.id !== id)
      return Promise.resolve({
        outcome: "not_dispatched" as const,
        reasonCode: "provider_campaign_missing",
      });
    return this.accepted(this.campaign);
  }

  listCampaigns() {
    this.calls.push("listCampaigns");
    return Promise.resolve({
      outcome: "accepted" as const,
      value: {
        items: this.campaign === null ? [] : [this.campaign],
        nextCursor: null,
        pagination: "exhausted" as const,
      },
    });
  }

  pauseCampaign(id: string) {
    this.calls.push("pauseCampaign");
    if (this.campaign?.id === id)
      this.campaign = Object.freeze({
        ...this.campaign,
        status: "paused",
        rawStatus: 2,
      });
    return this.readCampaign(id);
  }

  updateCampaignSequence(
    input: Parameters<SendingCampaignPort["updateCampaignSequence"]>[0],
  ) {
    this.calls.push("updateCampaignSequence");
    if (this.campaign?.id === input.campaignId)
      this.campaign = Object.freeze({
        ...this.campaign,
        sequences: input.copy.sequences,
      });
    return this.readCampaign(input.campaignId);
  }

  configureCampaignDay(
    input: Parameters<SendingCampaignPort["configureCampaignDay"]>[0],
  ) {
    this.calls.push("configureCampaignDay");
    if (this.campaign?.id === input.campaignId)
      this.campaign = Object.freeze({
        ...this.campaign,
        dailyLimit: input.day.totalDailyLimit,
        dailyMaxLeads: input.day.totalDailyLimit,
        day: input.day,
      });
    return this.readCampaign(input.campaignId);
  }

  activateCampaign(id: string) {
    this.calls.push("activateCampaign");
    if (this.campaign?.id === id)
      this.campaign = Object.freeze({
        ...this.campaign,
        status: "active",
        rawStatus: 1,
      });
    return this.readCampaign(id);
  }

  async addLeads(
    input: Parameters<SendingCampaignPort["addLeads"]>[0],
    _context: Parameters<SendingCampaignPort["addLeads"]>[1],
    dispatch: Parameters<SendingCampaignPort["addLeads"]>[2],
  ) {
    this.calls.push("addLeads");
    assert.equal((await dispatch()).outcome, "marked");
    for (const lead of input.leads)
      this.leads.set(lead.email, {
        campaignId: input.campaignId,
        enrollmentId: lead.enrollmentId,
        status: "active",
      });
    return {
      outcome: "accepted" as const,
      value: {
        requested: input.leads.length,
        uploaded: input.leads.length,
        skipped: 0,
        created: input.leads.map((lead, index) => ({
          id: `lead-${index}-${lead.enrollmentId}`,
          email: lead.email,
          index,
        })),
      },
    };
  }

  listLeads(request: Parameters<SendingCampaignPort["listLeads"]>[0]) {
    this.calls.push("listLeads");
    return Promise.resolve({
      outcome: "accepted" as const,
      value: {
        items: request.emails.flatMap((email) => {
          const lead = this.leads.get(email);
          return lead === undefined
            ? []
            : [
                {
                  id: `lead-${email}`,
                  campaignId: lead.campaignId,
                  email,
                  enrollmentId: lead.enrollmentId,
                  rawStatus:
                    lead.status === "active"
                      ? 1
                      : lead.status === "paused"
                        ? 2
                        : 3,
                  status: lead.status,
                  replyCount: 0,
                  interestStatus: null,
                  lastStep: null,
                },
              ];
        }),
        nextCursor: null,
        pagination: "exhausted" as const,
      },
    });
  }

  async stopLead(input: Parameters<SendingCampaignPort["stopLead"]>[0]) {
    this.calls.push("stopLead");
    const prior = this.leads.get(input.email);
    assert.ok(prior);
    this.leads.set(input.email, { ...prior, status: "paused" });
    return {
      outcome: "accepted" as const,
      value: { acknowledged: true as const },
    };
  }

  async resumeLead(input: Parameters<SendingCampaignPort["resumeLead"]>[0]) {
    this.calls.push("resumeLead");
    const prior = this.leads.get(input.email);
    assert.ok(prior);
    this.leads.set(input.email, { ...prior, status: "active" });
    return {
      outcome: "accepted" as const,
      value: { acknowledged: true as const },
    };
  }
}

async function seed(owner: Client, f: Fixture): Promise<HarnessTime> {
  await owner.query("reset role");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      f.authId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    const observed = await owner.query<{ observed_at: Date }>(
      "select transaction_timestamp() as observed_at",
    );
    const observedAt = observed.rows[0]?.observed_at;
    assert.ok(observedAt instanceof Date);
    const monotonicOrigin = performance.now();
    const utcHour = observedAt.getUTCHours();
    const offset = 12 - utcHour;
    const sendTimeZone =
      offset === 0
        ? "Etc/UTC"
        : offset > 0
          ? `Etc/GMT-${offset}`
          : `Etc/GMT+${Math.abs(offset)}`;
    const policies = await owner.query<{
      sendTimeZone: string;
      sendWeekdays: number[];
      windowStartMinute: number;
      windowEndMinute: number;
      updatedAtMicros: string;
    }>(
      `select send_time_zone as "sendTimeZone",
        send_weekdays as "sendWeekdays",
        window_start_minute as "windowStartMinute",
        window_end_minute as "windowEndMinute",
        (extract(epoch from updated_at)*1000000)::bigint::text as "updatedAtMicros"
       from app.sending_policy where id`,
    );
    assert.equal(policies.rows.length, 1);
    const policy = policies.rows[0]!;
    await owner.query(
      `update app.sending_policy
          set send_time_zone=$1,send_weekdays='{1,2,3,4,5,6,7}'::smallint[],
              window_start_minute=0,window_end_minute=1439,
              updated_at=transaction_timestamp()
        where id`,
      [sendTimeZone],
    );
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name) values($1,$2,$3,'SND19 Journey CPL')",
      [f.memberId, f.authId, `snd19-${f.memberId}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1,'SND19 Journey Company',$2,'America/Chicago',$3)",
      [f.companyId, `snd19-${f.companyId}`, f.memberId],
    );
    await owner.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1,$2,'SND19 Journey Role','active','America/Chicago',$3)",
      [f.roleId, f.companyId, f.memberId],
    );
    await owner.query("insert into app.role_brains(id,role_id) values($1,$2)", [
      f.brainId,
      f.roleId,
    ]);
    await owner.query(
      "insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values($1,$2,1,'human_edit',1,'snd19-journey','{}',$3)",
      [f.brainVersionId, f.brainId, f.memberId],
    );
    await owner.query(
      "update app.role_brains set current_version_id=$2,latest_approved_version_id=$2 where id=$1",
      [f.brainId, f.brainVersionId],
    );
    await owner.query(
      "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1,$2,$3,$4)",
      [f.campaignId, f.companyId, f.roleId, f.memberId],
    );
    await owner.query(
      "insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values($1,$2,$3,1,1,$4,'cpl_edited',repeat('a',64))",
      [f.campaignVersionId, f.campaignId, f.companyId, f.memberId],
    );
    await owner.query(
      "insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values($1,1,0,'A synthetic opportunity','<p>Hello {first_name}.</p>','[\"{first_name}\"]'),($1,2,3,null,'<p>Synthetic follow-up.</p>','[]')",
      [f.campaignVersionId],
    );
    await owner.query(
      "update app.campaigns set current_version_id=$2,client_reviewed_version_id=$2,client_reviewed_by_member_id=$3,client_reviewed_at=now() where id=$1",
      [f.campaignId, f.campaignVersionId, f.memberId],
    );
    await owner.query(
      "insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values($1,'instantly','global','global','SND19 fake Instantly','connected','{}','{}',now(),now(),$2)",
      [f.instantlyConnectionId, f.memberId],
    );
    await owner.query(
      "insert into app.provider_connections(id,provider,scope_type,scope_key,display_name,status,config_json,capabilities_json,connected_at,last_health_check_at,created_by_member_id) values($1,'crust','global','global','SND19 fake Crust','degraded','{}','{}',null,now(),$2)",
      [f.crustConnectionId, f.memberId],
    );
    await owner.query(
      `insert into app.webhook_inbox(id,provider_connection_id,provider,
        external_event_id,event_type,payload_json,payload_sha256,
        signature_verified_at,received_at,next_attempt_at,retention_expires_at,
        correlation_id)
       values($1,$2,'instantly',$3,'snd19_journey','{}',repeat('f',64),
        now(),now(),now(),now()+interval '7 days',$4)`,
      [
        f.webhookInboxId,
        f.instantlyConnectionId,
        `snd19-${f.webhookInboxId}`,
        randomUUID(),
      ],
    );
    await owner.query(
      "insert into app.sending_domains(id,company_id,role_id,domain_name,status,ordered_at,provisioning_started_at,provider_connection_id,created_by_member_id) values($1,$2,$3,$4,'warming',now()-interval '30 days',now()-interval '29 days',$5,$6)",
      [
        f.sendingDomainId,
        f.companyId,
        f.roleId,
        `snd19-${f.roleId}.example.test`,
        f.instantlyConnectionId,
        f.memberId,
      ],
    );
    await owner.query(
      "insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,first_name,last_name,title,warmup_status,warmup_enabled,warmup_started_at,warmup_health_score,health_status,provider_connection_id) values($1,$2,$3,'sender',$4,'Synthetic','Sender','Recruiter','ready',true,now()-interval '500 hours',99,'healthy',$5)",
      [
        f.sendingInboxId,
        f.sendingDomainId,
        f.companyId,
        `sender@snd19-${f.roleId}.example.test`,
        f.instantlyConnectionId,
      ],
    );
    await owner.query(
      "insert into app.people(id,full_name) values($1,'Synthetic Journey Person')",
      [f.personId],
    );
    await owner.query(
      "insert into app.person_identifiers(person_id,kind,raw_value,normalized_value,is_primary,first_seen_at,last_seen_at) values($1,'linkedin_url',$2,$3,true,now(),now())",
      [
        f.personId,
        `https://www.linkedin.com/in/${f.personId}`,
        `linkedin.com/in/${f.personId}`,
      ],
    );
    const eventId = randomUUID();
    await owner.query(
      "insert into app.candidacies(id,role_id,person_id,current_pipeline_state,current_state_event_id,surfaced_at) values($1,$2,$3,'surfaced',$4,now())",
      [f.candidacyId, f.roleId, f.personId, eventId],
    );
    await owner.query(
      "insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,company_id,from_state,to_state,actor_kind,source_type,occurred_at) values($1,$2,1,$3,$4,null,'surfaced','system','snd19_journey',now())",
      [eventId, f.candidacyId, f.roleId, f.companyId],
    );
    const transitioned = await owner.query<{ outcome: string }>(
      "select outcome from private.transition_candidate($1,'cpl_approved','member',$2,null,null,null,'review_action',null,null,null,now(),null,null,null)",
      [f.candidacyId, f.memberId],
    );
    assert.equal(transitioned.rows[0]?.outcome, "transitioned");
    await owner.query("commit");
    return {
      now: () =>
        // Keep the application clock on the database timeline. A small bounded
        // lead covers the round-trip between PostgreSQL's millisecond-truncated
        // lease start and the parser's immediate post-query sample; both timing
        // contracts explicitly allow up to five seconds of future request skew.
        new Date(
          observedAt.valueOf() + (performance.now() - monotonicOrigin) + 250,
        ),
      policy,
    };
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}

function enrichmentDiscovery() {
  // The shared account fake carries Search, Profile and Contact capability
  // truth through the current production parser without making a request.
  return new FakeCrustCapabilityDiscovery();
}

function enrichmentProvider(f: Fixture) {
  const provider = new FakeContactEnrichmentProvider();
  provider.respondWith({
    kind: "response",
    status: 200,
    headers: { "x-credits-used": "1" },
    body: [
      {
        matched_on: `https://www.linkedin.com/in/${f.personId}`,
        match_type: "professional_network_profile_url",
        matches: [
          {
            confidence_score: 1,
            person_data: {
              contact: {
                personal_emails: [
                  {
                    email: `journey-${f.personId}@example.test`,
                    status: "deliverable",
                  },
                ],
              },
            },
          },
        ],
      },
    ],
  });
  return provider;
}

async function publicationAndEnrichment(
  owner: Client,
  web: Database,
  worker: Database,
  f: Fixture,
  now: () => Date,
) {
  const publication = await web.publishCampaignMembers({
    actorMemberId: f.memberId,
    actorAuthUserId: f.authId,
    roleId: f.roleId,
    candidacyIds: [f.candidacyId],
    idempotencyKey: randomUUID(),
    correlationId: f.discoveryCorrelationId,
  });
  assert.equal(publication.outcome, "published");
  if (publication.outcome !== "published") throw new Error(failureMessage);
  const ids = await owner.query<{ membership_id: string; request_id: string }>(
    `select membership.id::text as membership_id,outbox.id::text as request_id
     from app.campaign_memberships membership
     join app.outbox_events outbox on outbox.aggregate_type='campaign_publication_batch'
       and outbox.aggregate_id=membership.publication_batch_id
       and outbox.event_type='provena/publication.enrich.requested.v1'
     where membership.publication_batch_id=$1`,
    [publication.batchId],
  );
  assert.equal(ids.rows.length, 1);
  const row = ids.rows[0]!;
  const intent = await worker.loadEnrichmentIntent({
    batchId: publication.batchId,
    requestOutboxId: row.request_id,
  });
  assert.equal(intent.outcome, "available");
  if (intent.outcome !== "available") throw new Error(failureMessage);

  const events: unknown[] = [];
  const steps = {
    run: async (_id: string, operation: () => Promise<unknown>) => operation(),
    sendEvent: async (_id: string, event: unknown) => {
      events.push(event);
      return { ids: [randomUUID()] };
    },
  };
  const fanout = await enrichPublication(
    worker,
    steps,
    intent.intent.envelope,
    enrichmentDiscovery(),
    now,
    randomUUID,
  );
  assert.equal(fanout.outcome, "completed");
  assert.equal(events.length, 1);
  const event = campaignMemberEnrichmentRequestedSchema.parse(
    (events[0] as { data: unknown }).data,
  );
  const enriched = await runEnrichmentMember(
    { store: worker, provider: enrichmentProvider(f) },
    {
      target: {
        kind: "child",
        workItemId: event.workItemId,
        membershipId: event.membershipId,
        generation: event.generation,
        requestOutboxId: event.requestOutboxId,
      },
      expectedDeliveryOrdinal: event.deliveryOrdinal,
      correlationId: event.correlationId,
    },
    { now },
  );
  assert.equal(enriched.outcome, "settled");
  const state = await owner.query<{ status: string }>(
    "select status::text from app.campaign_memberships where id=$1",
    [row.membership_id],
  );
  assert.equal(state.rows[0]?.status, "email_eligible");
  return { batchId: publication.batchId, membershipId: row.membership_id };
}

async function launchAndRelease(
  owner: Client,
  web: Database,
  worker: Database,
  f: Fixture,
  provider: FakeSendingProvider,
  now: () => Date,
) {
  const requested = await web.launchCampaign({
    actorMemberId: f.memberId,
    actorAuthUserId: f.authId,
    campaignId: f.campaignId,
    correlationId: randomUUID(),
    expectedLockVersion: null,
  });
  assert.equal(requested.outcome, "launched");
  const events = await owner.query<{
    aggregate_id: string;
    desired_generation: string;
    outbox_id: string;
    payload_json: unknown;
    provider_campaign_id: string;
    transition_id: string;
  }>(
    `select outbox.id::text as outbox_id,outbox.aggregate_id::text as aggregate_id,
       outbox.payload_json,transition.id::text as transition_id,
       transition.provider_campaign_id::text as provider_campaign_id,
       transition.desired_generation::text as desired_generation
     from app.outbox_events as outbox
     join app.provider_campaign_transitions as transition
       on transition.id=outbox.aggregate_id
     where aggregate_type='provider_campaign_transition'
       and event_type='provena/provider-campaign.launch.requested.v1'
       and outbox.payload_json->>'roleId'=$1
     order by outbox.created_at,outbox.id`,
    [f.roleId],
  );
  assert.equal(events.rows.length, 1);
  const event = events.rows[0]!;
  const envelope = providerCampaignLaunchRequestedEnvelopeSchema.parse(
    event.payload_json,
  );
  assert.deepEqual(
    {
      aggregateId: event.aggregate_id,
      companyId: envelope.companyId,
      generation: event.desired_generation,
      outboxEventId: envelope.outboxEventId,
      providerCampaignId: event.provider_campaign_id,
      recordId: envelope.recordId,
      roleId: envelope.roleId,
      transitionId: event.transition_id,
    },
    {
      aggregateId: event.transition_id,
      companyId: f.companyId,
      generation: "1",
      outboxEventId: event.outbox_id,
      providerCampaignId: event.provider_campaign_id,
      recordId: event.transition_id,
      roleId: f.roleId,
      transitionId: event.transition_id,
    },
  );
  const inngest = new (await import("inngest")).Inngest({
    id: "snd19-journey",
    isDev: true,
    fetch: async () => {
      throw new Error("snd19_network_forbidden");
    },
  });
  const { InngestTestEngine } = await import("@inngest/test");
  const launchFunction = createLaunchCampaign(
    inngest,
    worker,
    provider as unknown as Pick<
      SendingCampaignPort,
      | "createCampaign"
      | "updateCampaignSequence"
      | "readCampaign"
      | "listCampaigns"
    >,
    sanitizer,
    now,
  );
  const prepared = await new InngestTestEngine({
    function: launchFunction,
  }).execute({
    events: [
      { name: "provena/provider-campaign.launch.requested.v1", data: envelope },
    ],
  });
  assert.equal(prepared.error, undefined);
  assert.deepEqual(prepared.result, { outcome: "prepared" });

  const providerCampaigns = await owner.query<{
    campaign_id: string;
    desired_generation: string;
    id: string;
    role_id: string;
    sending_inbox_id: string;
  }>(
    `select id::text,campaign_id::text,role_id::text,sending_inbox_id::text,
       desired_generation::text
     from app.provider_campaigns where role_id=$1 order by id`,
    [f.roleId],
  );
  assert.deepEqual(providerCampaigns.rows, [
    {
      campaign_id: f.campaignId,
      desired_generation: "1",
      id: event.provider_campaign_id,
      role_id: f.roleId,
      sending_inbox_id: f.sendingInboxId,
    },
  ]);

  const controlEvents = await owner.query<{
    campaign_id: string;
    desired_generation: string;
    payload_json: unknown;
    provider_campaign_id: string;
    provider_campaign_role_id: string;
    provider_desired_generation: string;
    provider_inbox_id: string;
    kind: "launch";
    outbox_aggregate_id: string;
    outbox_id: string;
    role_id: string;
    transition_id: string;
  }>(
    `select outbox.id::text as outbox_id,
       outbox.aggregate_id::text as outbox_aggregate_id,outbox.payload_json,
       transition.id::text as transition_id,transition.kind::text as kind,
       transition.provider_campaign_id::text as provider_campaign_id,
       transition.campaign_id::text as campaign_id,
       transition.role_id::text as role_id,
       transition.desired_generation::text as desired_generation,
       provider.role_id::text as provider_campaign_role_id,
       provider.sending_inbox_id::text as provider_inbox_id,
       provider.desired_generation::text as provider_desired_generation
     from app.outbox_events outbox
     join app.provider_campaign_transitions transition on transition.id=outbox.aggregate_id
     join app.provider_campaigns provider on provider.id=transition.provider_campaign_id
     where outbox.event_type='provena/provider-command.execute.requested.v1'
       and transition.role_id=$1 and transition.kind='launch'
     order by outbox.created_at,outbox.id`,
    [f.roleId],
  );
  assert.equal(controlEvents.rows.length, 1);
  const row = controlEvents.rows[0]!;
  const controlEnvelope = outboxEventEnvelopeSchema.parse(row.payload_json);
  assert.deepEqual(
    {
      campaignId: row.campaign_id,
      desiredGeneration: row.desired_generation,
      outboxAggregateId: row.outbox_aggregate_id,
      outboxEventId: controlEnvelope.outboxEventId,
      providerCampaignId: row.provider_campaign_id,
      providerCampaignRoleId: row.provider_campaign_role_id,
      providerDesiredGeneration: row.provider_desired_generation,
      providerInboxId: row.provider_inbox_id,
      recordId: controlEnvelope.recordId,
      roleId: row.role_id,
      transitionId: row.transition_id,
    },
    {
      campaignId: f.campaignId,
      desiredGeneration: "1",
      outboxAggregateId: row.transition_id,
      outboxEventId: row.outbox_id,
      providerCampaignId: event.provider_campaign_id,
      providerCampaignRoleId: f.roleId,
      providerDesiredGeneration: "1",
      providerInboxId: f.sendingInboxId,
      recordId: row.transition_id,
      roleId: f.roleId,
      transitionId: event.transition_id,
    },
  );
  const dayStore = sendingDayAuthorizationStoreFor(worker);
  const runner = createProviderCampaignControlRunner({
    store: dayStore,
    provider: provider as unknown as Pick<
      SendingCampaignPort,
      | "pauseCampaign"
      | "updateCampaignSequence"
      | "configureCampaignDay"
      | "activateCampaign"
      | "readCampaign"
    >,
    sanitizer,
    now,
  });
  const summary = await runner.execute({
    attempt: 1,
    command: "launch",
    envelope: row.payload_json as never,
    priorUnknownSettlement: null,
    transitionKind: row.kind,
  });
  assert.equal(summary.outcome, "blocked");
  const replayedSummary = await runner.execute({
    attempt: 2,
    command: "launch",
    envelope: row.payload_json as never,
    priorUnknownSettlement: null,
    transitionKind: row.kind,
  });
  assert.equal(replayedSummary.outcome, "blocked");
  const dayBoundary = await owner.query<{
    authorizationConfirmedAt: Date | null;
    authorizationControls: number;
    authorizationOutbox: number;
    authorizationState: string;
    controlCount: number;
    ledgerDay: string;
    transitionCount: number;
    transitionGeneration: string;
    transitionState: string;
  }>(
    `select provider.authorization_confirmed_at as "authorizationConfirmedAt",
       provider.authorization_state::text as "authorizationState",
       day_auth.ledger_day::text as "ledgerDay",
       day_auth.desired_generation::text as "transitionGeneration",
       day_auth.state::text as "transitionState",
       count(*) filter (where day_auth.id is not null)::integer as "transitionCount",
       (select count(*)::integer from app.provider_campaign_control_requests control
          where control.provider_campaign_id=provider.id) as "controlCount",
       (select count(*)::integer from app.provider_campaign_control_requests control
          where control.provider_campaign_id=provider.id
            and control.subject_id=day_auth.id) as "authorizationControls",
       (select count(*)::integer from app.outbox_events outbox
          where outbox.aggregate_type='provider_campaign_transition'
            and outbox.aggregate_id=day_auth.id) as "authorizationOutbox"
     from app.provider_campaigns provider
     join app.provider_campaign_transitions day_auth
       on day_auth.provider_campaign_id=provider.id
      and day_auth.kind='authorize_day'
     where provider.id=$1
     group by provider.id,day_auth.id`,
    [row.provider_campaign_id],
  );
  assert.deepEqual(dayBoundary.rows, [
    {
      authorizationConfirmedAt: null,
      authorizationControls: 0,
      authorizationOutbox: 0,
      authorizationState: "unverified",
      controlCount: 1,
      ledgerDay: now().toISOString().slice(0, 10),
      transitionCount: 1,
      transitionGeneration: "1",
      transitionState: "pending",
    },
  ]);

  const released = await runSendingReleaseSweep(
    {
      store: sendingReleaseStoreFor(worker),
      provider: provider as unknown as SendingCampaignPort,
    },
    {
      correlationId: randomUUID(),
      deadlineMs: 60_000,
      batchLimit: 10,
      campaignLimit: 10,
      memberLimit: 10,
      leaseSeconds: 60,
    },
    { ownerToken: randomUUID, effectToken: randomUUID, runId: randomUUID },
    { now },
  );
  assert.deepEqual(released, {
    batchesRecovered: 0,
    batchesReleased: 0,
    campaignsConsidered: 1,
    daysRenewed: 0,
    added: 0,
    ambiguous: 0,
    refused: 0,
    retryableFailures: 0,
    compositionInactive: 0,
    cancellationsOwed: 0,
    unavailable: 0,
  });
  const enrollment = await owner.query<{ count: number }>(
    `select count(*)::integer as count from app.sequence_enrollments enrollment
     join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
     where membership.role_id=$1`,
    [f.roleId],
  );
  assert.equal(enrollment.rows[0]?.count, 0);
  const inert = await owner.query<{
    controls: number;
    enrollments: number;
    observations: number;
  }>(
    `select
       (select count(*)::integer
          from app.enrollment_control_transitions as transition
          join app.sequence_enrollments as enrollment
            on enrollment.id=transition.sequence_enrollment_id
          join app.campaign_memberships as membership
            on membership.id=enrollment.campaign_membership_id
         where membership.role_id=$1) as controls,
       (select count(*)::integer
          from app.sequence_enrollments as enrollment
          join app.campaign_memberships as membership
            on membership.id=enrollment.campaign_membership_id
         where membership.role_id=$1) as enrollments,
       (select count(*)::integer
          from app.sending_observations as observation
         where observation.provider_connection_id=$2) as observations`,
    [f.roleId, f.instantlyConnectionId],
  );
  assert.deepEqual(inert.rows[0], {
    controls: 0,
    enrollments: 0,
    observations: 0,
  });
  const releaseArtifacts = await owner.query<{
    batches: number;
    batchMembers: number;
    cursors: number;
    effects: number;
    outbox: number;
    transitions: number;
  }>(
    `select
       (select count(*)::integer from app.send_release_batches
         where role_id=$1) as batches,
       (select count(*)::integer from app.send_release_batch_members as member
          join app.send_release_batches as batch on batch.id=member.release_batch_id
         where batch.role_id=$1) as "batchMembers",
       (select count(*)::integer from app.integration_sync_cursors
         where provider_connection_id=$2) as cursors,
       (select count(*)::integer from app.idempotency_records
         where scope='provider_effect:instantly'
           and idempotency_key like 'v1|instantly_leads_add|%') as effects,
       (select count(*)::integer from app.outbox_events as outbox
          join app.provider_campaign_transitions as transition
            on transition.id=outbox.aggregate_id
         where transition.role_id=$1 and transition.kind='leads_add') as outbox,
       (select count(*)::integer from app.provider_campaign_transitions
         where role_id=$1 and kind='leads_add') as transitions`,
    [f.roleId, f.instantlyConnectionId],
  );
  assert.deepEqual(releaseArtifacts.rows[0], {
    batches: 0,
    batchMembers: 0,
    cursors: 0,
    effects: 0,
    outbox: 0,
    transitions: 0,
  });
}

async function restorePolicy(owner: Client, policy: PolicySnapshot) {
  await owner.query("reset role");
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `update app.sending_policy
          set send_time_zone=$1,send_weekdays=$2::smallint[],
              window_start_minute=$3,window_end_minute=$4,
              updated_at=to_timestamp($5::numeric/1000000)
        where id`,
      [
        policy.sendTimeZone,
        policy.sendWeekdays,
        policy.windowStartMinute,
        policy.windowEndMinute,
        policy.updatedAtMicros,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}

async function clean(
  owner: Client,
  f: Fixture,
  policy: PolicySnapshot,
  ownsEnrichmentGate: boolean,
  ownsCrustTokenGate: boolean,
) {
  try {
    await owner.query("reset role");
    await owner.query("begin");
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "delete from app.audit_events where action='enrichment.discovery_observed' and resource_type='provider_connection' and resource_id=$1 and correlation_id=$2",
      [f.crustConnectionId, f.discoveryCorrelationId],
    );
    await owner.query(
      "delete from app.enrichment_attempts where person_id=$1",
      [f.personId],
    );
    await owner.query(
      "delete from app.enrichment_work_items where person_id=$1",
      [f.personId],
    );
    await owner.query("delete from app.campaign_memberships where role_id=$1", [
      f.roleId,
    ]);
    await owner.query(
      "delete from app.campaign_publication_batches where campaign_id=$1",
      [f.campaignId],
    );
    await owner.query(
      "delete from app.integration_sync_cursors where provider_connection_id=any($1::uuid[])",
      [[f.crustConnectionId, f.instantlyConnectionId]],
    );
    await owner.query(
      `delete from app.outbox_events
       where payload_json->>'roleId'=$1
          or aggregate_id=any($2::uuid[])`,
      [
        f.roleId,
        [
          f.roleId,
          f.campaignId,
          f.campaignVersionId,
          f.candidacyId,
          f.personId,
          f.sendingInboxId,
        ],
      ],
    );
    await owner.query(
      `delete from app.idempotency_records
       where resource_id=any($1::uuid[])
          or scope like '%'||$2::text||'%'`,
      [[f.roleId, f.campaignId, f.campaignVersionId, f.candidacyId], f.roleId],
    );
    // The launch runner allocates one settled provider-control request and its
    // receipt before current-day authorization reaches the deliberately empty
    // capability proof. `subject_id` and `provider_campaign_id` are not
    // fixture UUIDs, so
    // the generic column sweep below cannot identify these children after it
    // has removed the parent provider campaign. Remove them through the
    // still-live, exact Campaign relation first; otherwise replica-mode
    // cleanup leaves orphans that make the next backup restore fail its
    // deferred foreign keys.
    await owner.query(
      `delete from app.provider_campaign_control_settlement_receipts receipt
       using app.provider_campaign_control_requests control,
         app.provider_campaigns provider
       where receipt.request_id=control.id
         and control.provider_campaign_id=provider.id
         and provider.campaign_id=$1::uuid`,
      [f.campaignId],
    );
    await owner.query(
      `delete from app.provider_campaign_control_requests control
       using app.provider_campaigns provider
       where control.provider_campaign_id=provider.id
         and provider.campaign_id=$1::uuid`,
      [f.campaignId],
    );
    const remainingProviderControls = await owner.query<{ count: string }>(
      `select (
         (select count(*)
          from app.provider_campaign_control_requests control
          join app.provider_campaigns provider
            on provider.id=control.provider_campaign_id
          where provider.campaign_id=$1::uuid) +
         (select count(*)
          from app.provider_campaign_control_settlement_receipts receipt
          join app.provider_campaign_control_requests control
            on control.id=receipt.request_id
          join app.provider_campaigns provider
            on provider.id=control.provider_campaign_id
          where provider.campaign_id=$1::uuid)
       )::text as count`,
      [f.campaignId],
    );
    assert.equal(remainingProviderControls.rows[0]?.count, "0");
    const recognized = new Map<string, string>([
      ["company_id", f.companyId],
      ["role_id", f.roleId],
      ["campaign_id", f.campaignId],
      ["campaign_version_id", f.campaignVersionId],
      ["person_id", f.personId],
      ["candidacy_id", f.candidacyId],
      ["member_id", f.memberId],
      ["actor_member_id", f.memberId],
      ["created_by_member_id", f.memberId],
      ["published_by_member_id", f.memberId],
      ["sending_domain_id", f.sendingDomainId],
      ["sending_inbox_id", f.sendingInboxId],
      ["provider_connection_id", f.instantlyConnectionId],
      ["role_brain_id", f.brainId],
      ["auth_user_id", f.authId],
    ]);
    const columns = await owner.query<{
      column_name: string;
      table_name: string;
    }>(
      `select table_name,column_name from information_schema.columns
       where table_schema='app' and column_name=any($1::text[])
         and udt_schema='pg_catalog' and udt_name='uuid'
       order by table_name,column_name`,
      [[...recognized.keys()]],
    );
    const grouped = new Map<string, string[]>();
    for (const { table_name: table, column_name: column } of columns.rows) {
      const prior = grouped.get(table) ?? [];
      prior.push(column);
      grouped.set(table, prior);
    }
    for (const [table, ownedColumns] of grouped) {
      const values = ownedColumns.map((column) => recognized.get(column)!);
      const where = ownedColumns
        .map((column, index) => `"${column}"=$${index + 1}::uuid`)
        .join(" or ");
      await owner.query(`delete from app."${table}" where ${where}`, values);
    }
    await owner.query(
      "delete from app.provider_connections where id=$1::uuid",
      [f.crustConnectionId],
    );
    if (ownsEnrichmentGate) {
      await owner.query(
        `delete from app.enrichment_call_gate
         where singleton
           and permit_id is null and work_item_id is null
           and claim_token is null and acquired_at is null and expires_at is null
           and cooldown_until is null
         returning singleton`,
      );
    }
    if (ownsCrustTokenGate) {
      await owner.query(
        "delete from app.crust_token_rate_gate where singleton",
      );
    }
    await owner.query("reset role");
    await owner.query("delete from auth.users where id=$1", [f.authId]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  } finally {
    await restorePolicy(owner, policy);
  }
}

async function assertNoResidue(
  owner: Client,
  f: Fixture,
  policy: PolicySnapshot,
) {
  const residue = await owner.query<{
    audits: number;
    attempts: number;
    crustTokenGates: number;
    enrichmentGates: number;
    memberships: number;
    publications: number;
    workItems: number;
  }>(
    `select
       (select count(*)::integer from app.audit_events
         where action='enrichment.discovery_observed'
           and resource_type='provider_connection' and resource_id=$1
           and correlation_id=$5) as audits,
       (select count(*)::integer from app.enrichment_attempts
         where person_id=$2) as attempts,
       (select count(*)::integer from app.crust_token_rate_gate) as "crustTokenGates",
       (select count(*)::integer from app.enrichment_call_gate) as "enrichmentGates",
       (select count(*)::integer from app.enrichment_work_items
         where person_id=$2) as "workItems",
       (select count(*)::integer from app.campaign_memberships
         where role_id=$3) as memberships,
       (select count(*)::integer from app.campaign_publication_batches
         where campaign_id=$4) as publications`,
    [
      f.crustConnectionId,
      f.personId,
      f.roleId,
      f.campaignId,
      f.discoveryCorrelationId,
    ],
  );
  assert.deepEqual(residue.rows[0], {
    audits: 0,
    attempts: 0,
    crustTokenGates: 0,
    enrichmentGates: 0,
    workItems: 0,
    memberships: 0,
    publications: 0,
  });
  const restored = await owner.query<PolicySnapshot>(
    `select send_time_zone as "sendTimeZone",
      send_weekdays as "sendWeekdays",
      window_start_minute as "windowStartMinute",
      window_end_minute as "windowEndMinute",
      (extract(epoch from updated_at)*1000000)::bigint::text as "updatedAtMicros"
     from app.sending_policy where id`,
  );
  assert.deepEqual(restored.rows[0], policy);
}

export async function verifyOutreachProductionJourney() {
  const databaseUrl = resolveLocalDatabaseConnectionUrl();
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new Error(failureMessage);
  const owner = connection(databaseUrl, "snd19-production-journey-owner");
  const f = fixture();
  const provider = new FakeSendingProvider();
  let ownerStarted = false;
  let connected = false;
  let ownsCrustTokenGate = false;
  let ownsEnrichmentGate = false;
  let time: HarnessTime | null = null;
  let web: Database | null = null;
  let worker: Database | null = null;
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    assert.ok("state" in topology && topology.state === "ready");
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    ownerStarted = true;
    await owner.connect();
    connected = true;
    time = await seed(owner, f);
    // Warm-up alone does not prove that the provider has this sender identity.
    const email = `sender@snd19-${f.roleId}.example.test`;
    const mapping = await worker.recordSendingInboxProvisioned({
      sendingInboxId: f.sendingInboxId,
      externalId: email,
    });
    const identity = await owner.query<{ identity_revision: string }>(
      "select identity_revision::text from app.sending_inboxes where id=$1",
      [f.sendingInboxId],
    );
    assert.equal(identity.rows.length, 1);
    assert.equal(
      await worker.recordSendingMailboxIdentityObservation({
        sendingInboxId: f.sendingInboxId,
        identityRevision: identity.rows[0]!.identity_revision,
        providerMappingId: mapping.providerMappingId,
        email,
        firstName: "Synthetic",
        lastName: "Sender",
        observedAt: time.now(),
      }),
      "verified",
    );
    const initialGates = await owner.query<{
      crustTokenGates: number;
      enrichmentGates: number;
    }>(
      `select
         (select count(*)::integer from app.crust_token_rate_gate)
           as "crustTokenGates",
         (select count(*)::integer from app.enrichment_call_gate)
           as "enrichmentGates"`,
    );
    assert.deepEqual(initialGates.rows[0], {
      crustTokenGates: 0,
      enrichmentGates: 0,
    });
    ownsCrustTokenGate = true;
    ownsEnrichmentGate = true;
    await publicationAndEnrichment(owner, web, worker, f, time.now);
    await launchAndRelease(owner, web, worker, f, provider, time.now);
    assert.deepEqual(provider.calls, ["createCampaign", "readCampaign"]);
  } finally {
    try {
      await Promise.allSettled([web?.close(), worker?.close()]);
      if (connected && time !== null) {
        await clean(
          owner,
          f,
          time.policy,
          ownsEnrichmentGate,
          ownsCrustTokenGate,
        );
        await assertNoResidue(owner, f, time.policy);
      }
    } finally {
      try {
        if (ownerStarted) await owner.end();
      } finally {
        prepared.session.dispose();
      }
    }
  }
}
