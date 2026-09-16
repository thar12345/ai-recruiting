import { createHash, randomUUID } from "node:crypto";
import { Client } from "pg";
import { sourcingStoredProfessionalProfileSnapshotSchema } from "@provena/contracts";
import { sourcingProfessionalProfileFixtures } from "@provena/testkit";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

export const sourcingBenchmarkSeed = "provena-opt-1-2026-09-16-v1";
const sentence =
  "Synthetic operator designed reliable distributed services, reviewed implementation evidence, mentored colleagues and measured customer outcomes across growing teams.";
const boundedText = (length: number) =>
  sentence
    .repeat(Math.ceil(length / sentence.length))
    .slice(0, length)
    .trim();
const fact = (sourceFieldId: string, value: unknown) => ({
  availability: value === null ? "absent" : "present",
  sourceFieldId,
  truncation: null,
  value,
});

/** Generated professional evidence, never a copy of a hosted profile. */
export function benchmarkProfile(
  version: 1 | 2,
  enriched: boolean,
  nearBound = false,
) {
  const base = sourcingProfessionalProfileFixtures.strong;
  const currentCount = nearBound ? 50 : 2;
  const pastCount = nearBound ? 100 : 8;
  const educationCount = nearBound ? 50 : 3;
  const employment = (scope: "current" | "past", count: number) =>
    Array.from({ length: count }, (_, ordinal) => {
      const source = base.currentEmployment[0]!;
      const prefix = `employment.${scope}.${ordinal}`;
      const entry = Object.fromEntries(
        Object.entries(source).map(([key, value]) => [
          key,
          typeof value === "object" &&
          value !== null &&
          "sourceFieldId" in value
            ? {
                ...value,
                sourceFieldId: value.sourceFieldId.replace(
                  "employment.current.0",
                  prefix,
                ),
              }
            : value,
        ]),
      );
      return {
        ...entry,
        ordinal,
        scope,
        description: fact(
          `${prefix}.description`,
          boundedText(nearBound ? 10000 : enriched ? 1800 : 1200),
        ),
        ...(version === 2
          ? {
              seniorityLevel: fact(`${prefix}.seniority_level`, "Senior"),
              functionCategory: fact(
                `${prefix}.function_category`,
                "Engineering",
              ),
              yearsAtCompanyRaw: fact(`${prefix}.years_at_company_raw`, 2),
              companyStatus: fact(`${prefix}.company_status`, "active"),
              companyHeadcountRange: fact(
                `${prefix}.company_headcount_range`,
                "51-200",
              ),
              employmentType: fact(`${prefix}.employment_type`, "full_time"),
              isDefault: fact(`${prefix}.is_default`, ordinal === 0),
              location: fact(`${prefix}.location`, "Toronto"),
            }
          : {}),
      };
    });
  const education = Array.from({ length: educationCount }, (_, ordinal) => ({
    ...Object.fromEntries(
      Object.entries(base.education[0]!).map(([key, value]) => [
        key,
        typeof value === "object" && value !== null && "sourceFieldId" in value
          ? {
              ...value,
              sourceFieldId: value.sourceFieldId.replace(
                "education.0",
                `education.${ordinal}`,
              ),
            }
          : value,
      ]),
    ),
    ordinal,
    description: fact(
      `education.${ordinal}.description`,
      boundedText(nearBound ? 5000 : 1000),
    ),
  }));
  return sourcingStoredProfessionalProfileSnapshotSchema.parse({
    ...base,
    schemaVersion: version,
    evidenceScope: enriched ? "profile_enrich" : "search",
    profileSummary: fact(
      "basic_profile.profile_summary",
      boundedText(nearBound ? 10000 : 2200),
    ),
    currentEmployment: employment("current", currentCount),
    pastEmployment: employment("past", pastCount),
    education,
    collectionEvidence: Object.fromEntries(
      [
        ["currentEmployment", currentCount],
        ["pastEmployment", pastCount],
        ["education", educationCount],
      ].map(([key, count]) => [
        key,
        { originalCount: count, retainedCount: count, truncated: false },
      ]),
    ),
    ...(version === 2
      ? {
          profileUpdatedAt: fact("basic_profile.profile_updated_at", {
            precision: "day",
            value: "2026-09-01",
          }),
          profileRanking: fact("basic_profile.profile_ranking", 25),
          normalizedTitle: fact("basic_profile.normalized_title", "Engineer"),
        }
      : {}),
  });
}

