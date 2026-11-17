import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { loadScopedSendingStagingTargetRuntimeConfig } from "./scoped-sending-staging-target.js";
import { sendingReleaseAuthorityClientConfig } from "./sending-release-authority.js";

export const stagingRolloverIds = Object.freeze({
  connection: "2f2b123e-aae4-423f-83ac-98b65bcd3b95",
  publicId: "141b6a55-249d-4463-b329-61be5f347e8a",
  workspace: "ee7906ba-0e84-47f6-94e7-674c68aac310",
  company: "932f046d-15d8-4bee-b023-5b21b9a70999",
  role: "f197985f-8d11-41ef-9322-2c2f41a49a10",
  campaign: "552171d5-5e2d-4d31-bf46-358db879db1b",
  domain: "927e0812-655d-409c-9be4-5b7c3b55e6d6",
  inbox: "ec0f862e-06b6-4c75-9eb1-00e8a88093b8",
  inboxMapping: "cfa2f722-5874-42f4-a587-b74db691d71d",
  providerCampaign: "bb1d9b7b-063a-4127-95d0-f23dc66e1ac8",
  campaignMapping: "86bc4067-60aa-4f4c-b41f-81a611cf9b27",
  failedCampaignA: "d26e2e36-b726-4c4d-a109-94218f8b35f6",
  failedCampaignB: "d9ed15bd-b23e-4b58-86a7-096e45b8ac70",
  queuedControlA: "1cb5b568-ab68-49d6-854d-c0201fbb7269",
  queuedControlB: "36504519-81aa-45a4-8de3-a8265a64b972",
  staleDayTransition: "872a328e-d5e7-4926-a0ce-afbd978d3a43",
  membership: "68577fb2-043b-44a9-93aa-447c5e8fa84a",
  person: "321ef9c5-e33b-4a92-b17a-2f62f8095b5a",
  contact: "a0714748-3f10-4aed-8309-65c7d39c4409",
});
const ids = stagingRolloverIds;
type RolloverIdentity = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
  correlationId: string;
  expectedWorkspaceId: typeof ids.workspace;
}>;
export type InstantlyStagingRolloverRequest = RolloverIdentity &
  (
    | Readonly<{ operation: "inspect" }>
    | Readonly<{
        operation: "archive";
        confirmQuiesced: true;
        confirmSuppressPriorTestRecipient?: true;
        confirmProviderPaused: true;
        confirmStagingGatesOff: true;
        evidenceObservedAt: string;
        deploymentSha: "26b175efc6e167ff310afa4078c2a30fae58e59e";
      }>
  );
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  );
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
export function parseInstantlyStagingRolloverRequest(
  value: unknown,
): InstantlyStagingRolloverRequest | null {
  if (
    !record(value) ||
    !uuid(value.actorMemberId) ||
    !uuid(value.actorAuthUserId) ||
    !uuid(value.correlationId) ||
    value.expectedWorkspaceId !== ids.workspace
  )
    return null;
  const identity = {
    actorMemberId: value.actorMemberId,
    actorAuthUserId: value.actorAuthUserId,
    correlationId: value.correlationId,
    expectedWorkspaceId: ids.workspace,
  };
  const keys = [
    "actorMemberId",
    "actorAuthUserId",
    "correlationId",
    "expectedWorkspaceId",
  ];
  if (
    (value.operation === undefined && exact(value, keys)) ||
    (value.operation === "inspect" && exact(value, [...keys, "operation"]))
  )
    return { ...identity, operation: "inspect" };
  if (
    value.operation !== "archive" ||
    !exact(value, [
      ...keys,
      "operation",
      "confirmQuiesced",
      "confirmProviderPaused",
      "confirmStagingGatesOff",
      "evidenceObservedAt",
      "deploymentSha",
      ...(value.confirmSuppressPriorTestRecipient === undefined
        ? []
        : ["confirmSuppressPriorTestRecipient"]),
    ]) ||
    (value.confirmSuppressPriorTestRecipient !== undefined &&
      value.confirmSuppressPriorTestRecipient !== true) ||
    value.confirmQuiesced !== true ||
    value.confirmProviderPaused !== true ||
    value.confirmStagingGatesOff !== true ||
    value.deploymentSha !== "26b175efc6e167ff310afa4078c2a30fae58e59e" ||
    typeof value.evidenceObservedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(
      value.evidenceObservedAt,
    ) ||
    !Number.isFinite(Date.parse(value.evidenceObservedAt))
  )
    return null;
  return {
    ...identity,
    operation: "archive",
    confirmQuiesced: true,
    ...(value.confirmSuppressPriorTestRecipient === true
      ? { confirmSuppressPriorTestRecipient: true as const }
      : {}),
    confirmProviderPaused: true,
    confirmStagingGatesOff: true,
    evidenceObservedAt: value.evidenceObservedAt,
    deploymentSha: value.deploymentSha,
  };
}
export interface RolloverDatabaseClient {
  connect(): Promise<unknown>;
  end(): Promise<void>;
  query(
    statement: string,
    parameters?: readonly unknown[],
  ): Promise<{ rows: readonly unknown[] }>;
}
function onlyRow(rows: readonly unknown[]): Record<string, unknown> {
  const row = rows[0];
  if (rows.length !== 1 || !record(row))
    throw new Error("rollover_invalid_result");
  return row;
}
function parseBlockers(rows: readonly unknown[]): string[] {
  const row = onlyRow(rows);
  const blockers: unknown = row.blockers;
  if (
    !exact(row, ["blockers"]) ||
    !Array.isArray(blockers) ||
    blockers.length > 80
  )
    throw new Error("rollover_invalid_inspection");
  const result: string[] = [];
  for (const value of blockers) {
    if (typeof value !== "string" || !/^[a-z_]+$/u.test(value))
      throw new Error("rollover_invalid_inspection");
    result.push(value);
  }
  return result;
}
// The two create controls are retained only with failed launch/join subjects.
// load_sending_launch_event_pre_scoped (20260914020000) refuses these before
// serialization/HTTP, and the current wrapper delegates to that guard. Retired
// alone is NOT proof: claim_provider_campaign_control can still claim a row.
// The exact additive schema revision admits only revoked, workspace-bound
// system-created Instantly history. Never replace its NULL creator with the
// operator: the canonical audit records who performed this archival instead.
// Disabling the retained runtime's provider gate records this specific health
// failure before workers drain. It does not change the connection's identity.
const connectionPredicateSql = `id='${ids.connection}' and provider='instantly'
 and public_id='${ids.publicId}' and scope_type='global' and scope_key='global' and company_id is null
 and (status='connected' or (status='disconnected' and last_error_code='provider_not_configured'))
 and revoked_at is null and config_json->>'workspace_id'='${ids.workspace}'`;
