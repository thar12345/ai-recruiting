import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { Client } from "pg";

const portArg = process.argv.find((value) =>
  value.startsWith("--database-port="),
);
const port = Number(portArg?.slice("--database-port=".length));
if (
  !Number.isInteger(port) ||
  port < 1_024 ||
  port > 65_535 ||
  (port !== 54_322 && !process.argv.includes("--allow-alternate-local-port")) ||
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
  const reply = Object.fromEntries(
    [
      "company",
      "role",
      "campaign",
      "version",
      "stepA",
      "stepB",
      "person",
      "contact",
      "candidacy",
      "event",
      "publication",
      "membership",
      "domain",
      "inbox",
      "mapping",
      "providerCampaign",
      "enrollment",
      "resumeTransition",
      "observation",
      "canonicalConversation",
      "raceMatchedObservation",
      "raceUnmatchedObservation",
      "sendRaceObservation",
      "sendRaceExecution",
      "sendRaceUnmatchedObservation",
      "bounceRaceObservation",
      "bounceRaceUnmatchedObservation",
      "bounceRaceExecution",
      "dayTransition",
      "dayRequest",
    ].map((key) => [key, randomUUID()]),
  ) as Readonly<Record<string, string>>;
  const leadEmail = `reply-${reply.person}@example.test`;
  const mailboxAddress = `sender@reply-${reply.domain}.example.test`;
  const providerCampaignExternalId = `snd14-campaign-${reply.providerCampaign}`;
  const canonicalThreadId = `snd14-thread-${reply.canonicalConversation}`;
  const replyOccurredAt = new Date();

  await Promise.all([owner.connect(), workerA.connect(), workerB.connect()]);
  try {
    const workerAPid = (
      await workerA.query<{ pid: number }>("select pg_backend_pid() as pid")
    ).rows[0]?.pid;
    const workerBPid = (
      await workerB.query<{ pid: number }>("select pg_backend_pid() as pid")
    ).rows[0]?.pid;
    assert.ok(workerAPid !== undefined && workerBPid !== undefined);
    await owner.query(
      "grant provena_worker to postgres with inherit false, set true",
    );
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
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
    await owner.query(
      `insert into app.companies(id,name,slug,time_zone,created_by_member_id)
       values($1,'SND14 lock order',$2,'UTC',$3)`,
      [reply.company, `snd14-lock-${reply.company}`, memberId],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id)
       values($1,$2,'SND14 lock order','active','UTC',$3)`,
      [reply.role, reply.company, memberId],
    );
    await owner.query(
      `insert into app.campaigns(id,company_id,role_id,created_by_member_id)
       values($1,$2,$3,$4)`,
      [reply.campaign, reply.company, reply.role, memberId],
    );
    await owner.query(
      `insert into app.campaign_versions(id,campaign_id,company_id,version_number,
       schema_version,created_by_member_id,origin,content_hash)
       values($1,$2,$3,1,1,$4,'cpl_edited',repeat('a',64))`,
      [reply.version, reply.campaign, reply.company, memberId],
    );
    await owner.query(
      `insert into app.campaign_steps(id,campaign_version_id,position,day_offset,
       subject_template,body_template,template_variables_json) values
       ($1,$3,1,0,'Synthetic','<p>Synthetic.</p>','[]'),
       ($2,$3,2,2,null,'<p>Follow up.</p>','[]')`,
      [reply.stepA, reply.stepB, reply.version],
    );
    await owner.query(
      "update app.campaigns set current_version_id=$2 where id=$1",
      [reply.campaign, reply.version],
    );
    await owner.query(
      "insert into app.people(id,full_name) values($1,'SND14 lock person')",
      [reply.person],
    );
    await owner.query(
      `insert into app.contact_methods(id,person_id,kind,classification,value,
       normalized_value,verification_status,verified_at,first_seen_at,last_seen_at)
       values($1,$2,'email','personal',$3,$3,'verified',now(),now(),now())`,
      [reply.contact, reply.person, leadEmail],
    );
    await owner.query(
      `insert into app.candidacies(id,role_id,person_id,current_state_event_id,surfaced_at)
       values($1,$2,$3,$4,now())`,
      [reply.candidacy, reply.role, reply.person, reply.event],
    );
    await owner.query(
      `insert into app.candidate_state_events(id,candidacy_id,sequence_number,role_id,
       company_id,to_state,actor_kind,source_type,occurred_at)
       values($1,$2,1,$3,$4,'surfaced','system','manual',now())`,
      [reply.event, reply.candidacy, reply.role, reply.company],
    );
    await owner.query(
      `insert into app.campaign_publication_batches(id,campaign_id,campaign_version_id,
       published_by_member_id,idempotency_key,confirmed_at,request_hash)
       values($1,$2,$3,$4,$5,now(),repeat('b',64))`,
      [
        reply.publication,
        reply.campaign,
        reply.version,
        memberId,
        `snd14-${reply.publication}`,
      ],
    );
    await owner.query(
      `insert into app.campaign_memberships(id,campaign_id,campaign_version_id,
       publication_batch_id,candidacy_id,role_id,person_id,status,published_at,
       selected_contact_method_id) values($1,$2,$3,$4,$5,$6,$7,'email_eligible',
       now(),$8)`,
      [
        reply.membership,
        reply.campaign,
        reply.version,
        reply.publication,
        reply.candidacy,
        reply.role,
        reply.person,
        reply.contact,
      ],
    );
    await owner.query(
      `insert into app.sending_domains(id,company_id,role_id,domain_name,
       created_by_member_id,provider_connection_id)
       values($1,$2,$3,$4,$5,$6)`,
      [
        reply.domain,
        reply.company,
        reply.role,
        `reply-${reply.domain}.example.test`,
        memberId,
        connectionId,
      ],
    );
    await owner.query(
      `insert into app.sending_inboxes(id,sending_domain_id,company_id,local_part,email,
       first_name,last_name,title,provider_connection_id)
       values($1,$2,$3,'sender',$4,'Sender','SND14','Recruiter',$5)`,
      [reply.inbox, reply.domain, reply.company, mailboxAddress, connectionId],
    );
    await owner.query(
      `insert into app.provider_object_mappings(id,provider_connection_id,
       object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
       values($1,$2,'campaign','provider_campaign',$3,$4,'{}',now())`,
      [
        reply.mapping,
        connectionId,
        reply.providerCampaign,
        providerCampaignExternalId,
      ],
    );
    await owner.query(
      `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
       sending_inbox_id,provider_connection_id,provider_mapping_id)
       values($1,$2,$3,$4,$5,$6,$7)`,
      [
        reply.providerCampaign,
        reply.campaign,
        reply.role,
        reply.company,
        reply.inbox,
        connectionId,
        reply.mapping,
      ],
    );
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,
       campaign_version_id,candidacy_id,person_id,channel,contact_method_id,status,
       provider_connection_id,company_id,sending_inbox_id,enrolled_at,idempotency_key)
       values($1,$2,$3,$4,$5,'email',$6,'active',$7,$8,$9,now(),$10)`,
      [
        reply.enrollment,
        reply.membership,
        reply.version,
        reply.candidacy,
        reply.person,
        reply.contact,
        connectionId,
        reply.company,
        reply.inbox,
        `snd14-${reply.enrollment}`,
      ],
    );
    await owner.query(
      `insert into app.sending_address_ownership(sending_inbox_id,company_id,
       normalized_email,person_id,provider_campaign_id,sequence_enrollment_id)
       values($1,$2,$3,$4,$5,$6)`,
      [
        reply.inbox,
        reply.company,
        leadEmail,
        reply.person,
        reply.providerCampaign,
        reply.enrollment,
      ],
    );
    await owner.query(
      `insert into app.enrollment_control_transitions(id,sequence_enrollment_id,
       provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,
       person_id,contact_method_id,kind,cause,control_generation,desired_target,
       request_hash,actor_kind)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9,'resume','mailbox_unusable',1,'active',
         repeat('b',64),'system')`,
      [
        reply.resumeTransition,
        reply.enrollment,
        reply.providerCampaign,
        reply.campaign,
        reply.role,
        reply.company,
        reply.membership,
        reply.person,
        reply.contact,
      ],
    );
    await owner.query("select private.append_enrollment_control_event($1,$2)", [
      reply.resumeTransition,
      correlationId,
    ]);
    await owner.query(
      `insert into app.sending_observations(id,provider_connection_id,provider,kind,
       source,occurred_at,evidence_sha256,association_state,sequence_enrollment_id,
       application_state,correlation_id,observed_provider_campaign_external_id,
       observed_mailbox_address,observed_lead_email,reply_content_sha256)
       values($1,$2,'instantly','reply','reconcile',$5,repeat('c',64),'attributed',
       $3,'pending',$4,$6,$7,$8,
       private.reply_observation_content_sha256(
         null,null,'Synthetic reply',false,null,null,$7,$5,false))`,
      [
        reply.observation,
        connectionId,
        reply.enrollment,
        correlationId,
        replyOccurredAt,
        providerCampaignExternalId,
        mailboxAddress,
        leadEmail,
      ],
    );
    // A settled callback still takes the real day-control parent/connection
    // locks before rejecting its stale fences. No provider operation is queued.
    await owner.query(
      `insert into app.provider_campaign_transitions(id,provider_campaign_id,
       campaign_id,role_id,company_id,kind,step,state,desired_generation,request_hash,inputs_json)
       values($1,$2,$3,$4,$5,'resume','update','pending',1,repeat('d',64),'{}')`,
      [
        reply.dayTransition,
        reply.providerCampaign,
        reply.campaign,
        reply.role,
        reply.company,
      ],
    );
    await owner.query(
      `insert into app.provider_campaign_control_requests(id,provider_campaign_id,
       control_ordinal,subject_kind,subject_id,operation,request_hash,
       desired_generation,state,resolution,projection,external_id,reason,settled_at)
       select $1,$2,coalesce(max(control_ordinal),0)+1,
       'provider_campaign_transition',$3,'update',repeat('d',64),
       1,'settled','confirmed','current',$4,'readback',now()
       from app.provider_campaign_control_requests where provider_campaign_id=$2`,
      [
        reply.dayRequest,
        reply.providerCampaign,
        reply.dayTransition,
        providerCampaignExternalId,
      ],
    );
    await owner.query(
      `update app.provider_campaigns set next_control_ordinal=(select max(control_ordinal)+1
       from app.provider_campaign_control_requests where provider_campaign_id=$1) where id=$1`,
      [reply.providerCampaign],
    );
    await owner.query(
      `insert into app.conversations(id,channel,provider_connection_id,
       external_thread_id,status)
       values($1,'email',$2,$3,'unmatched')`,
      [reply.canonicalConversation, connectionId, canonicalThreadId],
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

    const waitForDayBlock = async (blocker: number, waiter: number) => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await owner.query<{ blocked: boolean }>(
          "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
          [blocker, waiter],
        );
        if (waiting.rows[0]?.blocked) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.fail(
        "day-control race did not reach its actual row-lock checkpoint",
      );
    };
    const dayCallback = (worker: Client) =>
      worker.query<{ value: { outcome: string } }>(
        `select private.settle_sending_day_control($1,$2,1,$3,1,
        'confirmed','readback',$4,null) as value`,
        [
          reply.dayRequest,
          randomUUID(),
          randomUUID(),
          providerCampaignExternalId,
        ],
      );
    const dayReply = (worker: Client) =>
      worker.query<{ outcome: string }>(
        `select outcome from private.record_reply($1,$2,$3,$4,$5,$6,null,
        null,null,'Synthetic reply',false,null,$7,false,null,$8)`,
        [
          reply.enrollment,
          reply.observation,
          connectionId,
          reply.providerCampaign,
          leadEmail,
          mailboxAddress,
          replyOccurredAt,
          correlationId,
        ],
      );
    // Regression for campaign -> connection vs connection -> campaign. This
    // exact interleaving deadlocked before the connection identity lock became
    // KEY SHARE. A stale callback deliberately exercises the same locks without
    // claiming a provider effect or changing copy, authorization, or plan state.
    await workerA.query("begin");
    await workerA.query("set local role provena_migrator");
    await workerA.query("select 1 from app.campaigns where id=$1 for update", [
      reply.campaign,
    ]);
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const blockedDayReply = dayReply(workerB).then(
      (result) => ({ result, error: null }),
      (error: unknown) => ({ result: null, error }),
    );
    try {
      await waitForDayBlock(workerAPid, workerBPid);
      assert.equal(
        (await dayCallback(workerA)).rows[0]?.value.outcome,
        "stale",
      );
    } finally {
      await workerA.query("rollback");
      const replyResult = await blockedDayReply;
      await workerB.query("rollback");
      assert.equal(replyResult.error, null);
      assert.equal(replyResult.result?.rows[0]?.outcome, "recorded");
    }

    // Reverse order: an actual reply owns its locks until rollback. Day-control
    // settlement must wait, then preserve its stale-fence refusal.
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    assert.equal((await dayReply(workerB)).rows[0]?.outcome, "recorded");
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const blockedDayCallback = dayCallback(workerA).then(
      (result) => ({ result, error: null }),
      (error: unknown) => ({ result: null, error }),
    );
    try {
      await waitForDayBlock(workerBPid, workerAPid);
    } finally {
      await workerB.query("rollback");
      const callbackResult = await blockedDayCallback;
      await workerA.query("rollback");
      assert.equal(callbackResult.error, null);
      assert.equal(callbackResult.result?.rows[0]?.value.outcome, "stale");
    }

    // NO KEY UPDATE still fences mutable provider health and desired state;
    // allowing reply/FK identity reads must not permit those writes to race a
    // protected day-control decision. Every mutation below rolls back.
    for (const mutation of [
      {
        sql: "update app.provider_connections set status='disconnected' where id=$1",
        id: connectionId,
      },
      {
        sql: "update app.provider_campaigns set desired_generation=desired_generation+1 where id=$1",
        id: reply.providerCampaign,
      },
    ]) {
      await workerA.query("begin");
      await workerA.query("set local role provena_worker");
      assert.equal(
        (await dayCallback(workerA)).rows[0]?.value.outcome,
        "stale",
      );
      await workerB.query("begin");
      await workerB.query("set local role provena_migrator");
      const blockedMutation = workerB.query(mutation.sql, [mutation.id]).then(
        (result) => ({ result, error: null }),
        (error: unknown) => ({ result: null, error }),
      );
      try {
        await waitForDayBlock(workerAPid, workerBPid);
      } finally {
        await workerA.query("rollback");
        const mutationResult = await blockedMutation;
        await workerB.query("rollback");
        assert.equal(mutationResult.error, null);
        assert.equal(mutationResult.result?.rowCount, 1);
      }
    }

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

    // Final-send reduction and historical completion recovery share the reply
    // writer's membership-before-enrollment order. All race effects roll back;
    // only these synthetic source facts remain in this disposable database.
    const completionExecutions = [randomUUID(), randomUUID()];
    const completionObservations = [randomUUID(), randomUUID()];
    const finalSendAt = new Date();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    for (let position = 0; position < 2; position += 1) {
      await owner.query(
        `insert into app.sequence_step_executions(id,sequence_enrollment_id,
          campaign_version_id,provider_connection_id,channel,candidacy_id,
          campaign_step_id,status,scheduled_for,attempt_number)
         values($1,$2,$3,$4,'email',$5,$6,'scheduled',$7,99)`,
        [
          completionExecutions[position],
          reply.enrollment,
          reply.version,
          connectionId,
          reply.candidacy,
          position === 0 ? reply.stepA : reply.stepB,
          finalSendAt,
        ],
      );
      await owner.query(
        `insert into app.sending_observations(id,provider_connection_id,provider,
          kind,source,provider_resource_type,provider_resource_id,occurred_at,evidence_sha256,association_state,
          sequence_enrollment_id,campaign_version_id,sequence_step_execution_id,
          application_state,applied_at,correlation_id)
         values($1,$2,'instantly','send','reconcile','email',$1::uuid::text,$3,
          encode(sha256($1::uuid::text::bytea),'hex'),'attributed',$4,$5,$6,$7,
          case when $7='applied' then $3::timestamptz end,$8)`,
        [
          completionObservations[position],
          connectionId,
          finalSendAt,
          reply.enrollment,
          reply.version,
          completionExecutions[position],
          position === 0 ? "applied" : "pending",
          correlationId,
        ],
      );
    }
    await owner.query("commit");

    const completionRace = async (
      mode: "final-send" | "final-send-candidacy" | "recovery",
    ) => {
      await workerB.query("begin");
      await workerB.query("set local role provena_migrator");
      await workerB.query(
        "select 1 from app.candidacies where id=$1 for update",
        [reply.candidacy],
      );
      if (mode !== "final-send-candidacy") {
        await workerB.query(
          "select 1 from app.campaign_memberships where id=$1 for update",
          [reply.membership],
        );
      }
      await workerA.query("begin");
      await workerA.query("set local role provena_worker");
      const pendingCompletion = (
        mode !== "recovery"
          ? workerA.query<{ outcome: string }>(
              `select outcome from private.record_send_confirmed(
            $1,$2,$2::uuid::text,'Synthetic final send','Synthetic', $3,null,$4)`,
              [
                reply.enrollment,
                completionObservations[1],
                finalSendAt,
                correlationId,
              ],
            )
          : workerA.query<{ outcome: string }>(
              "select private.reconcile_sequence_completions(100)::text as outcome",
            )
      ).then(
        (result) => ({ result, error: null }),
        (error: unknown) => ({ result: null, error }),
      );
      try {
        if (mode !== "recovery") {
          let blockedAtMembership = false;
          for (let attempt = 0; attempt < 50; attempt += 1) {
            const waiting = await owner.query<{ blocked: boolean }>(
              "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
              [workerBPid, workerAPid],
            );
            if (waiting.rows[0]?.blocked) {
              blockedAtMembership = true;
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, 20));
          }
          assert.ok(
            blockedAtMembership,
            `${mode} must wait for the reply ancestor lock`,
          );
        } else {
          const recovered = await pendingCompletion;
          assert.equal(recovered.error, null);
          assert.equal(
            recovered.result?.rows[0]?.outcome,
            "0",
            "recovery skips the reply-locked membership without locking its enrollment",
          );
        }
        // NOWAIT turns the former deterministic deadlock into a fast regression
        // failure; the actual reply reducer then runs while completion is live.
        await workerB.query(
          "select 1 from app.campaign_memberships where id=$1 for update nowait",
          [reply.membership],
        );
        await workerB.query(
          "select 1 from app.sequence_enrollments where id=$1 for update nowait",
          [reply.enrollment],
        );
        const recordedReply = await workerB.query<{ outcome: string }>(
          `select outcome from private.record_reply(
            $1,$2,$3,$4,$5,$6,null,null,null,'Synthetic reply',false,null,$8,false,null,$7)`,
          [
            reply.enrollment,
            reply.observation,
            connectionId,
            reply.providerCampaign,
            leadEmail,
            mailboxAddress,
            correlationId,
            replyOccurredAt,
          ],
        );
        assert.equal(
          recordedReply.rows[0]?.outcome,
          "recorded",
          `${mode} must not prevent the competing actual reply reducer`,
        );
      } finally {
        await workerB.query("rollback");
        const completed = await pendingCompletion;
        const completionSnapshot =
          completed.error === null && mode !== "recovery"
            ? await workerA.query<{ status: string }>(
                "select private.load_sequence_completion_snapshot($1)->>'status' as status",
                [reply.enrollment],
              )
            : null;
        await workerA.query("rollback");
        assert.equal(
          completed.error,
          null,
          `${mode} must settle without deadlock`,
        );
        if (mode !== "recovery") {
          assert.equal(completed.result?.rows[0]?.outcome, "recorded");
          assert.equal(
            completionSnapshot?.rows[0]?.status,
            "completed_no_response",
            "the real final-step confirmation must complete after the competing reply rolls back",
          );
        }
        process.stdout.write(`Completion checkpoint passed: ${mode}.\n`);
      }
    };
    await completionRace("final-send");
    await completionRace("final-send-candidacy");

    // Reverse the schedule: let the send own its ancestor/enrollment locks,
    // stop it at physical-email deduplication, then start the actual reply.
    const completionOwnerPid = (
      await owner.query<{ pid: number }>("select pg_backend_pid() as pid")
    ).rows[0]?.pid;
    assert.ok(completionOwnerPid !== undefined);
    const waitForCompletionBlock = async (blocker: number, blocked: number) => {
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const state = await owner.query<{ blocked: boolean }>(
          "select $1::integer=any(pg_blocking_pids($2::integer)) as blocked",
          [blocker, blocked],
        );
        if (state.rows[0]?.blocked) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(
        "completion race did not reach its bounded lock checkpoint",
      );
    };
    await owner.query("begin");
    await owner.query(
      `select pg_advisory_xact_lock(hashtextextended(
        'sending-physical-email:'||$1::text||':'||$2::text,0))`,
      [connectionId, completionObservations[1]],
    );
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const sendFirst = workerA
      .query<{ outcome: string }>(
        `select outcome from private.record_send_confirmed(
        $1,$2,$2::uuid::text,'Synthetic final send','Synthetic',$3,null,$4)`,
        [
          reply.enrollment,
          completionObservations[1],
          finalSendAt,
          correlationId,
        ],
      )
      .then(
        (result) => ({ result, error: null }),
        (error: unknown) => ({ result: null, error }),
      );
    await waitForCompletionBlock(completionOwnerPid, workerAPid);
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const replySecond = workerB
      .query<{ outcome: string }>(
        `select outcome from private.record_reply(
        $1,$2,$3,$4,$5,$6,null,null,null,'Synthetic reply',false,null,$8,false,null,$7)`,
        [
          reply.enrollment,
          reply.observation,
          connectionId,
          reply.providerCampaign,
          leadEmail,
          mailboxAddress,
          correlationId,
          replyOccurredAt,
        ],
      )
      .then(
        (result) => ({ result, error: null }),
        (error: unknown) => ({ result: null, error }),
      );
    try {
      await waitForCompletionBlock(workerAPid, workerBPid);
    } finally {
      await owner.query("rollback");
    }
    const firstSent = await sendFirst;
    const firstSentSnapshot =
      firstSent.error === null
        ? await workerA.query<{ status: string }>(
            "select private.load_sequence_completion_snapshot($1)->>'status' as status",
            [reply.enrollment],
          )
        : null;
    await workerA.query("rollback");
    const secondReplied = await replySecond;
    await workerB.query("rollback");
    assert.equal(
      firstSent.error,
      null,
      "send-first order must not deadlock on reply-held ancestor foreign keys",
    );
    assert.equal(firstSent.result?.rows[0]?.outcome, "recorded");
    assert.equal(firstSentSnapshot?.rows[0]?.status, "completed_no_response");
    assert.equal(secondReplied.error, null);
    assert.equal(secondReplied.result?.rows[0]?.outcome, "recorded");
    process.stdout.write(
      "Completion checkpoint passed: send-first ancestor ordering.\n",
    );

    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "select private.mark_sending_observation_applied($1,$2)",
      [completionObservations[1], finalSendAt],
    );
    await owner.query("commit");
    await completionRace("recovery");

    const ownerPid = (
      await owner.query<{ pid: number }>("select pg_backend_pid() as pid")
    ).rows[0]?.pid;
    assert.ok(ownerPid !== undefined);
    await owner.query("begin");
    await owner.query(
      `select pg_advisory_xact_lock(hashtextextended(
       $1::text || ':email:' || $2::text, 0))`,
      [connectionId, canonicalThreadId],
    );
    await workerA.query("set role provena_worker");
    const bindPromise = workerA.query<{ outcome: string }>(
      `select outcome from private.bind_sending_conversation_thread($1,$2,$3)`,
      [reply.canonicalConversation, canonicalThreadId, connectionId],
    );
    let waitsForThreadIdentity = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const waiting = await owner.query<{ blocked: boolean }>(
        `select coalesce($1::integer = any(pg_blocking_pids($2::integer)), false) as blocked`,
        [ownerPid, workerAPid],
      );
      if (waiting.rows[0]?.blocked) {
        waitsForThreadIdentity = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(
      waitsForThreadIdentity,
      true,
      "thread binding must wait on the shared identity lock",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_migrator");
    await workerB.query(
      `select 1 from app.conversations where id=$1 for update nowait`,
      [reply.canonicalConversation],
    );
    await workerB.query("rollback");
    await owner.query("commit");
    const bound = await bindPromise;
    assert.equal(
      bound.rows[0]?.outcome,
      "already_bound",
      "thread binding completes after acquiring identity before row lock",
    );

    await workerB.query("begin");
    await workerB.query("set local role provena_migrator");
    await workerB.query(
      "select 1 from app.people where id=$1 for no key update",
      [reply.person],
    );
    await workerA.query("set role provena_worker");
    const recordPromise = workerA
      .query<{ outcome: string }>(
        `select outcome from private.record_reply(
       $1,$2,$3,$4,$5,$6,null,null,null,'Synthetic reply',false,null,$8,false,null,$7)`,
        [
          reply.enrollment,
          reply.observation,
          connectionId,
          reply.providerCampaign,
          leadEmail,
          mailboxAddress,
          correlationId,
          replyOccurredAt,
        ],
      )
      .then(
        (result) => ({ error: null, result }),
        (error: unknown) => ({ error, result: null }),
      );

    let waitsForPerson = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const waiting = await owner.query<{ blocked: boolean }>(
        `select coalesce($1::integer = any(pg_blocking_pids($2::integer)), false) as blocked`,
        [workerBPid, workerAPid],
      );
      if (waiting.rows[0]?.blocked) {
        waitsForPerson = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (!waitsForPerson) {
      await workerB.query("rollback");
      const early = await recordPromise;
      if (early.error !== null) throw early.error;
      assert.fail(
        `record_reply did not wait at Person (early outcome: ${early.result?.rows[0]?.outcome ?? "none"})`,
      );
    }

    try {
      await owner.query("begin");
      await owner.query("set local role provena_migrator");
      await owner.query(
        "select 1 from app.sequence_enrollments where id=$1 for update nowait",
        [reply.enrollment],
      );
      await owner.query("rollback");
    } finally {
      await workerB.query("commit");
    }
    const recorded = await recordPromise;
    if (recorded.error !== null) throw recorded.error;
    assert.equal(
      recorded.result?.rows[0]?.outcome,
      "recorded",
      "the serialized reply must complete",
    );

    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const firstCompensation = await workerA.query<{ outcome: string }>(
      `select outcome from private.claim_enrollment_control_request(
        $1,'reply-resume-race-a',$2,$3,120)`,
      [reply.resumeTransition, randomUUID(), randomUUID()],
    );
    assert.equal(firstCompensation.rows[0]?.outcome, "already_settled");
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const secondCompensation = workerB
      .query<{ outcome: string }>(
        `select outcome from private.claim_enrollment_control_request(
          $1,'reply-resume-race-b',$2,$3,120)`,
        [reply.resumeTransition, randomUUID(), randomUUID()],
      )
      .then(
        (result) => ({ error: null, result }),
        (error: unknown) => ({ error, result: null }),
      );
    let compensationBlocked = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const waiting = await owner.query<{ blocked: boolean }>(
        `select coalesce($1::integer=any(pg_blocking_pids($2::integer)),false) blocked`,
        [workerAPid, workerBPid],
      );
      if (waiting.rows[0]?.blocked) {
        compensationBlocked = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await workerA.query("commit");
    const secondCompensated = await secondCompensation;
    if (secondCompensated.error !== null) throw secondCompensated.error;
    await workerB.query("commit");
    assert.equal(
      compensationBlocked,
      true,
      "competing reply recovery must wait on the provider owner lane",
    );
    assert.equal(secondCompensated.result?.rows[0]?.outcome, "already_settled");
    const compensationState = await owner.query<{
      status: string;
      stop_count: string;
    }>(
      `select enrollment.status,(select count(*) from app.enrollment_control_transitions
        where sequence_enrollment_id=enrollment.id and kind='stop' and cause='reply'
          and outbox_event_id is not null) stop_count
       from app.sequence_enrollments enrollment where enrollment.id=$1`,
      [reply.enrollment],
    );
    assert.deepEqual(compensationState.rows[0], {
      status: "replied",
      stop_count: "1",
    });

    const runExternalMessageWriterRace = async ({
      externalMessageId,
      externalThreadId,
      firstLabel,
      firstQuery,
      firstOutcome = "recorded",
      secondObservationId,
      occurredAt,
    }: {
      externalMessageId: string;
      externalThreadId: string;
      firstLabel: string;
      firstQuery: string;
      firstOutcome?: "recorded" | "settled";
      secondObservationId: string | undefined;
      occurredAt: Date;
    }) => {
      assert.ok(secondObservationId !== undefined);
      await owner.query("begin");
      await owner.query(
        `select pg_advisory_xact_lock(hashtextextended(
         'sending-external-message:' || $1::text || ':email:' || $2::text, 0))`,
        [connectionId, externalMessageId],
      );
      await workerA.query("begin");
      await workerA.query("set local role provena_worker");
      const first = workerA.query<{ outcome: string }>(firstQuery).then(
        (result) => ({ error: null, result }),
        (error: unknown) => ({ error, result: null }),
      );

      let firstBlocked = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await owner.query<{ blocked: boolean }>(
          `select coalesce($1::integer = any(pg_blocking_pids($2::integer)), false)
             as blocked`,
          [ownerPid, workerAPid],
        );
        if (waiting.rows[0]?.blocked) {
          firstBlocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(
        firstBlocked,
        true,
        `${firstLabel} must wait on the shared external-message identity`,
      );

      await workerB.query("begin");
      await workerB.query("set local role provena_worker");
      const second = workerB
        .query<{ outcome: string }>(
          `select outcome from private.record_unattributed_inbound(
           $1,$2,$3,'Cross-writer reply',false,'Re: Cross-writer',$4,$5,$6,$7)`,
          [
            secondObservationId,
            externalMessageId,
            externalThreadId,
            leadEmail,
            mailboxAddress,
            occurredAt,
            correlationId,
          ],
        )
        .then(
          (result) => ({ error: null, result }),
          (error: unknown) => ({ error, result: null }),
        );

      // Intake now takes the provider connection before external identity.
      // The first writer may hold that ancestor while waiting on our identity
      // lock, so prove either direct blocking or that exact transitive chain.
      let secondBlocked = false;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const waiting = await owner.query<{ blocked: boolean }>(
          `select coalesce($1::integer = any(pg_blocking_pids($3::integer)), false)
             or (coalesce($2::integer = any(pg_blocking_pids($3::integer)), false)
               and coalesce($1::integer = any(pg_blocking_pids($2::integer)), false))
             as blocked`,
          [ownerPid, workerAPid, workerBPid],
        );
        if (waiting.rows[0]?.blocked) {
          secondBlocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!secondBlocked) {
        await owner.query("rollback");
        await Promise.allSettled([first, second]);
        await Promise.allSettled([
          workerA.query("rollback"),
          workerB.query("rollback"),
        ]);
        assert.fail(
          `unmatched reply must serialize behind ${firstLabel} on the shared identity`,
        );
      }

      await owner.query("commit");
      const firstResult = await first;
      if (firstResult.error !== null) {
        await Promise.allSettled([
          workerA.query("rollback"),
          workerB.query("rollback"),
        ]);
        assert.notEqual(
          (firstResult.error as { code?: string }).code,
          "23505",
          `${firstLabel} must not leak a unique violation`,
        );
        throw firstResult.error;
      }
      assert.equal(firstResult.result?.rows[0]?.outcome, firstOutcome);
      await workerA.query("commit");

      const secondResult = await second;
      if (secondResult.error !== null) {
        await workerB.query("rollback");
        assert.notEqual(
          (secondResult.error as { code?: string }).code,
          "23505",
          `unmatched reply after ${firstLabel} must not leak a unique violation`,
        );
        throw secondResult.error;
      }
      // The provider email id already names another message, so this is a
      // permanent disagreement about ownership rather than a content mismatch.
      assert.equal(
        secondResult.result?.rows[0]?.outcome,
        "owner_conflict",
        `unmatched reply must fail safely after ${firstLabel} owns the identity`,
      );
      await workerB.query("commit");
    };

    const sendRaceExternalMessageId = `snd14-send-race-${randomUUID()}`;
    const bounceRaceExternalMessageId = `snd14-bounce-race-${randomUUID()}`;
    const sendRaceExternalThreadId = `snd14-send-race-thread-${randomUUID()}`;
    const bounceRaceExternalThreadId = `snd14-bounce-race-thread-${randomUUID()}`;
    const sendRaceOccurredAt = new Date();
    const bounceRaceOccurredAt = new Date(sendRaceOccurredAt.getTime() + 1);
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.sequence_step_executions(
       id,sequence_enrollment_id,campaign_version_id,provider_connection_id,
       channel,candidacy_id,campaign_step_id,status,scheduled_for,attempt_number)
       values($1,$2,$3,$4,'email',$5,$6,'scheduled',$7,1),
         ($8,$2,$3,$4,'email',$5,$6,'scheduled',$7,2)`,
      [
        reply.bounceRaceExecution,
        reply.enrollment,
        reply.version,
        connectionId,
        reply.candidacy,
        reply.stepA,
        bounceRaceOccurredAt,
        reply.sendRaceExecution,
      ],
    );
    await owner.query(
      `insert into app.sending_observations(
       id,provider_connection_id,provider,kind,source,provider_resource_type,
       provider_resource_id,occurred_at,evidence_sha256,association_state,
       sequence_enrollment_id,application_state,correlation_id,
       observed_provider_campaign_external_id,observed_mailbox_address,
       observed_lead_email,observed_provena_enrollment_id,reply_content_sha256,
       campaign_version_id,sequence_step_execution_id)
       values
       ($1,$5,'instantly','send','reconcile','email',$6,$8,repeat('1',64),
        'attributed',$10,'pending',$11,$12,$13,$14,$10,null,null,null),
       ($2,$5,'instantly','unattributed_inbound','reconcile','email',$6,$8,
        repeat('2',64),'unresolved',null,'pending',$11,null,$13,null,null,
        private.reply_observation_content_sha256(
          $6,$15,'Cross-writer reply',false,'Re: Cross-writer',$14,$13,$8,false),null,null),
       ($3,$5,'instantly','hard_bounce','reconcile','email',$7,$9,repeat('3',64),
        'attributed',$10,'pending',$11,$12,$13,$14,$10,null,$17,$18),
       ($4,$5,'instantly','unattributed_inbound','reconcile','email',$7,$9,
        repeat('4',64),'unresolved',null,'pending',$11,null,$13,null,null,
        private.reply_observation_content_sha256(
          $7,$16,'Cross-writer reply',false,'Re: Cross-writer',$14,$13,$9,false),null,null)`,
      [
        reply.sendRaceObservation,
        reply.sendRaceUnmatchedObservation,
        reply.bounceRaceObservation,
        reply.bounceRaceUnmatchedObservation,
        connectionId,
        sendRaceExternalMessageId,
        bounceRaceExternalMessageId,
        sendRaceOccurredAt,
        bounceRaceOccurredAt,
        reply.enrollment,
        correlationId,
        providerCampaignExternalId,
        mailboxAddress,
        leadEmail,
        sendRaceExternalThreadId,
        bounceRaceExternalThreadId,
        reply.version,
        reply.bounceRaceExecution,
      ],
    );
    await owner.query("commit");

    // Confirmation retains provider resource identity in its observation. Only
    // verified outbound attribution writes the email-server Message-ID.
    await owner.query("set role provena_worker");
    const sendRaceConfirmation = await owner.query<{
      outcome: string;
      message_id: string;
    }>(
      `select outcome,message_id from private.record_send_confirmed(
        $1,$2,null,null,null,$3,null,$4)`,
      [
        reply.enrollment,
        reply.sendRaceObservation,
        sendRaceOccurredAt,
        correlationId,
      ],
    );
    assert.equal(sendRaceConfirmation.rows[0]?.outcome, "recorded");
    const sendRaceMessageId = sendRaceConfirmation.rows[0]?.message_id;
    assert.ok(sendRaceMessageId !== undefined);
    await owner.query("reset role");

    await runExternalMessageWriterRace({
      externalMessageId: sendRaceExternalMessageId,
      externalThreadId: sendRaceExternalThreadId,
      firstLabel: "outbound attribution",
      firstOutcome: "settled",
      firstQuery: `select outcome from private.settle_sending_observation_attribution(
        '${reply.sendRaceObservation}','${reply.sendRaceExecution}','${reply.version}',
        '${sendRaceMessageId}','${sendRaceExternalMessageId}','Cross-writer send','Cross-writer',now())`,
      secondObservationId: reply.sendRaceUnmatchedObservation,
      occurredAt: sendRaceOccurredAt,
    });
    await runExternalMessageWriterRace({
      externalMessageId: bounceRaceExternalMessageId,
      externalThreadId: bounceRaceExternalThreadId,
      firstLabel: "hard bounce",
      firstQuery: `select outcome from private.record_hard_bounce(
        '${reply.bounceRaceObservation}','${correlationId}')`,
      secondObservationId: reply.bounceRaceUnmatchedObservation,
      occurredAt: bounceRaceOccurredAt,
    });

    const raceExternalMessageId = `snd14-race-${randomUUID()}`;
    const raceMatchedOccurredAt = new Date();
    const raceUnmatchedOccurredAt = new Date(
      raceMatchedOccurredAt.getTime() + 1,
    );
    const raceMatchedThreadId = `snd14-race-matched-thread-${randomUUID()}`;
    const raceUnmatchedThreadId = `snd14-race-unmatched-thread-${randomUUID()}`;
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.sending_observations(
       id,provider_connection_id,provider,kind,source,provider_resource_type,
       provider_resource_id,occurred_at,evidence_sha256,association_state,
       sequence_enrollment_id,application_state,correlation_id,
       observed_provider_campaign_external_id,observed_mailbox_address,
       observed_lead_email,reply_content_sha256)
       values
       ($1,$3,'instantly','reply','reconcile','email',$4,$5,repeat('d',64),
       'attributed',$7,'pending',$8,$9,$10,$11,
       private.reply_observation_content_sha256(
         $4,$12,'Race reply',false,'Re: Race',null,$10,$5,false)),
       ($2,$3,'instantly','unattributed_inbound','reconcile','email',$4,$6,
        repeat('e',64),'unresolved',null,'pending',$8,null,$10,null,
        private.reply_observation_content_sha256(
          $4,$13,'Race reply',false,'Re: Race',$11,$10,$6,false))`,
      [
        reply.raceMatchedObservation,
        reply.raceUnmatchedObservation,
        connectionId,
        raceExternalMessageId,
        raceMatchedOccurredAt,
        raceUnmatchedOccurredAt,
        reply.enrollment,
        correlationId,
        providerCampaignExternalId,
        mailboxAddress,
        leadEmail,
        raceMatchedThreadId,
        raceUnmatchedThreadId,
      ],
    );
    await owner.query("commit");
    await owner.query("begin");
    await owner.query(
      `select pg_advisory_xact_lock(hashtextextended(
       'sending-external-message:' || $1::text || ':email:' || $2::text, 0))`,
      [connectionId, raceExternalMessageId],
    );
    await Promise.all([workerA.query("begin"), workerB.query("begin")]);
    await Promise.all([
      workerA.query("set local role provena_worker"),
      workerB.query("set local role provena_worker"),
    ]);
    const matchedRace = workerA.query<{ outcome: string }>(
      `select outcome from private.record_reply(
       $1,$2,$3,$4,$5,$6,null,$7,$8,'Race reply',false,'Re: Race',$9,
       false,null,$10)`,
      [
        reply.enrollment,
        reply.raceMatchedObservation,
        connectionId,
        reply.providerCampaign,
        leadEmail,
        mailboxAddress,
        raceExternalMessageId,
        raceMatchedThreadId,
        raceMatchedOccurredAt,
        correlationId,
      ],
    );
    const unmatchedRace = workerB.query<{ outcome: string }>(
      `select outcome from private.record_unattributed_inbound(
       $1,$2,$3,'Race reply',false,'Re: Race',$4,$5,$6,$7)`,
      [
        reply.raceUnmatchedObservation,
        raceExternalMessageId,
        raceUnmatchedThreadId,
        leadEmail,
        mailboxAddress,
        raceUnmatchedOccurredAt,
        correlationId,
      ],
    );
    let bothWaitForExternalIdentity = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const waiting = await owner.query<{
        matched_blocked: boolean;
        unmatched_blocked: boolean;
      }>(
        `select
         (coalesce($1::integer = any(pg_blocking_pids($2::integer)), false)
           or (coalesce($3::integer = any(pg_blocking_pids($2::integer)), false)
             and coalesce($1::integer = any(pg_blocking_pids($3::integer)), false)))
           as matched_blocked,
         (coalesce($1::integer = any(pg_blocking_pids($3::integer)), false)
           or (coalesce($2::integer = any(pg_blocking_pids($3::integer)), false)
             and coalesce($1::integer = any(pg_blocking_pids($2::integer)), false)))
           as unmatched_blocked`,
        [ownerPid, workerAPid, workerBPid],
      );
      if (
        waiting.rows[0]?.matched_blocked &&
        waiting.rows[0]?.unmatched_blocked
      ) {
        bothWaitForExternalIdentity = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (!bothWaitForExternalIdentity) {
      await owner.query("rollback");
      await Promise.allSettled([matchedRace, unmatchedRace]);
      await Promise.allSettled([
        workerA.query("rollback"),
        workerB.query("rollback"),
      ]);
      assert.fail(
        "both reply reducers must wait on the same external-message identity",
      );
    }
    await owner.query("commit");

    const firstRace = await Promise.race([
      matchedRace.then((result) => ({ client: workerA, result })),
      unmatchedRace.then((result) => ({ client: workerB, result })),
    ]);
    assert.equal(firstRace.result.rows[0]?.outcome, "recorded");
    await firstRace.client.query("commit");
    const secondRace =
      firstRace.client === workerA ? await unmatchedRace : await matchedRace;
    // A matched and an ownerless reply for one provider email disagree about its
    // owner, which is reported as such rather than as a content mismatch.
    assert.equal(secondRace.rows[0]?.outcome, "owner_conflict");
    await (firstRace.client === workerA ? workerB : workerA).query("commit");

    // A late body: the direct attach of a redelivered observation and a second,
    // differently keyed poll observation of the same email must serialise on
    // the external-message identity, so exactly one of them writes the body.
    const lateEmailId = `snd-t4-late-${randomUUID()}`;
    const lateSender = `late-${reply.person}@example.test`;
    const lateAt = new Date(replyOccurredAt.valueOf() + 3_600_000);
    const latePollAt = new Date(lateAt.valueOf() - 55_000);
    const lateObservation = async (
      occurredAt: Date,
      body: string,
    ): Promise<string> => {
      const recorded = await owner.query<{ observation_id: string }>(
        `select observation_id from private.record_sending_observation(
         $1,'unattributed_inbound','reconcile',null,'email',$2,$3,$3,$4,null,
         null,$5,null,null,$6,null,null,$2,null,$7,$8,'Re: late',$9,false)`,
        [
          connectionId,
          lateEmailId,
          occurredAt,
          randomUUID().replaceAll("-", "").repeat(2),
          correlationId,
          mailboxAddress,
          body,
          body === "",
          lateSender,
        ],
      );
      const observationId = recorded.rows[0]?.observation_id;
      assert.ok(observationId !== undefined);
      return observationId;
    };
    await owner.query("begin");
    await owner.query("set local role provena_worker");
    const lateWebhookObservation = await lateObservation(lateAt, "");
    assert.equal(
      (
        await owner.query<{ outcome: string }>(
          `select outcome from private.record_unattributed_inbound(
           $1,$2,null,'',true,'Re: late',$3,$4,$5,$6,false)`,
          [
            lateWebhookObservation,
            lateEmailId,
            lateSender,
            mailboxAddress,
            lateAt,
            correlationId,
          ],
        )
      ).rows[0]?.outcome,
      "recorded",
    );
    const latePollObservation = await lateObservation(latePollAt, "Late body");
    await owner.query("commit");
    await owner.query("begin");
    await owner.query(
      `select pg_advisory_xact_lock(hashtextextended(
       'sending-external-message:' || $1::text || ':email:' || $2::text, 0))`,
      [connectionId, lateEmailId],
    );
    await Promise.all([workerA.query("begin"), workerB.query("begin")]);
    await Promise.all([
      workerA.query("set local role provena_worker"),
      workerB.query("set local role provena_worker"),
    ]);
    const directAttach = workerA.query<{ outcome: string }>(
      `select outcome from private.record_reply_content(
       $1,$2,$3,null,'Late body','Re: late',$4,$5,$6,false,$7)`,
      [
        lateWebhookObservation,
        connectionId,
        lateEmailId,
        lateSender,
        mailboxAddress,
        lateAt,
        correlationId,
      ],
    );
    const pollAttach = workerB.query<{ outcome: string }>(
      `select outcome from private.record_unattributed_inbound(
       $1,$2,null,'Late body',false,'Re: late',$3,$4,$5,$6,false)`,
      [
        latePollObservation,
        lateEmailId,
        lateSender,
        mailboxAddress,
        latePollAt,
        correlationId,
      ],
    );
    let bothWaitForLateContent = false;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const waiting = await owner.query<{ direct: boolean; poll: boolean }>(
        `select
         (coalesce($1::integer = any(pg_blocking_pids($2::integer)), false)
           or (coalesce($3::integer = any(pg_blocking_pids($2::integer)), false)
             and coalesce($1::integer = any(pg_blocking_pids($3::integer)), false))) as direct,
         (coalesce($1::integer = any(pg_blocking_pids($3::integer)), false)
           or (coalesce($2::integer = any(pg_blocking_pids($3::integer)), false)
             and coalesce($1::integer = any(pg_blocking_pids($2::integer)), false))) as poll`,
        [ownerPid, workerAPid, workerBPid],
      );
      if (waiting.rows[0]?.direct && waiting.rows[0]?.poll) {
        bothWaitForLateContent = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (!bothWaitForLateContent) {
      await owner.query("rollback");
      await Promise.allSettled([directAttach, pollAttach]);
      await Promise.allSettled([
        workerA.query("rollback"),
        workerB.query("rollback"),
      ]);
      assert.fail(
        "both late-content writers must wait on the same external-message identity",
      );
    }
    await owner.query("commit");
    const firstLate = await Promise.race([
      directAttach.then((result) => ({ client: workerA, result })),
      pollAttach.then((result) => ({ client: workerB, result })),
    ]);
    await firstLate.client.query("commit");
    const secondLate =
      firstLate.client === workerA ? await pollAttach : await directAttach;
    await (firstLate.client === workerA ? workerB : workerA).query("commit");
    const lateOutcomes = [
      firstLate.client === workerA
        ? firstLate.result.rows[0]?.outcome
        : secondLate.rows[0]?.outcome,
      firstLate.client === workerB
        ? firstLate.result.rows[0]?.outcome
        : secondLate.rows[0]?.outcome,
    ];
    assert.equal(lateOutcomes[1], "duplicate");
    assert.ok(
      lateOutcomes[0] === "attached" || lateOutcomes[0] === "already_available",
    );
    const lateMessage = await owner.query<{
      audits: number;
      body: string;
      messages: number;
      pollState: string;
    }>(
      `select
        (select count(*)::int from app.messages
         where provider_connection_id=$1 and external_message_id=$2) as messages,
        (select body_text || '|' || content_availability from app.messages
         where provider_connection_id=$1 and external_message_id=$2) as body,
        (select count(*)::int from app.audit_events audit
         join app.messages message on message.id=audit.resource_id
         where audit.action='sending.reply_content_attached'
           and message.external_message_id=$2) as audits,
        (select application_state from app.sending_observations where id=$3)
          as "pollState"`,
      [connectionId, lateEmailId, latePollObservation],
    );
    assert.deepEqual(lateMessage.rows[0], {
      audits: 1,
      body: "Late body|available",
      messages: 1,
      pollState: "applied",
    });

    // A forwarded reply was routed before another ordinary release claimed
    // its actual sender address. The locked writer must refuse, and recovery
    // must serialize two retries into one ownerless message and one audit.
    const ownershipRaceEmail = `ownership-race-${randomUUID()}`;
    const ownershipRaceSender = `forwarder-${randomUUID()}@example.test`;
    const ownershipRaceAt = new Date();
    const competingEnrollment = randomUUID();
    await owner.query("begin");
    await owner.query("set local role provena_worker");
    const ownershipObservation = (
      await owner.query<{ observation_id: string }>(
        `select observation_id from private.record_sending_observation(
          $1,'reply','reconcile',null,'email',$2,$3,$3,$4,$5,null,$6,
          null,$7,$8,$9,null,$2,null,'Forwarded body',false,'Re: forwarding',$10,true)`,
        [
          connectionId,
          ownershipRaceEmail,
          ownershipRaceAt,
          randomUUID().replaceAll("-", "").repeat(2),
          reply.enrollment,
          correlationId,
          providerCampaignExternalId,
          mailboxAddress,
          leadEmail,
          ownershipRaceSender,
        ],
      )
    ).rows[0]?.observation_id;
    assert.ok(ownershipObservation !== undefined);
    await owner.query("commit");
    await workerA.query("begin");
    await workerA.query("set local role provena_migrator");
    await workerA.query(
      "select 1 from app.provider_connections where id=$1 for no key update",
      [connectionId],
    );
    await workerA.query(
      "select 1 from app.companies where id=$1 for no key update",
      [reply.company],
    );
    await workerA.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
        candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
        company_id,sending_inbox_id,enrolled_at,completed_at,idempotency_key)
       select $1::uuid,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
        channel,contact_method_id,'completed_no_response',provider_connection_id,company_id,
        sending_inbox_id,now(),now(),$1::uuid::text from app.sequence_enrollments where id=$2`,
      [competingEnrollment, reply.enrollment],
    );
    await workerA.query(
      `insert into app.sending_address_ownership(sending_inbox_id,company_id,
        normalized_email,person_id,provider_campaign_id,sequence_enrollment_id)
       values($1,$2,$3,$4,$5,$6)`,
      [
        reply.inbox,
        reply.company,
        ownershipRaceSender,
        reply.person,
        reply.providerCampaign,
        competingEnrollment,
      ],
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const racedReply = workerB.query<{ outcome: string }>(
      `select outcome from private.record_reply(
        $1,$2,$3,$4,$5,$6,null,$7,null,'Forwarded body',false,
        'Re: forwarding',$8,true,null,$9,$10)`,
      [
        reply.enrollment,
        ownershipObservation,
        connectionId,
        reply.providerCampaign,
        leadEmail,
        mailboxAddress,
        ownershipRaceEmail,
        ownershipRaceAt,
        correlationId,
        ownershipRaceSender,
      ],
    );
    await waitForCompletionBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    assert.equal((await racedReply).rows[0]?.outcome, "observation_mismatch");
    await workerB.query("commit");
    const recoverOwnershipSql = `select outcome from private.record_unattributed_inbound(
      $1,$2,null,'Forwarded body',false,'Re: forwarding',$3,$4,$5,$6,false)`;
    const recoverOwnershipArgs = [
      ownershipObservation,
      ownershipRaceEmail,
      ownershipRaceSender,
      mailboxAddress,
      ownershipRaceAt,
      correlationId,
    ];
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    assert.equal(
      (
        await workerA.query<{ outcome: string }>(
          recoverOwnershipSql,
          recoverOwnershipArgs,
        )
      ).rows[0]?.outcome,
      "recorded",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const replayOwnership = workerB.query<{ outcome: string }>(
      recoverOwnershipSql,
      recoverOwnershipArgs,
    );
    await waitForCompletionBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    assert.equal((await replayOwnership).rows[0]?.outcome, "duplicate");
    await workerB.query("commit");
    const recoveredOwnership = await owner.query<{
      messages: number;
      audits: number;
      state: string;
    }>(
      `select
      (select count(*)::int from app.messages where provider_connection_id=$1
        and external_message_id=$2 and company_id is null and role_id is null) as messages,
      (select count(*)::int from app.audit_events where resource_id=$3
        and action='sending.reply_ownership_conflict') as audits,
      (select kind || ':' || association_state || ':' || application_state
        from app.sending_observations where id=$3 and sequence_enrollment_id is null) as state`,
      [connectionId, ownershipRaceEmail, ownershipObservation],
    );
    assert.deepEqual(recoveredOwnership.rows[0], {
      messages: 1,
      audits: 1,
      state: "reply:conflict:applied",
    });

    const historyResourceId = randomUUID();
    const historyOccurredAt = new Date(replyOccurredAt.valueOf() + 86_400_000);
    const historyArgs = [
      connectionId,
      historyResourceId,
      `synthetic-message-${historyResourceId}`,
      providerCampaignExternalId,
      mailboxAddress,
      leadEmail,
      historyOccurredAt,
      new Date(historyOccurredAt.valueOf() + 5_000),
      historyResourceId.replaceAll("-", "").repeat(2),
      correlationId,
    ];
    const recoverHistorySql = `select outcome from private.recover_outbound_history_send(
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`;
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    assert.equal(
      (await workerA.query<{ outcome: string }>(recoverHistorySql, historyArgs))
        .rows[0]?.outcome,
      "recorded",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const concurrentHistoryReplay = workerB.query<{ outcome: string }>(
      recoverHistorySql,
      historyArgs,
    );
    await waitForCompletionBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    assert.equal((await concurrentHistoryReplay).rows[0]?.outcome, "duplicate");
    await workerB.query("commit");
    const recoveredSend = await owner.query<{
      observations: number;
      deliveries: number;
    }>(
      `select count(distinct observation.id)::int as observations,
        count(delivery.id)::int as deliveries
      from app.sending_observations observation
      left join app.message_delivery_events delivery
        on delivery.sending_observation_id=observation.id and delivery.status='sent'
      where observation.provider_connection_id=$1 and observation.provider_resource_id=$2`,
      [connectionId, historyResourceId],
    );
    assert.deepEqual(recoveredSend.rows[0], { observations: 1, deliveries: 1 });

    // A dispatched Resume keeps its actual ordinal owner/effect claim while
    // two ownerless observations race. Only settlement may queue compensation.
    const holdEnrollment = randomUUID();
    const holdProvider = randomUUID();
    const holdMapping = randomUUID();
    const holdResume = randomUUID();
    const holdOwnerToken = randomUUID();
    const holdEffectToken = randomUUID();
    const holdExternalCampaign = `hold-campaign-${randomUUID()}`;
    const holdExternalMessage = `hold-message-${randomUUID()}`;
    const holdOccurredAt = new Date();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "update app.provider_campaigns set retired_at=now() where id=$1",
      [reply.providerCampaign],
    );
    await owner.query(
      `insert into app.provider_object_mappings(id,provider_connection_id,
      object_type,internal_type,internal_id,external_id,metadata_json,first_seen_at)
      values($1,$2,'campaign','provider_campaign',$3,$4,'{}',now())`,
      [holdMapping, connectionId, holdProvider, holdExternalCampaign],
    );
    await owner.query(
      `insert into app.provider_campaigns(id,campaign_id,role_id,company_id,
      sending_inbox_id,provider_connection_id,provider_mapping_id)
      values($1,$2,$3,$4,$5,$6,$7)`,
      [
        holdProvider,
        reply.campaign,
        reply.role,
        reply.company,
        reply.inbox,
        connectionId,
        holdMapping,
      ],
    );
    await owner.query(
      `insert into app.sequence_enrollments(id,campaign_membership_id,campaign_version_id,
      candidacy_id,person_id,channel,contact_method_id,status,provider_connection_id,
      company_id,sending_inbox_id,enrolled_at,idempotency_key)
      select $1::uuid,campaign_membership_id,campaign_version_id,candidacy_id,person_id,
      channel,contact_method_id,'paused',provider_connection_id,company_id,sending_inbox_id,
      now(),$1::uuid::text from app.sequence_enrollments where id=$2`,
      [holdEnrollment, reply.enrollment],
    );
    await owner.query(
      `insert into app.sending_address_ownership(sending_inbox_id,company_id,
      normalized_email,person_id,provider_campaign_id,sequence_enrollment_id)
      values($1,$2,$3,$4,$5,$6)`,
      [
        reply.inbox,
        reply.company,
        leadEmail,
        reply.person,
        holdProvider,
        holdEnrollment,
      ],
    );
    await owner.query(
      `insert into app.enrollment_control_transitions(id,sequence_enrollment_id,
      provider_campaign_id,campaign_id,role_id,company_id,campaign_membership_id,person_id,
      contact_method_id,kind,cause,control_generation,desired_target,request_hash,actor_kind)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,'resume','mailbox_unusable',1,'active',repeat('e',64),'system')`,
      [
        holdResume,
        holdEnrollment,
        holdProvider,
        reply.campaign,
        reply.role,
        reply.company,
        reply.membership,
        reply.person,
        reply.contact,
      ],
    );
    await owner.query("select private.append_enrollment_control_event($1,$2)", [
      holdResume,
      correlationId,
    ]);
    const actualClaim = await owner.query<{
      outcome: string;
      effect_generation: string;
      mode: string;
    }>(
      `select claim.* from app.enrollment_control_transitions transition
      cross join lateral private.claim_provider_campaign_control(transition.control_request_id,$2,$3,120) claim
      where transition.id=$1`,
      [holdResume, holdOwnerToken, holdEffectToken],
    );
    assert.equal(actualClaim.rows[0]?.outcome, "claimed");
    await owner.query(
      `update app.enrollment_control_transitions transition set state='running',
      claimed_by='synthetic-dispatched-resume',claim_token=$2,lease_expires_at=request.lease_expires_at,
      owner_claim_generation=request.claim_generation,effect_claim_token=$3,effect_claim_generation=$4,
      claim_mode=$5,dispatched_at=now()
      from app.provider_campaign_control_requests request
      where transition.id=$1 and request.id=transition.control_request_id`,
      [
        holdResume,
        holdOwnerToken,
        holdEffectToken,
        actualClaim.rows[0]?.effect_generation,
        actualClaim.rows[0]?.mode,
      ],
    );
    await owner.query("set local role provena_worker");
    const holdObservation = (
      await owner.query<{ observation_id: string }>(
        `select observation_id from private.record_sending_observation($1,'reply','reconcile',null,'email',
       $2,$3,$3,$4,$5,null,$6,null,$7,$8,$9,null,$2,null,'Ambiguous body',false,null,$9,false)`,
        [
          connectionId,
          holdExternalMessage,
          holdOccurredAt,
          randomUUID().replaceAll("-", "").repeat(2),
          holdEnrollment,
          correlationId,
          holdExternalCampaign,
          mailboxAddress,
          leadEmail,
        ],
      )
    ).rows[0]?.observation_id;
    assert.ok(holdObservation);
    await owner.query("commit");
    const holdWriteSql = `select outcome from private.record_unattributed_inbound(
      $1,$2,null,'Ambiguous body',false,null,$3,$4,$5,$6,false)`;
    const holdWriteArgs = [
      holdObservation,
      holdExternalMessage,
      leadEmail,
      mailboxAddress,
      holdOccurredAt,
      correlationId,
    ];
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query("select 1 from app.campaigns where id=$1 for update", [
      reply.campaign,
    ]);
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const simultaneousResume = workerA.query<{ outcome: string }>(
      "select private.resume_enrollment($1,$2,$3,$4,$5)->>'outcome' outcome",
      [memberId, authUserId, reply.role, holdEnrollment, correlationId],
    );
    await waitForCompletionBlock(ownerPid, workerAPid);
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const simultaneousCapture = workerB.query<{ outcome: string }>(
      holdWriteSql,
      holdWriteArgs,
    );
    await waitForCompletionBlock(workerAPid, workerBPid);
    await owner.query("commit");
    assert.equal((await simultaneousResume).rows[0]?.outcome, "held");
    await workerA.query("commit");
    assert.equal((await simultaneousCapture).rows[0]?.outcome, "recorded");
    await workerB.query("commit");

    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    assert.equal(
      (await workerA.query<{ outcome: string }>(holdWriteSql, holdWriteArgs))
        .rows[0]?.outcome,
      "duplicate",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const holdReplay = workerB.query<{ outcome: string }>(
      holdWriteSql,
      holdWriteArgs,
    );
    await waitForCompletionBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    assert.equal((await holdReplay).rows[0]?.outcome, "duplicate");
    await workerB.query("commit");
    const holdSnapshot = await owner.query<{
      status: string;
      obligations: number;
      stops: number;
      claim: string;
    }>(
      `select enrollment.status,
       (select count(*)::int from app.reply_ownership_hold_obligations where sequence_enrollment_id=$1) obligations,
       (select count(*)::int from app.enrollment_control_transitions where sequence_enrollment_id=$1 and kind='stop') stops,
       (select claim_token from app.enrollment_control_transitions where id=$2) claim
       from app.sequence_enrollments enrollment where enrollment.id=$1`,
      [holdEnrollment, holdResume],
    );
    assert.deepEqual(holdSnapshot.rows[0], {
      status: "stopping",
      obligations: 1,
      stops: 0,
      claim: holdOwnerToken,
    });
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const settleHoldSql = `select private.record_enrollment_control_failure($1,$2,'synthetic_timeout',false) outcome`;
    assert.equal(
      (
        await workerA.query<{ outcome: string }>(settleHoldSql, [
          holdResume,
          holdOwnerToken,
        ])
      ).rows[0]?.outcome,
      "retry",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const settleReplay = workerB.query<{ outcome: string }>(settleHoldSql, [
      holdResume,
      holdOwnerToken,
    ]);
    await waitForCompletionBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    assert.equal((await settleReplay).rows[0]?.outcome, "stale_claim");
    await workerB.query("commit");
    const compensatedHold = await owner.query<{
      state: string;
      stops: number;
      obligations: number;
    }>(
      `select transition.state,
      (select count(*)::int from app.enrollment_control_transitions where sequence_enrollment_id=$1
       and kind='stop' and cause='reply_ownership_ambiguous' and outbox_event_id is not null) stops,
      (select count(*)::int from app.reply_ownership_hold_obligations where sequence_enrollment_id=$1
       and resolved_at is null) obligations
      from app.enrollment_control_transitions transition where id=$2`,
      [holdEnrollment, holdResume],
    );
    assert.deepEqual(compensatedHold.rows[0], {
      state: "superseded",
      stops: 1,
      obligations: 1,
    });

    // A provider thread merge may replace the exact enrollment conversation
    // after review discovers it. The review must refuse the stale target before
    // resolving any obligation, rather than linking through its old snapshot.
    const reviewExternalId = `historical-review-race-${randomUUID()}`;
    const reviewAt = new Date();
    await owner.query("begin");
    await owner.query("set local role provena_worker");
    const reviewObservation = await owner.query<{ observation_id: string }>(
      `select observation_id from private.record_sending_observation(
        $1,'unattributed_inbound','reconcile',null,'email',$2,$3,null,$4,
        null,null,$5,null,null,$6,null,null,$2,null,'Review target race',false,null,$7,false)`,
      [
        connectionId,
        reviewExternalId,
        reviewAt,
        randomUUID().replaceAll("-", "").repeat(2),
        correlationId,
        mailboxAddress,
        leadEmail,
      ],
    );
    assert.ok(reviewObservation.rows[0]?.observation_id);
    const reviewCapture = await owner.query<{
      outcome: string;
      message_id: string;
    }>(
      `select outcome,message_id from private.record_unattributed_inbound(
        $1,$2,null,'Review target race',false,null,$3,$4,$5,$6,false)`,
      [
        reviewObservation.rows[0].observation_id,
        reviewExternalId,
        leadEmail,
        mailboxAddress,
        reviewAt,
        correlationId,
      ],
    );
    assert.equal(reviewCapture.rows[0]?.outcome, "recorded");
    const reviewMessageId = reviewCapture.rows[0]?.message_id;
    assert.ok(reviewMessageId);
    const reviewTarget = await owner.query<{ conversation_id: string }>(
      `select conversation_id from private.ensure_enrollment_conversation($1,$2)`,
      [holdEnrollment, correlationId],
    );
    const discoveredReviewTarget = reviewTarget.rows[0]?.conversation_id;
    assert.ok(discoveredReviewTarget);
    const canonicalReviewTarget = await owner.query<{
      conversation_id: string;
    }>(
      `select conversation_id from private.ensure_enrollment_conversation($1,$2)`,
      [reply.enrollment, correlationId],
    );
    const canonicalReviewConversation =
      canonicalReviewTarget.rows[0]?.conversation_id;
    assert.ok(canonicalReviewConversation);
    assert.notEqual(canonicalReviewConversation, discoveredReviewTarget);
    await owner.query("set local role provena_migrator");
    const canonicalReviewIdentity = await owner.query<{
      external_thread_id: string | null;
    }>(`select external_thread_id from app.conversations where id=$1`, [
      canonicalReviewConversation,
    ]);
    assert.ok(canonicalReviewIdentity.rows[0]);
    const reviewCanonicalThread =
      canonicalReviewIdentity.rows[0].external_thread_id ??
      `historical-review-canonical-${randomUUID()}`;
    if (canonicalReviewIdentity.rows[0].external_thread_id === null) {
      await owner.query("set local role provena_worker");
      assert.equal(
        (
          await owner.query<{ outcome: string }>(
            `select outcome from private.bind_sending_conversation_thread($1,$2,$3)`,
            [canonicalReviewConversation, reviewCanonicalThread, connectionId],
          )
        ).rows[0]?.outcome,
        "bound",
      );
      await owner.query("set local role provena_migrator");
    }
    const reviewHandoff = await owner.query<{ dispatch_generation: number }>(
      `select dispatch_generation from app.reply_classification_handoffs where message_id=$1`,
      [reviewMessageId],
    );
    assert.ok(reviewHandoff.rows[0]);
    await owner.query("set local role provena_worker");
    assert.equal(
      (
        await owner.query<{ outcome: string }>(
          `select outcome from private.accept_reply_handoff($1,$2,false,now(),$3)`,
          [
            reviewMessageId,
            reviewHandoff.rows[0].dispatch_generation,
            correlationId,
          ],
        )
      ).rows[0]?.outcome,
      "accepted",
    );
    await owner.query("set local role provena_migrator");
    const reviewSource = await owner.query<{
      conversation_id: string;
      triage_lock_version: string;
    }>(
      `select message.conversation_id,conversation.triage_lock_version
       from app.messages message join app.conversations conversation on conversation.id=message.conversation_id
       where message.id=$1`,
      [reviewMessageId],
    );
    const sourceReviewThread = reviewSource.rows[0];
    assert.ok(sourceReviewThread);
    await owner.query("commit");

    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "select 1 from app.conversations where id=$1 for update",
      [discoveredReviewTarget],
    );
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const concurrentReview = workerA.query<{ outcome: string }>(
      `select private.review_historical_reply($1,$2,$3,$4,$5,'link',null,$6,$7,$8,false)->>'outcome' outcome`,
      [
        memberId,
        authUserId,
        sourceReviewThread.conversation_id,
        reviewMessageId,
        holdEnrollment,
        sourceReviewThread.triage_lock_version,
        randomUUID(),
        correlationId,
      ],
    );
    await waitForCompletionBlock(ownerPid, workerAPid);
    await owner.query("set local role provena_worker");
    assert.equal(
      (
        await owner.query<{ outcome: string }>(
          `select outcome from private.bind_sending_conversation_thread($1,$2,$3)`,
          [discoveredReviewTarget, reviewCanonicalThread, connectionId],
        )
      ).rows[0]?.outcome,
      "merged",
    );
    await owner.query("commit");
    assert.equal((await concurrentReview).rows[0]?.outcome, "triage_conflict");
    await workerA.query("commit");
    const reviewedRaceState = await owner.query<{
      conversation_id: string;
      mapped_conversation_id: string;
      old_target_exists: boolean;
      pending_obligations: number;
      resolved_obligations: number;
      match_status: string;
      decisions: number;
    }>(
      `select message.conversation_id,reply.match_status,
       (select conversation_id from app.enrollment_conversations where sequence_enrollment_id=$2) mapped_conversation_id,
       exists(select 1 from app.conversations where id=$3) old_target_exists,
       (select count(*)::int from app.reply_ownership_hold_obligations where message_id=$1 and resolved_at is null) pending_obligations,
       (select count(*)::int from app.reply_ownership_hold_obligations where message_id=$1 and resolved_at is not null) resolved_obligations,
       (select count(*)::int from app.audit_events where resource_id=$1 and action='triage.historical_reply_reviewed') decisions
       from app.messages message join app.replies reply on reply.message_id=message.id where message.id=$1`,
      [reviewMessageId, holdEnrollment, discoveredReviewTarget],
    );
    assert.deepEqual(reviewedRaceState.rows[0], {
      conversation_id: sourceReviewThread.conversation_id,
      mapped_conversation_id: canonicalReviewConversation,
      old_target_exists: false,
      pending_obligations: 1,
      resolved_obligations: 0,
      match_status: "unmatched",
      decisions: 0,
    });

    // A retry can miss the uncommitted receipt, then wait behind the original
    // ownership lane. It must replay before matched-message candidate discovery.
    const reviewCommandId = randomUUID();
    const reviewCommandSql = `select private.review_historical_reply($1,$2,$3,$4,$5,'link',null,$6,$7,$8,false) result`;
    const reviewCommandArgs = [
      memberId,
      authUserId,
      sourceReviewThread.conversation_id,
      reviewMessageId,
      holdEnrollment,
      sourceReviewThread.triage_lock_version,
      reviewCommandId,
      correlationId,
    ];
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const firstReview = await workerA.query<{
      result: { outcome: string; conversationId: string; wasReplayed: boolean };
    }>(reviewCommandSql, reviewCommandArgs);
    assert.equal(firstReview.rows[0]?.result.outcome, "reviewed");
    assert.equal(firstReview.rows[0]?.result.wasReplayed, false);
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const replayReview = workerB.query<{
      result: { outcome: string; conversationId: string; wasReplayed: boolean };
    }>(reviewCommandSql, reviewCommandArgs);
    await waitForCompletionBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    assert.deepEqual((await replayReview).rows[0]?.result, {
      ...firstReview.rows[0]?.result,
      wasReplayed: true,
    });
    await workerB.query("commit");
    const replayReviewState = await owner.query<{
      match_status: string;
      pending_obligations: number;
      decisions: number;
      receipts: number;
    }>(
      `select reply.match_status,
       (select count(*)::int from app.reply_ownership_hold_obligations where message_id=$1 and resolved_at is null) pending_obligations,
       (select count(*)::int from app.audit_events where resource_id=$1 and action='triage.historical_reply_reviewed') decisions,
       (select count(*)::int from app.idempotency_records where scope='historical_reply:'||$1::text and idempotency_key=$2::text) receipts
       from app.replies reply where reply.message_id=$1`,
      [reviewMessageId, reviewCommandId],
    );
    assert.deepEqual(replayReviewState.rows[0], {
      match_status: "manually_matched",
      pending_obligations: 0,
      decisions: 1,
      receipts: 1,
    });

    const consentEmail = `consent-${randomUUID()}@example.test`;
    const consentToken = randomUUID().replaceAll("-", "").repeat(2);
    const adminToken = randomUUID().replaceAll("-", "").repeat(2);
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.provider_connections(provider,scope_type,scope_key,display_name,status,connected_at,config_json,capabilities_json,created_by_member_id)
       select 'instantly','global','global','Synthetic mailbox race','connected',now(),'{}','{}',$1
       where not exists(select 1 from app.provider_connections where provider='instantly' and scope_type='global')`,
      [memberId],
    );
    await owner.query("commit");
    const consentCommand = {
      action: "invite",
      companyId: reply.company,
      roleId: reply.role,
      resourceId: null,
      expectedLockVersion: 0,
      idempotencyKey: randomUUID(),
      correlationId,
      email: consentEmail,
      firstName: "Synthetic",
      lastName: "Client",
      title: "Recruiter",
      tokenHash: consentToken,
      adminTokenHash: adminToken,
    };
    await owner.query("set role provena_migrator");
    const commandSql =
      "select private.command_client_mailbox($1,$2,$3::jsonb) as result";
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const consentInvite = (
      await workerA.query<{ result: { outcome: string; resourceId: string } }>(
        commandSql,
        [memberId, authUserId, JSON.stringify(consentCommand)],
      )
    ).rows[0]?.result;
    assert.equal(consentInvite?.outcome, "accepted");
    assert.ok(consentInvite?.resourceId);
    const startSql =
      "select private.request_client_mailbox_connection($1)->>'outcome' as outcome";
    assert.equal(
      (await workerA.query<{ outcome: string }>(startSql, [consentToken]))
        .rows[0]?.outcome,
      "accepted",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const parallelStart = workerB.query<{ outcome: string }>(startSql, [
      consentToken,
    ]);
    await waitForCompletionBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    assert.equal((await parallelStart).rows[0]?.outcome, "pending");
    await workerB.query("commit");
    assert.equal(
      (
        await owner.query<{ count: number }>(
          "select count(*)::int as count from app.client_mailbox_oauth_sessions where invitation_id=$1",
          [consentInvite.resourceId],
        )
      ).rows[0]?.count,
      1,
      "simultaneous starts persist one provider initialization",
    );
    type ConsentClaim = { id: string; claimToken: string; operation: string };
    const claimSql = "select private.claim_client_mailbox_work() as claim";
    const settleSql =
      "select private.settle_client_mailbox_work($1,$2,$3::jsonb)";
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const initClaim = (await workerA.query<{ claim: ConsentClaim }>(claimSql))
      .rows[0]?.claim;
    assert.equal(initClaim?.operation, "initialize");
    assert.ok(initClaim);
    await workerA.query(settleSql, [
      initClaim.id,
      initClaim.claimToken,
      JSON.stringify({
        outcome: "accepted",
        value: {
          sessionId: "synthetic-race",
          authorizationUrl:
            "https://accounts.google.com/o/oauth2/v2/auth?synthetic=true",
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      }),
    ]);
    await workerA.query("commit");
    await owner.query(
      "update app.client_mailbox_oauth_sessions set next_attempt_at=now() where id=$1",
      [initClaim.id],
    );
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    const pollClaim = (await workerA.query<{ claim: ConsentClaim }>(claimSql))
      .rows[0]?.claim;
    assert.equal(pollClaim?.operation, "poll");
    assert.ok(pollClaim);
    await workerA.query("commit");
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const revokeResult = await workerA.query<{ result: { outcome: string } }>(
      commandSql,
      [
        memberId,
        authUserId,
        JSON.stringify({
          ...consentCommand,
          action: "revoke",
          resourceId: consentInvite.resourceId,
          expectedLockVersion: 1,
          idempotencyKey: randomUUID(),
        }),
      ],
    );
    assert.equal(revokeResult.rows[0]?.result.outcome, "accepted");
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const lateConsent = workerB.query(settleSql, [
      pollClaim.id,
      pollClaim.claimToken,
      JSON.stringify({
        outcome: "accepted",
        value: { status: "connected", email: consentEmail },
      }),
    ]);
    await waitForCompletionBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    await lateConsent;
    await workerB.query("commit");
    const consentState = (
      await owner.query<{
        status: string;
        imported: boolean;
        reason: string;
        observed_email: string;
        secret_cleared: boolean;
      }>(
        `select v.status,exists(select 1 from app.sending_inboxes i where i.email=v.email::extensions.citext) as imported,
        s.remediation_reason as reason,s.observed_email,s.provider_session_id is null and s.authorization_url is null as secret_cleared
       from app.client_mailbox_invitations v join app.client_mailbox_oauth_sessions s on s.invitation_id=v.id where s.id=$1`,
        [pollClaim.id],
      )
    ).rows[0];
    assert.deepEqual(
      consentState,
      {
        status: "revoked",
        imported: false,
        reason: "revoked",
        observed_email: consentEmail,
        secret_cleared: true,
      },
      "late OAuth success cannot overtake revocation or discard residual-access evidence",
    );

    const joinRole = randomUUID(),
      nextJoinRole = randomUUID(),
      joinCampaign = randomUUID(),
      joinVersion = randomUUID(),
      joinInbox = randomUUID(),
      originalJoinInbox = randomUUID();
    const joinEmail = `join-${joinInbox}@example.test`;
    const globalConnection = (
      await owner.query<{ id: string }>(
        "select id from app.provider_connections where provider='instantly' and scope_type='global' and status='connected' and revoked_at is null order by id limit 1",
      )
    ).rows[0]?.id;
    assert.ok(globalConnection);
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1,$3,'Mailbox race source','active','UTC',$4),($2,$3,'Mailbox race destination','active','UTC',$4)",
      [joinRole, nextJoinRole, reply.company, memberId],
    );
    await owner.query(
      "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1,$2,$3,$4)",
      [joinCampaign, reply.company, joinRole, memberId],
    );
    await owner.query(
      "insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,created_by_member_id,origin,content_hash) values($1,$2,$3,1,1,$4,'cpl_edited',repeat('c',64))",
      [joinVersion, joinCampaign, reply.company, memberId],
    );
    await owner.query(
      "insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,template_variables_json) values($1,1,0,'Synthetic','<p>Synthetic.</p>','[]'),($1,2,3,null,'<p>Synthetic follow-up.</p>','[]')",
      [joinVersion],
    );
    await owner.query(
      "update app.campaigns set status='launched',current_version_id=$2,launched_version_id=$2,launched_at=now(),client_reviewed_version_id=$2,client_reviewed_by_member_id=$3,client_reviewed_at=now() where id=$1",
      [joinCampaign, joinVersion, memberId],
    );
    await owner.query(
      `insert into app.sending_inboxes(id,company_id,local_part,email,first_name,last_name,title,provider_connection_id,origin,client_connection_status,warmup_enabled,warmup_status,health_status,last_health_sync_at,slow_ramp_enabled,provider_reported_daily_cap)
      values($1,$2,$3,$4,'Synthetic','Client','Recruiter',$5,'client_connected','connected',false,'ready','healthy',now(),false,75)`,
      [
        joinInbox,
        reply.company,
        `join-${joinInbox}`,
        joinEmail,
        globalConnection,
      ],
    );
    await owner.query(
      "insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id) values($1,$2,$3,$4)",
      [joinInbox, reply.company, joinRole, memberId],
    );
    await owner.query(
      `insert into app.sending_inboxes(id,company_id,local_part,email,first_name,last_name,title,provider_connection_id,origin,client_connection_status,warmup_enabled)
       values($1,$2,'original',$3,'Synthetic','Original','Recruiter',$4,'client_connected','connected',false)`,
      [
        originalJoinInbox,
        reply.company,
        `original-${originalJoinInbox}@example.test`,
        globalConnection,
      ],
    );
    await owner.query(
      "insert into app.client_mailbox_assignments(sending_inbox_id,company_id,role_id,created_by_member_id) values($1,$2,$3,$4)",
      [originalJoinInbox, reply.company, joinRole, memberId],
    );
    await owner.query(
      "insert into app.provider_campaigns(campaign_id,role_id,company_id,sending_inbox_id,provider_connection_id) values($1,$2,$3,$4,$5)",
      [
        joinCampaign,
        joinRole,
        reply.company,
        originalJoinInbox,
        globalConnection,
      ],
    );
    await owner.query("commit");
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    await workerA.query(
      "select private.record_sending_inbox_provisioned($1,$2)",
      [joinInbox, joinEmail],
    );
    await workerA.query("commit");
    const joinIdentity = (
      await owner.query<{
        identity_revision: string;
        provider_mapping_id: string;
      }>(
        "select identity_revision,provider_mapping_id from app.sending_inboxes where id=$1",
        [joinInbox],
      )
    ).rows[0];
    assert.ok(joinIdentity);
    await workerA.query("begin");
    await workerA.query("set local role provena_worker");
    assert.equal(
      (
        await workerA.query<{ outcome: string }>(
          "select private.record_sending_mailbox_identity_observation($1,$2,$3,$4,'Synthetic','Client',clock_timestamp()) as outcome",
          [
            joinInbox,
            joinIdentity.identity_revision,
            joinIdentity.provider_mapping_id,
            joinEmail,
          ],
        )
      ).rows[0]?.outcome,
      "verified",
    );
    await workerA.query("commit");
    assert.equal(
      (
        await owner.query<{ usable: boolean }>(
          "select private.sending_inbox_is_usable($1,clock_timestamp()) as usable",
          [joinInbox],
        )
      ).rows[0]?.usable,
      true,
      "race mailbox must be eligible before contention",
    );
    const assignmentCommand = {
      action: "assign",
      companyId: reply.company,
      roleId: nextJoinRole,
      resourceId: joinInbox,
      expectedLockVersion: 0,
      idempotencyKey: randomUUID(),
      correlationId,
      followupPolicy: "finish",
    };
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    assert.equal(
      (
        await workerA.query<{ result: { outcome: string } }>(commandSql, [
          memberId,
          authUserId,
          JSON.stringify(assignmentCommand),
        ])
      ).rows[0]?.result.outcome,
      "accepted",
    );
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    const joinSql =
      "select created from private.queue_ready_provider_campaign_joins(200)";
    assert.equal(
      (await workerB.query<{ created: number }>(joinSql)).rows[0]?.created,
      0,
      "join worker skips the reassignment ancestor lock instead of consuming stale assignment",
    );
    await workerB.query("commit");
    await workerA.query("commit");
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    assert.equal(
      (await workerB.query<{ created: number }>(joinSql)).rows[0]?.created,
      0,
      "committed reassignment prevents old-role join",
    );
    await workerB.query("commit");
    assert.equal(
      (
        await owner.query<{ count: number }>(
          "select count(*)::int count from app.provider_campaigns where sending_inbox_id=$1",
          [joinInbox],
        )
      ).rows[0]?.count,
      0,
    );
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    assert.equal(
      (
        await workerA.query<{ result: { outcome: string } }>(commandSql, [
          memberId,
          authUserId,
          JSON.stringify({
            ...assignmentCommand,
            roleId: joinRole,
            expectedLockVersion: 1,
            idempotencyKey: randomUUID(),
          }),
        ])
      ).rows[0]?.result.outcome,
      "accepted",
    );
    await workerA.query("commit");
    await workerB.query("begin");
    await workerB.query("set local role provena_worker");
    assert.equal(
      (await workerB.query<{ created: number }>(joinSql)).rows[0]?.created,
      1,
      "same healthy mailbox joins once its current role owns it again",
    );
    await workerB.query("commit");
    assert.equal(
      (
        await owner.query<{ cap: number }>(
          "select provider_reported_daily_cap as cap from app.sending_inboxes where id=$1",
          [joinInbox],
        )
      ).rows[0]?.cap,
      75,
      "assignment and join preserve the existing-mailbox cap",
    );

    const availableInbox = randomUUID();
    await owner.query(
      `insert into app.sending_inboxes(id,company_id,local_part,email,first_name,last_name,title,provider_connection_id,origin,client_connection_status,warmup_enabled,provider_reported_daily_cap)
       values($1,$2,$3,$4,'Synthetic','Available','Recruiter',$5,'client_connected','connected',false,75)`,
      [
        availableInbox,
        reply.company,
        `available-${availableInbox}`,
        `available-${availableInbox}@example.test`,
        globalConnection,
      ],
    );
    const attachCommand = {
      action: "attach",
      companyId: reply.company,
      roleId: joinRole,
      resourceId: availableInbox,
      expectedLockVersion: 0,
      idempotencyKey: randomUUID(),
      correlationId,
    };
    await workerA.query("begin");
    await workerA.query("set local role provena_web");
    const attached = await workerA.query<{ result: { outcome: string } }>(
      commandSql,
      [memberId, authUserId, JSON.stringify(attachCommand)],
    );
    assert.equal(attached.rows[0]?.result.outcome, "accepted");
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const competingAttach = workerB.query<{ result: { outcome: string } }>(
      commandSql,
      [
        memberId,
        authUserId,
        JSON.stringify({
          ...attachCommand,
          roleId: nextJoinRole,
          idempotencyKey: randomUUID(),
        }),
      ],
    );
    await waitForCompletionBlock(workerAPid, workerBPid);
    await workerA.query("commit");
    assert.equal(
      (await competingAttach).rows[0]?.result.outcome,
      "state_conflict",
      "a second role cannot consume a stale available-inbox selection",
    );
    await workerB.query("commit");
    await workerB.query("begin");
    await workerB.query("set local role provena_web");
    const unavailableAttach = await workerB.query<{
      result: { outcome: string };
    }>(commandSql, [
      memberId,
      authUserId,
      JSON.stringify({
        ...attachCommand,
        roleId: nextJoinRole,
        expectedLockVersion: 1,
        idempotencyKey: randomUUID(),
      }),
    ]);
    assert.equal(
      unavailableAttach.rows[0]?.result.outcome,
      "mailbox_in_use",
      "even with a fresh lock version Add mailbox cannot reassign another role's inbox",
    );
    await workerB.query("commit");
    const attachedState = await owner.query<{
      role_id: string;
      count: number;
      cap: number;
    }>(
      `select a.role_id,
       (select count(*)::int from app.client_mailbox_assignments where sending_inbox_id=$1 and ended_at is null) as count,
       i.provider_reported_daily_cap as cap
       from app.client_mailbox_assignments a join app.sending_inboxes i on i.id=a.sending_inbox_id
       where a.sending_inbox_id=$1 and a.ended_at is null`,
      [availableInbox],
    );
    assert.deepEqual(attachedState.rows, [
      { role_id: joinRole, count: 1, cap: 75 },
    ]);

    process.stdout.write(
      "SND-14 reply handoff, reply/day-control ordering and health/desired-state fencing, final-send/recovery membership-first ordering, thread-identity lock order, Person-first ordering, reply/Resume compensation, cross-writer external-message identity, serialised late reply content, historical reply ownership recovery, ambiguous-reply obligations and in-flight Resume compensation, historical-review target binding conflicts and concurrent identical-link replay, concurrent client consent starts, revocation-versus-consumed OAuth settlement, reassignment-versus-ready-mailbox join, exclusive available-mailbox attachment, and concurrent missed-send replay verification passed.\n",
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