type Row = Record<string, unknown>;
const tables = [
  "people",
  "person_profile_snapshots",
  "sourcing_run_results",
  "candidate_evaluations",
  "criterion_evaluations",
  "sourcing_evaluation_work_items",
  "sourcing_enrichment_work_items",
  "strategy_criteria",
] as const;
type Table = (typeof tables)[number];
async function insert(owner: Client, table: Table, row: Row): Promise<void> {
  if (!tables.includes(table)) throw new Error("Unsupported benchmark table.");
  await owner.query(
    `insert into app.${table} select (jsonb_populate_record(null::app.${table}, $1::jsonb)).*`,
    [JSON.stringify(row)],
  );
}
async function rows(
  owner: Client,
  table: Table,
  column: string,
  id: string,
): Promise<Row[]> {
  const result = await owner.query<{ row: Row }>(
    `select to_jsonb(t) as row from app.${table} t where ${column}=$1::uuid`,
    [id],
  );
  return result.rows.map((item) => item.row);
}

/** Expand the existing five-row persisted E2E fixture under its held local lease. */
export async function expandSourcingBenchmark(
  roleId: string,
  runId: string,
  size: number,
  nearBound = false,
): Promise<{
  fixtureChecksum: string;
  profileBytes: number;
  enriched: number;
}> {
  if (![79, 100, 300, 500].includes(size))
    throw new Error("Unsupported synthetic benchmark size.");
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
  });
  await owner.connect();
  try {
    await owner.query("begin");
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "select private.reopen_sourcing_run_for_enrichment($1::uuid,now())",
      [runId],
    );
    const results = await rows(
      owner,
      "sourcing_run_results",
      "sourcing_run_id",
      runId,
    );
    const regular = results.find((row) => row.provider_rank === 1);
    const enrichedTemplate = results.find((row) => row.provider_rank === 11);
    if (
      regular === undefined ||
      enrichedTemplate === undefined ||
      results.length !== 5
    )
      throw new Error(
        "Synthetic benchmark requires its exact five-row source.",
      );
    const strategyId = String(regular.strategy_version_id);
    const criteria = await rows(
      owner,
      "strategy_criteria",
      "strategy_version_id",
      strategyId,
    );
    if (criteria.length !== 16)
      throw new Error("Synthetic benchmark requires 16 frozen criteria.");
    const baseProfile = benchmarkProfile(1, false, nearBound);
    const v2Profile = benchmarkProfile(2, false, nearBound);
    const enrichedProfile = benchmarkProfile(2, true, nearBound);
    const enrichedCount = 60;
    for (let index = 5; index < size; index += 1) {
      const isEnriched = index - 5 < enrichedCount - 1;
      const template = isEnriched ? enrichedTemplate : regular;
      const personId = randomUUID();
      const resultId = randomUUID();
      const candidacyId = randomUUID();
      const sourcePerson = (
        await rows(owner, "people", "id", String(template.person_id))
      )[0]!;
      await insert(owner, "people", {
        ...sourcePerson,
        id: personId,
        full_name: `Synthetic Benchmark ${index}`,
      });
      const sourceSnapshots = await rows(
        owner,
        "person_profile_snapshots",
        "person_id",
        String(template.person_id),
      );
      const snapshotIds = new Map<string, string>();
      for (const snapshot of sourceSnapshots) {
        const snapshotId = randomUUID();
        snapshotIds.set(String(snapshot.id), snapshotId);
        const templateProfile =
          snapshot.evidence_scope === "profile_enrich"
            ? enrichedProfile
            : index % 2 === 0
              ? v2Profile
              : baseProfile;
        const profile = {
          ...templateProfile,
          fullName: {
            ...templateProfile.fullName,
            value: `Synthetic Benchmark ${index}`,
          },
        };
        await insert(owner, "person_profile_snapshots", {
          ...snapshot,
          id: snapshotId,
          person_id: personId,
          full_name: `Synthetic Benchmark ${index}`,
          profile_schema_version: profile.schemaVersion,
          profile_json: profile,
          content_checksum: createHash("sha256")
            .update(JSON.stringify(profile))
            .digest("hex"),
        });
      }
      const evaluationIds = new Map<string, string>();
      const evaluations = await rows(
        owner,
        "candidate_evaluations",
        "sourcing_run_result_id",
        String(template.id),
      );
      for (const evaluation of evaluations)
        evaluationIds.set(String(evaluation.id), randomUUID());
      await insert(owner, "sourcing_run_results", {
        ...template,
        id: resultId,
        person_id: personId,
        candidacy_id: candidacyId,
        profile_snapshot_id: snapshotIds.get(
          String(template.profile_snapshot_id),
        ),
        accepted_evaluation_id: evaluationIds.get(
          String(template.accepted_evaluation_id),
        ),
        provider_rank: index + 20,
      });
      for (const evaluation of evaluations) {
        const evaluationId = evaluationIds.get(String(evaluation.id));
        await insert(owner, "candidate_evaluations", {
          ...evaluation,
          id: evaluationId,
          sourcing_run_result_id: resultId,
          person_id: personId,
          candidacy_id: candidacyId,
          profile_snapshot_id: snapshotIds.get(
            String(evaluation.profile_snapshot_id),
          ),
          ai_run_id: randomUUID(),
        });
        const evidenceTemplate = (
          await rows(
            owner,
            "criterion_evaluations",
            "candidate_evaluation_id",
            String(evaluation.id),
          )
        )[0]!;
        for (const criterion of criteria.filter(
          (row) => row.effect !== "hard_exclude",
        ))
          await insert(owner, "criterion_evaluations", {
            ...evidenceTemplate,
            id: randomUUID(),
            candidate_evaluation_id: evaluationId,
            strategy_criterion_id: criterion.id,
            effect: criterion.effect,
            fulfillment:
              criterion.effect === "penalty" ? 0 : evidenceTemplate.fulfillment,
            severity: 0,
            score_contribution:
              criterion.effect === "penalty"
                ? 0
                : evidenceTemplate.score_contribution,
            explanation: boundedText(400),
          });
      }
      const workIds = new Map<string, string>();
      for (const work of await rows(
        owner,
        "sourcing_evaluation_work_items",
        "sourcing_run_result_id",
        String(template.id),
      )) {
        const workId = randomUUID();
        workIds.set(String(work.id), workId);
        await insert(owner, "sourcing_evaluation_work_items", {
          ...work,
          id: workId,
          sourcing_run_result_id: resultId,
          person_id: personId,
          candidacy_id: candidacyId,
          profile_snapshot_id: snapshotIds.get(
            String(work.profile_snapshot_id),
          ),
          accepted_evaluation_id: evaluationIds.get(
            String(work.accepted_evaluation_id),
          ),
          contact_safety_check_id: randomUUID(),
          correlation_id: randomUUID(),
        });
      }
      for (const work of await rows(
        owner,
        "sourcing_enrichment_work_items",
        "sourcing_run_result_id",
        String(template.id),
      ))
        await insert(owner, "sourcing_enrichment_work_items", {
          ...work,
          id: randomUUID(),
          sourcing_run_result_id: resultId,
          person_id: personId,
          candidacy_id: candidacyId,
          base_profile_snapshot_id: snapshotIds.get(
            String(work.base_profile_snapshot_id),
          ),
          enriched_profile_snapshot_id: snapshotIds.get(
            String(work.enriched_profile_snapshot_id),
          ),
          stage_2_work_item_id: workIds.get(String(work.stage_2_work_item_id)),
          attempt_id: randomUUID(),
          correlation_id: randomUUID(),
          selection_rank: index - 3,
        });
    }
    // The five seed evaluations also carry the complete frozen criterion set.
    for (const result of results)
      for (const evaluation of await rows(
        owner,
        "candidate_evaluations",
        "sourcing_run_result_id",
        String(result.id),
      )) {
        const evidence = await rows(
          owner,
          "criterion_evaluations",
          "candidate_evaluation_id",
          String(evaluation.id),
        );
        const template = evidence[0]!;
        for (const criterion of criteria.filter(
          (row) =>
            row.effect !== "hard_exclude" &&
            !evidence.some((item) => item.strategy_criterion_id === row.id),
        ))
          await insert(owner, "criterion_evaluations", {
            ...template,
            id: randomUUID(),
            strategy_criterion_id: criterion.id,
            effect: criterion.effect,
            fulfillment:
              criterion.effect === "penalty" ? 0 : template.fulfillment,
            severity: 0,
            score_contribution:
              criterion.effect === "penalty" ? 0 : template.score_contribution,
            explanation: boundedText(400),
          });
      }
    await owner.query(
      `update app.sourcing_runs set returned_count=$2::integer where id=$1::uuid and role_id=$3::uuid`,
      [runId, size, roleId],
    );
    await owner.query("commit");
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "select private.reconcile_sourcing_run($1::uuid,$2::uuid)",
      [runId, randomUUID()],
    );
    await owner.query("commit");
    await assertBenchmarkCompletion(owner, runId, size);
    const profileBytes =
      Buffer.byteLength(JSON.stringify(baseProfile)) +
      Buffer.byteLength(JSON.stringify(enrichedProfile));
    const fixtureChecksum = createHash("sha256")
      .update(
        JSON.stringify({
          seed: sourcingBenchmarkSeed,
          size,
          enrichedCount,
          criteria: 16,
          baseProfile,
          v2Profile,
          enrichedProfile,
        }),
      )
      .digest("hex");
    return { fixtureChecksum, profileBytes, enriched: enrichedCount };
  } catch (error) {
    await owner.query("rollback");
    throw error;
  } finally {
    await owner.end();
  }
}