const inspectionSql = `
with pc as (select * from app.provider_campaigns where provider_connection_id='${ids.connection}'),
checks(code,ok) as (values
 ('schema', (select max(revision)='20261116101200' from app.schema_revisions)),
 ('actor', exists(select 1 from app.members where id=$1::uuid and auth_user_id=$2::uuid and status='active')),
 ('connection', exists(select 1 from app.provider_connections where ${connectionPredicateSql})),
 ('archival_provenance_schema', exists(select 1 from pg_catalog.pg_constraint where conrelid='app.provider_connections'::regclass
   and conname='provider_connections_created_by_check' and contype='c' and convalidated)),
 ('archive_scope_free', not exists(select 1 from app.provider_connections where provider='instantly' and scope_type='workspace' and scope_key='${ids.workspace}')),
 ('role', exists(select 1 from app.roles where id='${ids.role}' and company_id='${ids.company}' and status='active' and archived_at is null)),
 ('campaign', (select count(*)=1 and bool_and((id='${ids.campaign}' and status='paused' and archived_at is null) is true) from app.campaigns where role_id='${ids.role}')),
 ('domain', (select count(*)=1 and bool_and((id='${ids.domain}' and company_id='${ids.company}' and role_id='${ids.role}'
   and status='ready' and retired_at is null and provider_connection_id='${ids.connection}' and provider_mapping_id is null
   and exists(select 1 from app.company_sending_domains cd where cd.id=company_sending_domain_id and cd.forwarding_domain is null)) is true)
   from app.sending_domains)),
 ('inbox', (select count(*)=1 and bool_and((id='${ids.inbox}' and company_id='${ids.company}' and sending_domain_id='${ids.domain}'
   and warmup_status='ready' and retired_at is null and released_at is null and provider_connection_id='${ids.connection}'
   and provider_mapping_id='${ids.inboxMapping}') is true) from app.sending_inboxes)),
 ('provider_campaign_set', (select count(*)=3 and bool_and((company_id='${ids.company}' and role_id='${ids.role}'
   and campaign_id='${ids.campaign}' and sending_inbox_id='${ids.inbox}' and owner_claim_token is null and owner_lease_expires_at is null
   and authorization_state='unverified' and ((id='${ids.providerCampaign}' and provider_mapping_id='${ids.campaignMapping}'
     and launch_state='paused' and desired_state='paused' and observed_state='paused' and desired_generation=2 and observed_generation=2 and retired_at is null)
   or (id in('${ids.failedCampaignA}','${ids.failedCampaignB}') and provider_mapping_id is null and launch_state='failed'
     and desired_state='inactive' and desired_generation=1 and observed_generation is null and observed_state is null and retired_at is not null))) is true) from pc)),
 ('cross_connection_campaign', not exists(select 1 from app.provider_campaigns where sending_inbox_id='${ids.inbox}' and provider_connection_id<>'${ids.connection}')),
 ('mappings', (select count(*)=2 and bool_and((deleted_at is null and (
   (id='${ids.inboxMapping}' and internal_id='${ids.inbox}' and object_type='email_account' and internal_type='sending_inbox') or
   (id='${ids.campaignMapping}' and internal_id='${ids.providerCampaign}' and object_type='campaign' and internal_type='provider_campaign'))) is true)
   from app.provider_object_mappings where provider_connection_id='${ids.connection}')),
 ('sent_history', not exists(select 1 from app.messages where sender_sending_inbox_id='${ids.inbox}')),
 ('enrollments', not exists(select 1 from app.sequence_enrollments where provider_connection_id='${ids.connection}' or sending_inbox_id='${ids.inbox}')),
 ('membership', not exists(select 1 from app.campaign_memberships where campaign_id='${ids.campaign}' and status in('pending_enrichment','email_eligible','enrolled'))),
 ('reply_sends', not exists(select 1 from app.triage_reply_sends where (provider_connection_id='${ids.connection}' or sending_inbox_id='${ids.inbox}' or role_id='${ids.role}') and completed_at is null)),
 ('reply_handoffs', not exists(select 1 from app.reply_classification_handoffs h join app.messages m on m.id=h.message_id where m.provider_connection_id='${ids.connection}' and h.state='pending')),
 ('webhooks', not exists(select 1 from app.webhook_inbox where provider_connection_id='${ids.connection}' and processed_at is null)),
 ('slack_submissions', not exists(select 1 from app.submissions where role_id='${ids.role}' and status in('awaiting_delivery','posting','pending'))),
 ('intro_tasks', not exists(select 1 from app.operator_tasks where role_id='${ids.role}' and type='post_approval_intro' and status in('open','dismissed'))),
 ('general_authority', not exists(select 1 from app.sending_release_authorizations a where provider_connection_id='${ids.connection}'
   and (valid_until is null or valid_until>transaction_timestamp()) and not exists(select 1 from app.sending_release_authorization_revocations r where r.authorization_id=a.id))),
 ('scoped_grants', not exists(select 1 from app.scoped_sending_grants where provider_connection_id='${ids.connection}')),
 ('release_batches', not exists(select 1 from app.send_release_batches where provider_campaign_id in(select id from pc) and settled_at is null)),
 ('enrollment_controls', not exists(select 1 from app.enrollment_control_transitions where provider_campaign_id in(select id from pc) and settled_at is null)),
 ('queued_create_controls', (select count(*)=2 and bool_and((
   ((q.id='${ids.queuedControlA}' and q.provider_campaign_id='${ids.failedCampaignA}') or (q.id='${ids.queuedControlB}' and q.provider_campaign_id='${ids.failedCampaignB}'))
   and q.operation='create' and q.state='queued' and q.claim_token is null and q.lease_expires_at is null and q.dispatch_started_at is null
   and q.subject_kind='provider_campaign_transition' and exists(select 1 from app.provider_campaign_transitions t
     where t.id=q.subject_id and t.provider_campaign_id=q.provider_campaign_id and t.kind in('launch','join') and t.state='failed' and t.settled_at is not null)) is true)
   from app.provider_campaign_control_requests q where q.provider_campaign_id in(select id from pc) and q.settled_at is null)),
 ('stale_day_transition', (select count(*)=1 and bool_and((provider_campaign_id='${ids.providerCampaign}' and kind='authorize_day'
   and id='${ids.staleDayTransition}' and step='configure_day' and state='pending' and desired_generation=1
   and ledger_day='2026-10-21'::date and ledger_day<current_date and outbox_event_id is null) is true)
   from app.provider_campaign_transitions where provider_campaign_id in(select id from pc) and settled_at is null)),
 ('unknown_effects', not exists(select 1 from app.idempotency_records where scope='provider_effect:instantly' and status<>'completed')),
 ('outbox', not exists(select 1 from app.outbox_events where status<>'succeeded' and
   (event_type like 'provena/provider%' or event_type like 'provena/sending.%' or event_type like 'provena/enrollment.%'
   or event_type like 'provena/role-sending.%' or event_type like 'provena/reply.%' or event_type like 'provena/triage-reply.%' or event_type like 'provena/webhook.%'))),
 ('jobs', not exists(select 1 from app.job_runs where status not in('succeeded','failed') and
   (job_type in('launch-campaign-v1','release-sends-v1','reconcile-provider-v1','reconcile-sending-v1','accept-reply-v1',
    'classify-reply-v1','send-triage-reply-v1','process-webhook-inbox-v1','execute-provider-command-v1','provision-role-sending-v1',
    'renew-sending-days-v1','recover-scoped-sending-stops-v1','join-ready-sending-mailboxes-v1')
    or subject_id in('${ids.role}','${ids.campaign}','${ids.domain}','${ids.inbox}')))),
 ('unbound_order_intents', not exists(select 1 from app.sending_domains where retired_at is null and status='requested')
   and not exists(select 1 from app.sending_inboxes i join app.sending_domains d on d.id=i.sending_domain_id
     where i.warmup_status='not_started' and i.retired_at is null and i.released_at is null and d.status in('provisioning','warming','ready')))
)
select coalesce(jsonb_agg(code order by code) filter(where ok is not true),'[]'::jsonb) as blockers from checks`;

