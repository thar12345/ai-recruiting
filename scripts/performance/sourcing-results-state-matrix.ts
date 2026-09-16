import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";

/** Rolled-back synthetic variations; never changes the frozen timing workload. */
export async function sourcingResultsStateMatrix(
  owner: Client,
  ids: { memberId: string; authUserId: string; roleId: string; runId: string },
  compare: (
    run: string | null,
    page: number,
    sort: "fit" | "receptivity" | "quadrant",
  ) => Promise<void>,
  compareOutcome: (
    roleId: string,
    runId: string | null,
    outcome: string,
  ) => Promise<void>,
) {
  const scenarios: string[] = [];
  const variant = async (
    name: string,
    mutate: () => Promise<void>,
    verify?: () => Promise<void>,
  ) => {
    await owner.query("savepoint sourcing_result_variant");
    await owner.query("reset role");
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    try {
      await mutate();
      await owner.query("set local role provena_web_login");
      if (verify) await verify();
      else
        for (const sort of ["fit", "receptivity", "quadrant"] as const) {
          await compare(ids.runId, 1, sort);
          await compare(ids.runId, 2, sort);
          await compare(ids.runId, 3, sort);
        }
      scenarios.push(name);
    } catch (cause) {
      throw new Error(`Results state fixture failed: ${name}`, { cause });
    } finally {
      await owner.query("rollback to savepoint sourcing_result_variant");
      await owner.query("release savepoint sourcing_result_variant");
    }
  };
  const firstEnriched = `(select sourcing_run_result_id from app.sourcing_enrichment_work_items
    where sourcing_run_id=$1::uuid and phase='profile' and state='loaded' order by selection_rank,id limit 1)`;
  // Resolve the exact identity once; each variation starts from the original fixture.
  await owner.query("set role provena_migrator");
  const resultId = (
    await owner.query<{ id: string }>(`select ${firstEnriched} as id`, [
      ids.runId,
    ])
  ).rows[0]?.id;
  assert.ok(resultId);
  await owner.query("reset role");
  for (const state of [
    "pending",
    "calling",
    "loaded",
    "not_found",
    "redacted",
    "identity_mismatch",
    "unknown",
    "failed",
    "skipped_budget",
    "skipped_suppressed",
    "skipped_disabled",
    "cancelled",
  ]) {
    await variant(`profile_${state}`, async () => {
      if (state !== "loaded") {
        await owner.query(
          "update app.sourcing_run_results set accepted_evaluation_id=(select id from app.candidate_evaluations where sourcing_run_result_id=$1::uuid and evidence_stage=1) where id=$1::uuid",
          [resultId],
        );
        await owner.query(
          "delete from app.sourcing_enrichment_work_items where sourcing_run_result_id=$1::uuid and phase='dev_platform'",
          [resultId],
        );
        await owner.query(
          "delete from app.sourcing_evaluation_work_items where sourcing_run_result_id=$1::uuid and evidence_stage=2",
          [resultId],
        );
      }
      await owner.query(
        `update app.sourcing_enrichment_work_items set state=$2,
        attempt_id=case when $2 in ('calling','loaded','not_found','redacted') then coalesce(attempt_id,gen_random_uuid()) end,
        completed_at=case when $2 not in ('pending','calling') then now() end,
        error_code=case when $2 in ('identity_mismatch','unknown','failed') then 'provider_unavailable' end,
        enriched_profile_snapshot_id=case when $2='loaded' then enriched_profile_snapshot_id end,
        stage_2_state=case when $2='loaded' then stage_2_state else 'not_registered' end,
        stage_2_work_item_id=case when $2='loaded' then stage_2_work_item_id end
        where sourcing_run_result_id=$1::uuid and phase='profile'`,
        [resultId, state],
      );
    });
  }
  for (const state of ["replacement_exhausted", "stage2_unavailable"]) {
    await variant(state, async () => {
      await owner.query(
        `update app.sourcing_run_results set accepted_evaluation_id=(select id from app.candidate_evaluations
        where sourcing_run_result_id=$1::uuid and evidence_stage=1) where id=$1::uuid`,
        [resultId],
      );
      await owner.query(
        "delete from app.sourcing_evaluation_work_items where sourcing_run_result_id=$1::uuid and evidence_stage=2",
        [resultId],
      );
      if (state === "replacement_exhausted") {
        await owner.query(
          "delete from app.sourcing_enrichment_work_items where sourcing_run_result_id=$1::uuid and phase='dev_platform'",
          [resultId],
        );
        await owner.query(
          `update app.sourcing_enrichment_work_items set generation=2,state='failed',
          attempt_id=null,enriched_profile_snapshot_id=null,completed_at=now(),error_code='provider_unavailable',
          stage_2_state='not_registered',stage_2_work_item_id=null
          where sourcing_run_result_id=$1::uuid and phase='profile'`,
          [resultId],
        );
      } else {
        await owner.query(
          `update app.sourcing_enrichment_work_items set stage_2_state='unavailable',stage_2_work_item_id=null
          where sourcing_run_result_id=$1::uuid and phase='profile'`,
          [resultId],
        );
      }
    });
  }
  for (const status of [
    "awaiting_prompt",
    "pending",
    "processing",
    "failed",
    "cancelled",
  ]) {
    await variant(`stage1_${status}`, async () => {
      const target = `(select id from app.sourcing_run_results where sourcing_run_id=$1::uuid and accepted_evaluation_id in (select id from app.candidate_evaluations where evidence_stage=1) order by provider_rank desc limit 1)`;
      await owner.query(
        `update app.sourcing_evaluation_work_items set status=$2,accepted_evaluation_id=null,
        failure_code=case when $2='failed' then 'provider_timeout' when $2='cancelled' then 'cancelled' end,
        completed_at=case when $2 in ('failed','cancelled') then now() end
        where sourcing_run_result_id=${target} and evidence_stage=1`,
        [ids.runId, status],
      );
      await owner.query(
        `update app.sourcing_run_results set accepted_evaluation_id=null where id=${target}`,
        [ids.runId],
      );
    });
    await variant(`stage2_${status}`, async () => {
      await owner.query(
        "update app.sourcing_run_results set accepted_evaluation_id=(select id from app.candidate_evaluations where sourcing_run_result_id=$1::uuid and evidence_stage=1) where id=$1::uuid",
        [resultId],
      );
      await owner.query(
        `update app.sourcing_evaluation_work_items set status=$2,accepted_evaluation_id=null,
        failure_code=case when $2='failed' then 'provider_timeout' when $2='cancelled' then 'cancelled' end,
        completed_at=case when $2 in ('failed','cancelled') then now() end
        where sourcing_run_result_id=$1::uuid and evidence_stage=2`,
        [resultId, status],
      );
    });
  }
  await variant("ties_null_ranks_and_current_suppression", async () => {
    await owner.query(
      "update app.sourcing_run_results set provider_rank=null where sourcing_run_id=$1::uuid and provider_rank>60",
      [ids.runId],
    );
    await owner.query(
      `insert into app.company_suppressions(company_id,person_id,reason,source_type,created_by_actor_kind,created_by_member_id)
      select role.company_id,result.person_id,'manual','opt2_fixture','member',$2::uuid
      from app.sourcing_run_results result join app.roles role on role.id=result.role_id
      where result.id=$1::uuid`,
      [resultId, ids.memberId],
    );
  });
  await variant(
    "historical_and_empty_latest",
    async () => {
      await owner.query(
        `insert into app.sourcing_runs select (jsonb_populate_record(null::app.sourcing_runs,
      to_jsonb(run)||jsonb_build_object('id',$2::text,'run_number',run_number+1,'returned_count',0,'net_new_count',0,'qualified_count',0))).*
      from app.sourcing_runs run where id=$1::uuid`,
        [ids.runId, randomUUID()],
      );
    },
    async () => {
      await compare(null, 1, "fit");
      for (const sort of ["fit", "receptivity", "quadrant"] as const) {
        await compare(ids.runId, 1, sort);
        await compare(ids.runId, 2, sort);
      }
    },
  );
  await variant(
    "no_runs_and_foreign_role",
    async () => {
      await owner.query(
        `insert into app.roles select (jsonb_populate_record(null::app.roles,
      to_jsonb(role)||jsonb_build_object('id',$2::text))).* from app.roles role where id=$1::uuid`,
        [ids.roleId, "22100000-0000-4000-8000-000000000031"],
      );
    },
    async () => {
      await compareOutcome(
        "22100000-0000-4000-8000-000000000031",
        null,
        "no_runs",
      );
      await compareOutcome(
        "22100000-0000-4000-8000-000000000031",
        ids.runId,
        "not_found",
      );
    },
  );
  await variant("eligibility_and_recent_contact_tokens", async () => {
    const providerId = randomUUID();
    const otherRoleId = randomUUID();
    await owner.query(
      `insert into app.roles select (jsonb_populate_record(null::app.roles,
      to_jsonb(role)||jsonb_build_object('id',$2::text))).* from app.roles role where id=$1::uuid`,
      [ids.roleId, otherRoleId],
    );
    const targets = (
      await owner.query<{ id: string; person_id: string; company_id: string }>(
        `select result.id,result.person_id,role.company_id from app.sourcing_run_results result
       join app.roles role on role.id=result.role_id where result.sourcing_run_id=$1::uuid
       and result.provider_rank>60 order by result.provider_rank limit 4`,
        [ids.runId],
      )
    ).rows;
    for (const [index, eligibility] of [
      "duplicate",
      "recent_contact",
      "suppressed",
      "error",
    ].entries()) {
      const target = targets[index]!;
      const reasons = [
        "existing_candidacy",
        "recent_contact_other_role",
        "company_suppressed",
        "identity_conflict",
      ];
      await owner.query(
        "delete from app.sourcing_evaluation_work_items where sourcing_run_result_id=$1::uuid",
        [target.id],
      );
      await owner.query(
        "delete from app.sourcing_enrichment_work_items where sourcing_run_result_id=$1::uuid",
        [target.id],
      );
      await owner.query(
        `update app.sourcing_run_results set eligibility=$2,exclusion_reason=$3,
        candidacy_id=null,accepted_evaluation_id=null,review_disposition='not_reviewable' where id=$1::uuid`,
        [target.id, eligibility, reasons[index]],
      );
      if (eligibility === "recent_contact") {
        const messageId = randomUUID();
        const safetyId = randomUUID();
        await owner.query(
          `insert into app.messages(id,conversation_id,company_id,role_id,person_id,candidacy_id,
          channel,direction,sender_actor_kind,sender_provider_connection_id,provider_connection_id,
          body_text,delivery_status,sent_at,occurred_at)
          values($1::uuid,$1::uuid,$2::uuid,$3::uuid,$4::uuid,gen_random_uuid(),'email','outbound','provider',
            $5::uuid,$5::uuid,'Synthetic prior contact.','sent',now()-interval '2 days',now()-interval '2 days')`,
          [
            messageId,
            target.company_id,
            otherRoleId,
            target.person_id,
            providerId,
          ],
        );
        await owner.query(
          `insert into app.contact_safety_checks(id,company_id,person_id,role_id,
          phase,recent_contact_message_id,outcome,checked_identifier_hashes_json,checked_at,
          correlation_id,sourcing_run_result_id)
          values($1::uuid,$2::uuid,$3::uuid,$4::uuid,'surface',$5::uuid,'blocked','[]',now(),$1::uuid,$6::uuid)`,
          [
            safetyId,
            target.company_id,
            target.person_id,
            ids.roleId,
            messageId,
            target.id,
          ],
        );
        await owner.query(
          "update app.sourcing_run_results set contact_safety_check_id=$2::uuid where id=$1::uuid",
          [target.id, safetyId],
        );
      }
    }
  });
  await variant("both_conflict_sources_and_profile_validation", async () => {
    const receiptId = randomUUID();
    await owner.query(
      `insert into app.sourcing_search_receipts(id,sourcing_run_id,job_run_id,
      provider_attempt_id,provider_connection_id,generation,schema_version,api_version,request_hash,
      response_checksum,response_bytes,returned_count,normalized_response_json,ingestion_state,next_ordinal,
      quarantined_count,observed_at,completed_at)
      select $2::uuid,j.sourcing_run_id,j.job_run_id,gen_random_uuid(),c.id,j.work_generation,
      1,'2025-11-01',j.request_hash,repeat('a',64),2,3,'{}','completed',3,3,now(),now()
      from app.sourcing_run_jobs j cross join app.provider_connections c
      where j.sourcing_run_id=$1::uuid and c.provider='crust' and c.scope_type='global'`,
      [ids.runId, receiptId],
    );
    await owner.query(
      `insert into app.sourcing_search_receipt_rows(receipt_id,sourcing_run_id,job_run_id,generation,
      ordinal,provider_ordinal,profile_json,profile_checksum,state,quarantine_reason,shape_evidence_json,processed_at)
      select $2::uuid,j.sourcing_run_id,j.job_run_id,j.work_generation,ordinal,ordinal,
        case when ordinal=0 then jsonb_build_object('contentChecksum',repeat('a',64),'observedAt',now(),
          'snapshot',(select snapshot.profile_json from app.sourcing_run_results result
            join app.person_profile_snapshots snapshot on snapshot.id=result.profile_snapshot_id
            where result.sourcing_run_id=$1::uuid order by provider_rank limit 1)) else '{}'::jsonb end,
        repeat('a',64),'quarantined','identity_conflict','{}',now()
      from app.sourcing_run_jobs j cross join generate_series(0,1) ordinal where j.sourcing_run_id=$1::uuid`,
      [ids.runId, receiptId],
    );
    await owner.query(
      `insert into app.sourcing_search_quarantines(receipt_id,sourcing_run_id,generation,
      provider_ordinal,reason,shape_evidence_json)
      select $2::uuid,sourcing_run_id,work_generation,2,'identity_conflict','{}'
      from app.sourcing_run_jobs where sourcing_run_id=$1::uuid`,
      [ids.runId, receiptId],
    );
  });
  for (const source of ["candidate_csv", "linkedin_url_import"]) {
    await variant(source, async () => {
      await owner.query(
        "update app.sourcing_runs set source=$2,source_import_id=$3::uuid where id=$1::uuid",
        [ids.runId, source, randomUUID()],
      );
    });
  }
  for (const reason of ["released_empty_pool", "released_empty_cohort"]) {
    await variant(reason, async () => {
      await owner.query(
        "delete from app.sourcing_run_route_allocations where sourcing_run_id=$1::uuid",
        [ids.runId],
      );
      await owner.query(
        `insert into app.sourcing_run_route_allocations(sourcing_run_id,generation,route_ordinal,
        planned_limit,effective_limit,reason,person_pool_total,strategy_pool_probe_id,minimum_limit,
        cohort_pool_total,cohort_pool_probe_id,empty_pool_cause,correlation_id)
        select j.sourcing_run_id,j.work_generation,route.route_ordinal,route.requested_limit,0,$2,
        case when $2='released_empty_pool' then 0 end,case when $2='released_empty_pool' then gen_random_uuid() end,10,
        case when $2='released_empty_pool' then 40 end,
        case when $2='released_empty_pool' then gen_random_uuid() end,
        case when $2='released_empty_pool' then 'template_excludes_cohort' end,gen_random_uuid()
        from app.sourcing_run_jobs j join app.sourcing_run_routes route on route.sourcing_run_id=j.sourcing_run_id
        where j.sourcing_run_id=$1::uuid`,
        [ids.runId, reason],
      );
    });
  }
  for (const status of [
    "queued",
    "running",
    "evaluating",
    "partially_completed",
    "failed",
    "cancelled",
  ]) {
    await variant(`run_${status}`, async () => {
      await owner.query(
        `update app.sourcing_runs set status=$2::text::app.run_status,
        completed_at=case when $2 in ('failed','cancelled') then now() end,
        failure_code=case when $2='failed' then 'provider_unavailable' end where id=$1::uuid`,
        [ids.runId, status],
      );
    });
  }
  await variant(
    "revoked_member",
    async () => {
      await owner.query(
        "update app.members set status='revoked',revoked_at=now() where id=$1::uuid",
        [ids.memberId],
      );
    },
    async () => {
      await compareOutcome(ids.roleId, ids.runId, "forbidden");
    },
  );
  await variant("enrichment_policy_unavailable", async () => {
    await owner.query(
      "update app.sourcing_enrichment_policies set retired_at=now() where activated_at is not null and retired_at is null",
    );
  });
  for (const state of [
    "pending",
    "calling",
    "loaded",
    "not_found",
    "redacted",
    "identity_mismatch",
    "unknown",
    "failed",
    "skipped_budget",
    "skipped_suppressed",
    "skipped_disabled",
    "cancelled",
  ]) {
    await variant(`github_${state}`, async () => {
      await owner.query(
        `delete from app.sourcing_enrichment_work_items where sourcing_run_result_id=$1::uuid and phase='dev_platform'`,
        [resultId],
      );
      await owner.query(
        `insert into app.sourcing_enrichment_work_items
        select (jsonb_populate_record(null::app.sourcing_enrichment_work_items,to_jsonb(item)||
          jsonb_build_object('id',gen_random_uuid(),'phase','dev_platform','selection_rank',null,
            'stage_2_state','not_registered','stage_2_work_item_id',null,'generation',1,'state',$2::text,
            'attempt_id',case when $2 in ('calling','loaded','not_found','redacted') then gen_random_uuid() end,
            'completed_at',case when $2 not in ('pending','calling') then now() end,
            'error_code',case when $2 in ('identity_mismatch','unknown','failed') then 'provider_unavailable' end,
            'enriched_profile_snapshot_id',case when $2='loaded' then item.enriched_profile_snapshot_id end))).*
        from app.sourcing_enrichment_work_items item where sourcing_run_result_id=$1::uuid and phase='profile'`,
        [resultId, state],
      );
    });
  }
  return scenarios;
}