/** Shape the unapproved synthetic compatibility version before the real Run pins it. */
export async function expandBenchmarkStrategy(roleId: string): Promise<void> {
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
  });
  await owner.connect();
  try {
    await owner.query("begin");
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    const selected = await owner.query<{ id: string }>(
      "select current_version_id as id from app.strategies where role_id=$1::uuid",
      [roleId],
    );
    const strategyId = selected.rows[0]!.id;
    const criteria = await rows(
      owner,
      "strategy_criteria",
      "strategy_version_id",
      strategyId,
    );
    const template = criteria.find((row) => row.effect === "positive")!;
    for (let ordinal = criteria.length; ordinal < 16; ordinal += 1)
      await insert(owner, "strategy_criteria", {
        ...template,
        id: randomUUID(),
        ordinal,
        criterion_key: `benchmark_${ordinal}`,
        label: `Synthetic capability ${ordinal}`,
        description: boundedText(400),
      });
    const filters = {
      schemaVersion: 3,
      root: {
        id: "root",
        kind: "any",
        children: [
          {
            id: "target_headcount",
            kind: "integer_bound",
            field: "current_company_headcount",
            comparison: "lt",
            value: 500,
          },
          {
            id: "benchmark_headcount",
            kind: "integer_bound",
            field: "current_company_headcount",
            comparison: "gte",
            value: 500,
          },
        ],
      },
      hardConstraints: [],
      routes: [
        {
          childId: "target_headcount",
          intent: "Smaller companies",
          kind: "filtered",
          share: 50,
          sort: "provider_id",
        },
        {
          childId: "benchmark_headcount",
          intent: "Larger companies",
          kind: "filtered",
          share: 50,
          sort: "provider_id",
        },
      ],
    };
    await owner.query(
      "update app.strategy_versions set filters_json=$2::jsonb where id=$1::uuid",
      [strategyId, JSON.stringify(filters)],
    );
    await owner.query(
      "delete from app.strategy_content_sources where strategy_version_id=$1::uuid and block_kind='filter'",
      [strategyId],
    );
    await owner.query(
      `insert into app.strategy_content_sources(strategy_version_id,block_kind,item_key,source_ordinal,source_kind,content_checksum)
      select $1::uuid,'criterion',c.criterion_key,0,'human_reason',private.strategy_sha256(v.change_reason)
      from app.strategy_criteria c join app.strategy_versions v on v.id=c.strategy_version_id
      where c.strategy_version_id=$1::uuid and c.criterion_key like 'benchmark_%'
      union all select $1::uuid,'filter',f.key,0,'human_reason',private.strategy_sha256(v.change_reason)
      from app.strategy_versions v cross join (values ('target_headcount'),('benchmark_headcount')) f(key) where v.id=$1::uuid`,
      [strategyId],
    );
    await owner.query(
      `update app.strategy_versions set criteria_display_text=private.render_strategy_criteria_v1(private.strategy_criteria_json_from_rows(id)),filters_display_text=private.render_strategy_filters_v1(filters_json),content_checksum=private.strategy_content_checksum(filters_json,private.strategy_criteria_json_from_rows(id)),grounding_checksum=private.strategy_grounding_checksum(private.strategy_grounding_json_from_rows(id)) where id=$1::uuid`,
      [strategyId],
    );
    await owner.query("select private.validate_strategy_v2_version($1::uuid)", [
      strategyId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  } finally {
    await owner.end();
  }
}

export async function expandBenchmarkBrainSources(
  roleId: string,
): Promise<void> {
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
  });
  await owner.connect();
  try {
    await owner.query("begin");
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.role_brain_items select (jsonb_populate_record(null::app.role_brain_items,to_jsonb(i)||jsonb_build_object('id',gen_random_uuid(),'ordinal',n,'stable_key','must_have:benchmark_'||n,'display_text','Synthetic software capability '||n))).*
      from app.role_brains b join app.role_brain_items i on i.role_brain_version_id=b.current_version_id cross join generate_series(1,15) n where b.role_id=$1::uuid and i.section='must_have' and i.ordinal=0`,
      [roleId],
    );
    await owner.query(
      `insert into app.company_brain_items select (jsonb_populate_record(null::app.company_brain_items,to_jsonb(i)||jsonb_build_object('id',gen_random_uuid(),'ordinal',n,'stable_key','talent_source:benchmark_'||n,'display_text','Synthetic talent source '||n))).*
      from app.roles r join app.company_brains b on b.company_id=r.company_id join app.company_brain_items i on i.company_brain_version_id=b.current_version_id cross join generate_series(1,9) n where r.id=$1::uuid and i.section='talent_source' and i.ordinal=0`,
      [roleId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  } finally {
    await owner.end();
  }
}

export async function makeBenchmarkActive(owner: Client, runId: string) {
  const work = (
    await owner.query<{ row: Row }>(
      "select to_jsonb(w) as row from app.sourcing_evaluation_work_items w join app.sourcing_run_results r on r.id=w.sourcing_run_result_id where r.sourcing_run_id=$1::uuid and r.provider_rank=3 and w.evidence_stage=1",
      [runId],
    )
  ).rows[0]!.row;
  const accepted = (
    await owner.query(
      "select accepted_evaluation_id from app.sourcing_run_results where id=$1::uuid",
      [work.sourcing_run_result_id],
    )
  ).rows[0].accepted_evaluation_id;
  await owner.query("reset role");
  await owner.query("begin");
  await owner.query("set local session_replication_role=replica");
  await owner.query("set local role provena_migrator");
  try {
    await owner.query(
      "update app.sourcing_evaluation_work_items set status='pending',accepted_evaluation_id=null,completed_at=null where id=$1::uuid",
      [work.id],
    );
    await owner.query(
      "update app.sourcing_run_results set accepted_evaluation_id=null where id=$1::uuid",
      [work.sourcing_run_result_id],
    );
    await owner.query(
      "select private.reopen_sourcing_run_for_enrichment($1::uuid,now())",
      [runId],
    );
    await owner.query(
      "update app.sourcing_evaluation_work_items set registered_completion_revision=(select completion_revision from app.sourcing_runs where id=$2::uuid) where id=$1::uuid",
      [work.id, runId],
    );
    await owner.query("commit");
    await owner.query("set role provena_migrator");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return async () => {
    await owner.query("reset role");
    await owner.query("begin");
    await owner.query("set local session_replication_role=replica");
    await owner.query("set local role provena_migrator");
    try {
      await owner.query(
        "delete from app.sourcing_evaluation_work_items where id=$1::uuid",
        [work.id],
      );
      await insert(owner, "sourcing_evaluation_work_items", work);
      await owner.query(
        "update app.sourcing_run_results set accepted_evaluation_id=$2::uuid where id=$1::uuid",
        [work.sourcing_run_result_id, accepted],
      );
      await owner.query("commit");
      await owner.query("set role provena_migrator");
      await owner.query(
        "select private.reconcile_sourcing_run($1::uuid,$2::uuid)",
        [runId, randomUUID()],
      );
      await assertBenchmarkCompletion(owner, runId, 79);
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
  };
}

/** Separate reliability state: one exclusion, one quarantined conflict and a partial Run. */
export async function makeBenchmarkPartialWithConflict(
  owner: Client,
  runId: string,
) {
  await owner.query("reset role");
  await owner.query("begin");
  await owner.query("set local session_replication_role=replica");
  await owner.query("set local role provena_migrator");
  try {
    await owner.query(
      "select private.reopen_sourcing_run_for_enrichment($1::uuid,now())",
      [runId],
    );
    const result = (
      await owner.query(
        "select id from app.sourcing_run_results where sourcing_run_id=$1::uuid order by provider_rank desc limit 1",
        [runId],
      )
    ).rows[0].id;
    await owner.query(
      "delete from app.sourcing_evaluation_work_items where sourcing_run_result_id=$1::uuid",
      [result],
    );
    await owner.query(
      "delete from app.criterion_evaluations where candidate_evaluation_id in (select id from app.candidate_evaluations where sourcing_run_result_id=$1::uuid)",
      [result],
    );
    await owner.query(
      "delete from app.candidate_evaluations where sourcing_run_result_id=$1::uuid",
      [result],
    );
    await owner.query(
      "update app.sourcing_run_results set eligibility='duplicate',candidacy_id=null,exclusion_reason='existing_candidacy',review_disposition='not_reviewable',accepted_evaluation_id=null where id=$1::uuid",
      [result],
    );
    const receiptId = randomUUID();
    await owner.query(
      `insert into app.sourcing_search_receipts(id,sourcing_run_id,job_run_id,provider_attempt_id,provider_connection_id,generation,schema_version,api_version,request_hash,response_checksum,response_bytes,returned_count,normalized_response_json,ingestion_state,next_ordinal,quarantined_count,observed_at,completed_at)
      select $2::uuid,j.sourcing_run_id,j.job_run_id,gen_random_uuid(),c.id,j.work_generation,1,'2025-11-01',j.request_hash,repeat('a',64),2,1,'{}'::jsonb,'completed',1,1,now(),now() from app.sourcing_run_jobs j cross join app.provider_connections c where j.sourcing_run_id=$1::uuid and c.provider='crust' and c.scope_type='global'`,
      [runId, receiptId],
    );
    await owner.query(
      `insert into app.sourcing_search_quarantines(receipt_id,sourcing_run_id,generation,provider_ordinal,reason,shape_evidence_json) select $2::uuid,sourcing_run_id,work_generation,0,'identity_conflict','{}'::jsonb from app.sourcing_run_jobs where sourcing_run_id=$1::uuid`,
      [runId, receiptId],
    );
    await owner.query(
      "update app.sourcing_runs set returned_count=returned_count+1 where id=$1::uuid",
      [runId],
    );
    await owner.query(
      "update app.sourcing_evaluation_work_items w set status='failed',accepted_evaluation_id=null,failure_code='provider_timeout',completed_at=now(),registered_completion_revision=(select completion_revision from app.sourcing_runs where id=$1::uuid) from app.sourcing_run_results r where r.id=w.sourcing_run_result_id and r.sourcing_run_id=$1::uuid and r.provider_rank=3 and w.evidence_stage=1",
      [runId],
    );
    await owner.query(
      "update app.sourcing_run_results set accepted_evaluation_id=null where sourcing_run_id=$1::uuid and provider_rank=3",
      [runId],
    );
    await owner.query("commit");
    await owner.query("set role provena_migrator");
    await owner.query(
      "select private.reconcile_sourcing_run($1::uuid,$2::uuid)",
      [runId, randomUUID()],
    );
    const state = await owner.query<{ valid: boolean }>(
      "select status='partially_completed' and (private.sourcing_run_counts_snapshot(id)#>>'{scoring,failed}')::integer=1 as valid from app.sourcing_runs where id=$1::uuid",
      [runId],
    );
    if (state.rows[0]?.valid !== true)
      throw new Error("Synthetic partial Run is inconsistent.");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}

async function assertBenchmarkCompletion(
  owner: Client,
  runId: string,
  size: number,
) {
  await owner.query("set role provena_migrator");
  const result = await owner.query<{ valid: boolean }>(
    `select r.status='completed' and c.result_count=$2::integer and c.returned_count=$2::integer and c.enriched_count=60 and (select min(selection_rank)=1 and max(selection_rank)=60 and count(distinct selection_rank)=60 from app.sourcing_enrichment_work_items where sourcing_run_id=r.id) and c.enriched_count=(select count(*) from app.sourcing_run_results x join app.candidate_evaluations e on e.id=x.accepted_evaluation_id where x.sourcing_run_id=r.id and e.evidence_stage=2) and c.counts_checksum=private.strategy_sha256(private.strategy_canonical_json(private.sourcing_run_counts_snapshot(r.id))) as valid from app.sourcing_runs r join app.sourcing_run_completion_revisions c on c.sourcing_run_id=r.id and c.completion_revision=r.completion_revision where r.id=$1::uuid`,
    [runId, size],
  );
  if (result.rows[0]?.valid !== true)
    throw new Error("Synthetic benchmark completion ledger is inconsistent.");
}