const suppressionScopeSql = `
with contact as (select c.* from app.contact_methods c where c.id='${ids.contact}' and c.person_id='${ids.person}'
 and c.kind='email' and private.normalize_email(c.value::text) is not null
 and private.normalize_email(c.value::text)=c.normalized_value::text),
matched as (select p.id from contact c cross join lateral private.find_suppression_person_ids('${ids.company}'::uuid,null::uuid,
 jsonb_build_array(jsonb_build_object('kind','email','normalizedValue',private.normalize_email(c.value::text)))) p(id))
select (select count(*)=1 from contact)
 and (select count(*)=1 and bool_and(id='${ids.person}') from matched)
 and (select count(*)=1 and bool_and((m.id='${ids.membership}' and m.campaign_id='${ids.campaign}' and m.role_id='${ids.role}'
   and m.status='email_eligible' and m.selected_contact_method_id='${ids.contact}') is true)
   from app.campaign_memberships m join app.roles r on r.id=m.role_id where m.person_id='${ids.person}' and r.company_id='${ids.company}')
 and not exists(select 1 from app.candidacies c join app.roles r on r.id=c.role_id
   where c.person_id='${ids.person}' and r.company_id='${ids.company}' and r.id<>'${ids.role}')
 and not exists(select 1 from app.sequence_enrollments where person_id='${ids.person}')
 and not exists(select 1 from app.company_suppressions where company_id='${ids.company}' and person_id='${ids.person}')
 and not exists(select 1 from app.company_suppression_identifiers s join contact c
   on s.kind='email' and s.normalized_value=private.normalize_email(c.value::text) where s.company_id='${ids.company}') as allowed`;

