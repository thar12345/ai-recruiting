import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import {
  serializeProviderCampaign,
  settleOutboundAttribution,
} from "@provena/application";
import type { Database } from "@provena/database";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";
import {
  createInstantlySendingCampaign,
  createInstantlyOutboundHistory,
} from "@provena/integrations/outreach/instantly";
import type { Client } from "pg";

type CopyStep = Readonly<{ subject: string; body: string }>;

export type SyntheticCampaignHistorySnapshot = Readonly<{
  originalVersionId: string;
  membershipVersionId: string;
  currentVersionId: string;
  membershipStatus: string;
  enrollmentStatus: string;
  firstSentAt: string | null;
  firstSentPolicyDay: string | null;
  steps: readonly Readonly<{
    position: number;
    versionId: string;
    dayOffset: number;
    scheduledFor: string | null;
    scheduledPolicyDay: string | null;
    scheduledLocalTime: string | null;
    sentAt: string | null;
  }>[];
  messages: readonly Readonly<{
    versionId: string | null;
    body: string;
    subject: string | null;
    occurredAt: string;
  }>[];
}>;

/** Synthetic initial release only. Later plans are installed exclusively by the
 * production worker's confirmed update, and sends by its real history reducers. */
export async function createSyntheticCampaignHistoryFixture(
  input: Readonly<{
    owner: Client;
    worker: Database;
    historyWorker: Client;
    roleId: string;
    providerId: string;
    externalId: string;
    connectionId: string;
    campaign: Record<string, unknown>;
  }>,
) {
  const { owner, worker, historyWorker } = input;
  await owner.query("begin");
  let scope: {
    enrollment_id: string;
    membership_id: string;
    campaign_id: string;
    version_id: string;
    company_id: string;
    candidacy_id: string;
    person_id: string;
    contact_id: string;
    inbox_id: string;
    mailbox: string;
    role_title: string;
    first_name: string;
    last_name: string;
    title: string;
    company_name: string;
  };
  const recipient = `synthetic-${randomUUID()}@example.invalid`;
  try {
    await owner.query("set local role provena_migrator");
    await owner.query("set constraints all deferred");
    const rows = await owner.query<typeof scope>(
      `select enrollment.id as enrollment_id,membership.id as membership_id,
        membership.campaign_id,enrollment.campaign_version_id as version_id,
        enrollment.company_id,enrollment.candidacy_id,enrollment.person_id,
        enrollment.contact_method_id as contact_id,enrollment.sending_inbox_id as inbox_id,
        inbox.email::text as mailbox,role_row.title as role_title,
        inbox.first_name,inbox.last_name,inbox.title,company.name as company_name
      from app.campaign_memberships membership
      join app.sequence_enrollments enrollment on enrollment.campaign_membership_id=membership.id
      join app.roles role_row on role_row.id=membership.role_id
      join app.members actor on actor.id=role_row.created_by_member_id
      join app.companies company on company.id=role_row.company_id
      join app.sending_inboxes inbox on inbox.id=enrollment.sending_inbox_id
      where membership.role_id=$1 and actor.status='active' and actor.display_name='Synthetic Operator'
        and actor.email::text like 'e2e-%@example.invalid'
        and enrollment.status='active' and enrollment.release_batch_id is null
        and not exists(select 1 from app.sending_observations observation where observation.sequence_enrollment_id=enrollment.id)`,
      [input.roleId],
    );
    assert.equal(
      rows.rowCount,
      1,
      "History fixture requires one unsent synthetic enrollment",
    );
    scope = rows.rows[0]!;
    const steps = await owner.query<{
      id: string;
      position: number;
      dayOffset: number;
      subject: string | null;
      body: string;
    }>(
      `select id,position,day_offset as "dayOffset",subject_template as subject,body_template as body
       from app.campaign_steps where campaign_version_id=$1 order by position`,
      [scope.version_id],
    );
    const serialized = await serializeProviderCampaign(
      {
        versionId: scope.version_id,
        roleTitle: scope.role_title,
        steps: steps.rows,
        sender: {
          inboxId: scope.inbox_id,
          firstName: scope.first_name,
          lastName: scope.last_name,
          title: scope.title,
          companyName: scope.company_name,
        },
      },
      campaignBodySanitizer,
    );
    assert.ok(
      serialized.ok,
      "Initial release copy must pass the production serializer",
    );
    input.campaign.sequences = serialized.value.sequences;
    const transitionId = randomUUID();
    const serializationId = randomUUID();
    const batchId = randomUUID();
    const correlationId = randomUUID();
    const mapping = serialized.value.sequences[0].steps.map((step, index) => ({
      body: step.variants[0].body,
      subject: step.variants[0].subject,
      position: index + 1,
      providerDelay: step.delay,
      providerStep: `0_${String(index)}_0`,
      sourceStepId: steps.rows[index]!.id,
      sourcePosition: index + 1,
    }));
    await owner.query(
      `update app.contact_methods set value=$2,normalized_value=$2 where id=$1`,
      [scope.contact_id, recipient],
    );
    await owner.query(
      `insert into app.provider_campaign_transitions(id,provider_campaign_id,campaign_id,role_id,company_id,
      kind,step,state,desired_generation,request_hash,inputs_json,settled_at)
      values($1,$2,$3,$4,$5,'launch','serialise','done',1,$6,$7::jsonb,now())`,
      [
        transitionId,
        input.providerId,
        scope.campaign_id,
        input.roleId,
        scope.company_id,
        "a".repeat(64),
        JSON.stringify({ campaignVersionId: scope.version_id }),
      ],
    );
    await owner.query(
      `insert into app.provider_campaign_serializations(id,provider_campaign_id,campaign_id,transition_id,
      source_version_id,payload_hash,step_mapping_json,desired_generation,requested_at,acknowledged_at,prepared_request_hash,pinned_source_json)
      values($1,$2,$3,$4,$5,$6,$7::jsonb,1,now(),now(),$6,$8::jsonb)`,
      [
        serializationId,
        input.providerId,
        scope.campaign_id,
        transitionId,
        scope.version_id,
        serialized.value.payloadSha256,
        JSON.stringify(mapping),
        JSON.stringify(serialized.value),
      ],
    );
    const ledger = await owner.query<{ value: { outcome: string } }>(
      "select private.ensure_mailbox_send_ledger($1,clock_timestamp()) as value",
      [input.providerId],
    );
    assert.equal(ledger.rows[0]?.value.outcome, "ready");
    await owner.query(
      `insert into app.send_release_batches(id,company_id,role_id,campaign_id,campaign_version_id,
      provider_campaign_id,sending_inbox_id,ledger_day,run_id,slot_key,request_hash,serialization_id,desired_generation,
      sender_inputs_json,policy_snapshot_json,frozen_member_count,excluded_json,state,correlation_id,settled_at)
      select $1,$2,$3,$4,$5,$6,$7,ledger.policy_day,$8,'synthetic-initial-release',$9,$10,1,$11::jsonb,
      ledger.policy_snapshot_json,1,'{"schemaVersion":1,"excluded":[]}','settled',$8,now()
      from app.mailbox_send_ledger ledger where ledger.sending_inbox_id=$7
      and ledger.policy_day=(clock_timestamp() at time zone ledger.send_time_zone)::date`,
      [
        batchId,
        scope.company_id,
        input.roleId,
        scope.campaign_id,
        scope.version_id,
        input.providerId,
        scope.inbox_id,
        correlationId,
        "b".repeat(64),
        serializationId,
        JSON.stringify(serialized.value.senderSnapshot),
      ],
    );
    await owner.query(
      `update app.sequence_enrollments set release_batch_id=$2,released_at=now() where id=$1`,
      [scope.enrollment_id, batchId],
    );
    await owner.query(
      `insert into app.send_release_batch_members(release_batch_id,sending_inbox_id,sequence_enrollment_id,
      campaign_membership_id,candidacy_id,person_id,contact_method_id,normalized_email,frozen_first_name,outcome,evidence_kind,provider_lead_id,settled_at)
      values($1,$2,$3,$4,$5,$6,$7,$8,'Synthetic','accepted','per_item_response',$9,now())`,
      [
        batchId,
        scope.inbox_id,
        scope.enrollment_id,
        scope.membership_id,
        scope.candidacy_id,
        scope.person_id,
        scope.contact_id,
        recipient,
        `synthetic-${scope.enrollment_id}`,
      ],
    );
    await owner.query(
      `insert into app.sending_address_ownership(sending_inbox_id,company_id,normalized_email,person_id,
      provider_campaign_id,sequence_enrollment_id,provider_lead_id,claimed_at) values($1,$2,$3,$4,$5,$6,$7,now())`,
      [
        scope.inbox_id,
        scope.company_id,
        recipient,
        scope.person_id,
        input.providerId,
        scope.enrollment_id,
        `synthetic-${scope.enrollment_id}`,
      ],
    );
    const conversationId = randomUUID();
    await owner.query(
      `insert into app.conversations(id,company_id,role_id,candidacy_id,campaign_id,channel,provider_connection_id,status)
      values($1,$2,$3,$4,$5,'email',$6,'open')`,
      [
        conversationId,
        scope.company_id,
        input.roleId,
        scope.candidacy_id,
        scope.campaign_id,
        input.connectionId,
      ],
    );
    await owner.query(
      `insert into app.enrollment_conversations(sequence_enrollment_id,conversation_id,company_id,role_id,candidacy_id,campaign_id)
      values($1,$2,$3,$4,$5,$6)`,
      [
        scope.enrollment_id,
        conversationId,
        scope.company_id,
        input.roleId,
        scope.candidacy_id,
        scope.campaign_id,
      ],
    );
    for (const step of steps.rows) {
      const executionId = randomUUID();
      await owner.query(
        `insert into app.sequence_step_executions(id,sequence_enrollment_id,campaign_version_id,provider_connection_id,
        channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
        values($1,$2,$3,$4,'email',$5,$6,'scheduled',clock_timestamp()+($7::integer*interval '1 day'),1)`,
        [
          executionId,
          scope.enrollment_id,
          scope.version_id,
          input.connectionId,
          scope.candidacy_id,
          step.id,
          step.dayOffset,
        ],
      );
      await owner.query(
        `insert into app.send_execution_reservations(sequence_step_execution_id,sequence_enrollment_id,company_id,
        sending_inbox_id,ledger_day,planned_send_at) select $1,$2,$3,$4,(scheduled_for at time zone policy.send_time_zone)::date,scheduled_for
        from app.sequence_step_executions execution cross join app.sending_policy policy where execution.id=$1 and policy.id`,
        [executionId, scope.enrollment_id, scope.company_id, scope.inbox_id],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
  let firstObservedSubject: string | null = null;
  return {
    originalVersionId: scope.version_id,
    async snapshot(): Promise<SyntheticCampaignHistorySnapshot> {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const state = await owner.query<{
          value: SyntheticCampaignHistorySnapshot;
        }>(
          `select jsonb_build_object(
        'originalVersionId',enrollment.campaign_version_id,'membershipVersionId',membership.campaign_version_id,
        'currentVersionId',campaign.current_version_id,'membershipStatus',membership.status,
        'enrollmentStatus',enrollment.status,'firstSentAt',membership.first_sent_at,
        'firstSentPolicyDay',(membership.first_sent_at at time zone (batch.policy_snapshot_json#>>'{dayPolicy,timeZone}'))::date,
        'steps',(select coalesce(jsonb_agg(jsonb_build_object('position',plan.provider_position,
          'versionId',plan.campaign_version_id,'dayOffset',step.day_offset,'scheduledFor',reservation.planned_send_at,
          'scheduledPolicyDay',reservation.ledger_day,
          'scheduledLocalTime',to_char(reservation.planned_send_at at time zone (batch.policy_snapshot_json#>>'{dayPolicy,timeZone}'),'HH24:MI'),
          'sentAt',private.sequence_slot_send_time(enrollment.id,plan.provider_position)) order by plan.provider_position),'[]')
          from private.sequence_current_plan_steps(enrollment.id) plan join app.campaign_steps step on step.id=plan.campaign_step_id
          left join app.send_execution_reservations reservation on reservation.sequence_step_execution_id=plan.sequence_step_execution_id
            and reservation.superseded_at is null and reservation.consumed_at is null and reservation.released_at is null),
        'messages',(select coalesce(jsonb_agg(jsonb_build_object('versionId',observation.campaign_version_id,
          'body',message.body_text,'subject',message.subject,'occurredAt',message.occurred_at)
          order by message.occurred_at,message.id),'[]') from app.sending_observations observation
          join app.message_delivery_events delivery on delivery.sending_observation_id=observation.id and delivery.status='sent'
          join app.messages message on message.id=delivery.message_id
          where observation.sequence_enrollment_id=enrollment.id and observation.kind='send')) as value
        from app.sequence_enrollments enrollment join app.campaign_memberships membership on membership.id=enrollment.campaign_membership_id
        join app.campaigns campaign on campaign.id=membership.campaign_id
        join app.send_release_batches batch on batch.id=enrollment.release_batch_id where enrollment.id=$1`,
          [scope.enrollment_id],
        );
        assert.equal(state.rowCount, 1);
        await owner.query("commit");
        return state.rows[0]!.value;
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
    },
    async send(position: number, copy: CopyStep) {
      assert.ok(Number.isInteger(position) && position >= 1 && position <= 3);
      if (position > 1) {
        assert.equal(
          copy.subject,
          "",
          "Follow-up campaign input stays blank for threading",
        );
        assert.notEqual(
          firstObservedSubject,
          null,
          "Threaded evidence requires the actual first send",
        );
      }
      const occurredAt = new Date();
      const bodyText = copy.body.replaceAll("{{firstName}}", "Synthetic");
      const rawEmail = {
        id: randomUUID(),
        message_id: `<${randomUUID()}@example.invalid>`,
        campaign_id: input.externalId,
        eaccount: scope.mailbox,
        timestamp_created: occurredAt.toISOString(),
        timestamp_email: occurredAt.toISOString(),
        from_address_email: scope.mailbox,
        to_address_email_list: recipient,
        lead: recipient,
        // The checked canary returns HTML only, not body.text. Exercise the
        // actual SDK + adapter projection so dropping HTML breaks this journey.
        body: { html: bodyText },
        step: `0_${String(position - 1)}_0`,
        // V1-OUT-93's observed SMTP history has a Re: subject even though the
        // campaign input is blank. Resume cannot replace that earlier thread.
        subject:
          position === 1
            ? copy.subject.replaceAll("{{firstName}}", "Synthetic")
            : `Re: ${firstObservedSubject!}`,
      };
      let historyReads = 0;
      const history = createInstantlyOutboundHistory(
        createInstantlySendingCampaign({
          apiKey: "synthetic-browser-history-credential",
          telemetry: { record() {} },
          fetchApi: async (requestInput, init) => {
            historyReads += 1;
            const request = new Request(requestInput, init);
            const url = new URL(request.url);
            assert.equal(request.method, "GET");
            assert.equal(url.origin, "https://api.instantly.ai");
            assert.equal(url.pathname, "/api/v2/emails");
            assert.equal(url.searchParams.get("campaign_id"), input.externalId);
            assert.equal(url.searchParams.get("eaccount"), scope.mailbox);
            assert.equal(url.searchParams.get("email_type"), "sent");
            return Response.json({
              items: [rawEmail],
              next_starting_after: null,
            });
          },
        }),
        {
          campaignId: input.externalId,
          mailboxEmail: scope.mailbox,
          context: {
            correlationId: randomUUID(),
            deadline: new Date(Date.now() + 15_000),
            idempotencyKey: randomUUID(),
            providerConnectionId: input.connectionId,
            reconciliationTag: "synthetic-edited-followup",
          },
        },
      );
      const historyRequest = {
        createdFrom: new Date(occurredAt.getTime() - 1000),
        createdThrough: new Date(occurredAt.getTime() + 1000),
        cursor: null,
        limit: 1,
        previousCursors: [],
        providerConnectionId: input.connectionId,
      };
      const page = await history.listOutbound(historyRequest);
      assert.equal(page.items.length, 1);
      const evidence = page.items[0]!;
      assert.equal(evidence.bodyText, bodyText);
      const digest = createHash("sha256")
        .update(JSON.stringify(evidence))
        .digest("hex");
      const recovered = await historyWorker.query<{ outcome: string }>(
        "select outcome from private.recover_outbound_history_send($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        [
          input.connectionId,
          evidence.providerResourceId,
          evidence.externalMessageId,
          input.externalId,
          scope.mailbox,
          recipient,
          occurredAt,
          occurredAt,
          digest,
          randomUUID(),
        ],
      );
      assert.equal(recovered.rows[0]?.outcome, "recorded");
      const result = await settleOutboundAttribution(
        {
          evidence: worker,
          provisional: worker,
          store: worker,
          history,
        },
        {
          createdFrom: new Date(occurredAt.getTime() - 1000),
          createdThrough: new Date(occurredAt.getTime() + 1000),
          cursor: null,
          pageSize: 1,
          previousCursors: [],
          providerConnectionId: input.connectionId,
          settledAt: new Date(),
        },
      );
      assert.equal(result.pageReadyToCommit, true);
      assert.equal(
        historyReads,
        2,
        "Recovery and attribution each read one bounded provider page",
      );
      assert.equal(
        result.settlements[0]?.outcome,
        "bound",
        JSON.stringify(result),
      );
      if (position === 1) firstObservedSubject = evidence.subject;
      return {
        occurredAt: occurredAt.toISOString(),
        body: bodyText,
        subject: evidence.subject,
      };
    },
  };
}