// Short-lived staging table locks freeze dependency membership, including new
// child rows. Serializable reads alone do not stop a concurrent enqueue from
// committing immediately after a predicate check. No network calls occur here.
const lockSql = `lock table app.companies, app.people, app.person_identifiers, app.contact_methods, app.candidacies,
 app.company_suppressions, app.company_suppression_identifiers, app.members, app.roles, app.campaigns, app.campaign_memberships,
 app.company_sending_domains, app.sending_domains, app.sending_inboxes, app.provider_connections, app.provider_object_mappings,
 app.provider_campaigns, app.provider_campaign_transitions, app.provider_campaign_control_requests,
 app.sequence_enrollments, app.enrollment_control_transitions, app.send_release_batches,
 app.messages, app.triage_reply_sends, app.reply_classification_handoffs, app.webhook_inbox,
 app.submissions, app.operator_tasks, app.sending_release_authorizations,
 app.sending_release_authorization_revocations, app.scoped_sending_grants,
 app.idempotency_records, app.outbox_events, app.job_runs in share row exclusive mode`;

export async function executeInstantlyStagingRollover(
  client: RolloverDatabaseClient,
  input: unknown,
) {
  const request = parseInstantlyStagingRolloverRequest(input);
  if (request === null) throw new Error("rollover_invalid_request");
  if (request.operation === "archive") {
    const age = Date.now() - Date.parse(request.evidenceObservedAt);
    if (age < 0 || age > 15 * 60_000)
      throw new Error("rollover_stale_evidence");
  }
  let started = false;
  try {
    await client.connect();
    await client.query(
      request.operation === "inspect"
        ? "begin isolation level repeatable read read only"
        : "begin isolation level serializable",
    );
    started = true;
    await client.query("set local statement_timeout='15s'");
    await client.query("set local lock_timeout='2s'");
    await client.query("set local idle_in_transaction_session_timeout='30s'");
    await client.query("set local role provena_migrator");
    if (request.operation === "archive") await client.query(lockSql);
    const rows = await client.query(inspectionSql, [
      request.actorMemberId,
      request.actorAuthUserId,
    ]);
    let inspection = { blockers: parseBlockers(rows.rows) };
    let recipientSuppressed = false;
    if (
      request.operation === "archive" &&
      request.confirmSuppressPriorTestRecipient === true
    ) {
      if (
        inspection.blockers.length !== 1 ||
        inspection.blockers[0] !== "membership"
      )
        throw new Error("rollover_suppression_scope_changed");
      if (
        onlyRow((await client.query(suppressionScopeSql)).rows).allowed !== true
      )
        throw new Error("rollover_suppression_scope_changed");
      const beforeCount = onlyRow(
        (
          await client.query(
            "select count(*)::text as count from app.outbox_events",
          )
        ).rows,
      ).count;
      if (typeof beforeCount !== "string" || !/^\d+$/u.test(beforeCount))
        throw new Error("rollover_invalid_outbox_count");
      const suppressed = onlyRow(
        (
          await client.query(
            `select outcome,stopped_sequence_member_count,queued_provider_stop_count
        from private.apply_company_suppression($1::uuid,$2::uuid,'${ids.company}'::uuid,
          'Prior staging verification recipient','manual','manual',
          (select jsonb_build_array(jsonb_build_object('kind','email','rawValue',value::text,
            'normalizedValue',private.normalize_email(value::text))) from app.contact_methods where id='${ids.contact}' and person_id='${ids.person}'),
          transaction_timestamp(),$3::uuid)`,
            [
              request.actorMemberId,
              request.actorAuthUserId,
              request.correlationId,
            ],
          )
        ).rows,
      );
      if (
        suppressed.outcome !== "created" ||
        suppressed.stopped_sequence_member_count !== 1 ||
        suppressed.queued_provider_stop_count !== 0
      )
        throw new Error("rollover_suppression_refused");
      if (
        onlyRow(
          (
            await client.query(
              "select count(*)::text as count from app.outbox_events",
            )
          ).rows,
        ).count !== beforeCount
      )
        throw new Error("rollover_suppression_queued_work");
      inspection = {
        blockers: parseBlockers(
          (
            await client.query(inspectionSql, [
              request.actorMemberId,
              request.actorAuthUserId,
            ])
          ).rows,
        ),
      };
      if (inspection.blockers.length !== 0)
        throw new Error("rollover_post_suppression_refused");
      recipientSuppressed = true;
    }
    if (request.operation === "inspect" || inspection.blockers.length !== 0) {
      await client.query("rollback");
      started = false;
      return {
        outcome: inspection.blockers.length === 0 ? "ready" : "blocked",
        blockers: inspection.blockers,
      };
    }
    const archived = onlyRow(
      (
        await client.query(
          "select outcome,released_inbox_count from private.archive_role($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
          [
            request.actorMemberId,
            request.actorAuthUserId,
            ids.role,
            request.correlationId,
          ],
        )
      ).rows,
    );
    if (archived?.outcome !== "archived" || archived.released_inbox_count !== 1)
      throw new Error("rollover_archive_refused");
    for (const statement of [
      `with changed as(update app.sending_domains set status='retired',retired_at=transaction_timestamp(),updated_at=transaction_timestamp() where id='${ids.domain}' and status='ready' and retired_at is null returning id) select count(*)::text as count from changed`,
      `with changed as(update app.sending_inboxes set warmup_status='retired',retired_at=transaction_timestamp(),updated_at=transaction_timestamp() where id='${ids.inbox}' and warmup_status='ready' and retired_at is null and released_at=transaction_timestamp() returning id) select count(*)::text as count from changed`,
      `with changed as(update app.provider_campaigns set retired_at=transaction_timestamp(),updated_at=transaction_timestamp() where id='${ids.providerCampaign}' and retired_at is null and launch_state='paused' returning id) select count(*)::text as count from changed`,
    ]) {
      const changed = onlyRow((await client.query(statement)).rows);
      if (changed?.count !== "1") throw new Error("rollover_row_count_changed");
    }
    const previousConnection = onlyRow(
      (
        await client.query(
          `with previous as materialized(select status,last_error_code from app.provider_connections where ${connectionPredicateSql}),
          changed as(update app.provider_connections set status='revoked',revoked_at=transaction_timestamp(),scope_type='workspace',scope_key='${ids.workspace}',updated_at=transaction_timestamp()
            where ${connectionPredicateSql} returning id)
          select (select count(*)::text from changed) as count,status::text,last_error_code from previous`,
        )
      ).rows,
    );
    if (
      previousConnection.count !== "1" ||
      (previousConnection.status !== "connected" &&
        (previousConnection.status !== "disconnected" ||
          previousConnection.last_error_code !== "provider_not_configured")) ||
      (previousConnection.last_error_code !== null &&
        typeof previousConnection.last_error_code !== "string")
    )
      throw new Error("rollover_connection_changed");
    await client.query(
      `insert into app.audit_events(action,resource_type,resource_id,actor_kind,member_id,correlation_id,before_json,after_json,occurred_at)
      values('provider.staging_connection_archived','provider_connection',$1::uuid,'member',$2::uuid,$3::uuid,
       jsonb_build_object('status',$10::text,'scopeType','global','lastErrorCode',$11::text),
       jsonb_build_object('status','revoked','scopeType','workspace','reason','Separate staging from production workspace',
         'roleId',$4::uuid,'campaignId',$5::uuid,'domainId',$6::uuid,'inboxId',$7::uuid,'providerCampaignId',$8::uuid,
         'preservedCreateControls',2,'preservedSupersededDayTransitions',1,'sourceRevision','20261116101200',
         'priorTestRecipientSuppressed',$9::boolean),transaction_timestamp())`,
      [
        ids.connection,
        request.actorMemberId,
        request.correlationId,
        ids.role,
        ids.campaign,
        ids.domain,
        ids.inbox,
        ids.providerCampaign,
        recipientSuppressed,
        previousConnection.status,
        previousConnection.last_error_code,
      ],
    );
    await client.query("commit");
    started = false;
    return { outcome: "archived", blockers: [] };
  } finally {
    try {
      if (started) await client.query("rollback");
    } finally {
      await client.end();
    }
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void (async () => {
    try {
      if (process.argv.length !== 3 || process.argv[2] === undefined)
        throw new Error("request_required");
      const text = readFileSync(process.argv[2], "utf8");
      if (Buffer.byteLength(text) > 4096) throw new Error("request_too_large");
      const input: unknown = JSON.parse(text);
      const config = loadScopedSendingStagingTargetRuntimeConfig();
      const result = await executeInstantlyStagingRollover(
        new Client({
          ...sendingReleaseAuthorityClientConfig(config.directUrl),
          application_name: "provena_staging_instantly_rollover",
        }),
        input,
      );
      process.stdout.write(`${JSON.stringify(result)}\n`);
      process.exitCode = result.outcome === "blocked" ? 1 : 0;
    } catch {
      process.stderr.write("Staging Instantly rollover refused or failed.\n");
      process.exitCode = 1;
    }
  })();
}
