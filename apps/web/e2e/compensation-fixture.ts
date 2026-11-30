import { candidateCompensationSchema } from "@provena/contracts";
import { withOwnerClient } from "./sourcing-fixture";

export async function seedCompensationReview(
  roleId: string,
  runId: string,
): Promise<void> {
  await withOwnerClient("provena-e2e-compensation-review", async (client) => {
    const source = await client.query<{
      resultId: string;
      personId: string;
      snapshotId: string;
      employer: string;
      title: string;
    }>(
      `select r.id as "resultId",r.person_id as "personId",r.profile_snapshot_id as "snapshotId",
      s.profile_json->>'currentCompanyName' as employer,s.profile_json->>'currentTitle' as title
      from app.sourcing_run_results r join app.person_profile_snapshots s on s.id=r.profile_snapshot_id
      where r.role_id=$1::uuid and r.sourcing_run_id=$2::uuid order by r.provider_rank,r.id`,
      [roleId, runId],
    );
    const prompt = await client.query<{ id: string }>(
      `select id from app.ai_prompt_versions where capability='candidate_compensation_estimation' order by version_number desc limit 1`,
    );
    const promptId = prompt.rows[0]?.id;
    if (promptId === undefined || source.rows.length !== 4)
      throw new Error("Compensation fixture prerequisites are missing.");
    const intervals = [
      [140_000, 180_000],
      [230_000, 280_000],
      [310_000, 370_000],
      [100_000, 120_000],
    ] as const;
    for (const [index, row] of source.rows.entries()) {
      const interval = intervals[index];
      if (interval === undefined)
        throw new Error("Unexpected compensation fixture row.");
      const component = {
        status: "estimated",
        confidence: 4,
        confidenceReason: "role_and_market_clear",
        range: { min: interval[0], max: interval[1] },
      };
      const zero = { ...component, range: { min: 0, max: 0 } };
      const unknown = { status: "unavailable", reason: "component_unknown" };
      const estimate = candidateCompensationSchema.parse({
        schemaVersion: 1,
        currency: "CAD",
        currentRole: { employer: row.employer, title: row.title },
        base: component,
        bonus: zero,
        equity: index === 3 ? unknown : zero,
        total: index === 3 ? unknown : component,
      });
      await client.query(
        `insert into app.candidate_compensation_estimates(profile_snapshot_id,person_id,role_id,sourcing_run_id,prompt_version_id,status,estimate_json,completed_at)
        values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'completed',$6::jsonb,now())
        on conflict(profile_snapshot_id,prompt_version_id) do update set status='completed',estimate_json=excluded.estimate_json,completed_at=excluded.completed_at`,
        [
          row.snapshotId,
          row.personId,
          roleId,
          runId,
          promptId,
          JSON.stringify(estimate),
        ],
      );
    }
    await client.query(
      `update app.sourcing_runs set compensation_policy_json=$3::jsonb where id=$1::uuid and role_id=$2::uuid`,
      [
        runId,
        roleId,
        JSON.stringify({
          budgets: [
            {
              basis: "total",
              currency: "CAD",
              period: "annual",
              min: 200_000,
              max: 250_000,
            },
          ],
          source: "search_override",
          roleBrainVersionId: null,
        }),
      ],
    );
  });
}

export async function clearCompensationReview(roleId: string): Promise<void> {
  await withOwnerClient("provena-e2e-compensation-cleanup", async (client) => {
    await client.query(
      "delete from app.candidate_compensation_estimates where role_id=$1::uuid",
      [roleId],
    );
  });
}

export async function markFirstCompensationPending(
  roleId: string,
  runId: string,
): Promise<void> {
  await withOwnerClient("provena-e2e-compensation-pending", async (client) => {
    await client.query(
      `update app.candidate_compensation_estimates set status='queued',estimate_json=null,completed_at=null
      where role_id=$1::uuid and profile_snapshot_id=(select profile_snapshot_id from app.sourcing_run_results where role_id=$1::uuid and sourcing_run_id=$2::uuid order by provider_rank,id limit 1)`,
      [roleId, runId],
    );
  });
}

/** A worker's queued/completed estimate for a synthetic autonomous review result. */
export async function seedAutonomousCompensationReview(
  roleId: string,
  resultId: string,
  status: "queued" | "completed",
): Promise<void> {
  await withOwnerClient(
    "provena-e2e-autonomous-compensation",
    async (client) => {
      const rows = await client.query<{
        personId: string;
        snapshotId: string;
        cycleId: string;
        title: string;
        employer: string;
      }>(
        `select r.person_id as "personId",r.profile_snapshot_id as "snapshotId",r.first_cycle_id as "cycleId",s.current_title as title,s.current_company_name as employer from app.autonomous_sourcing_results r join app.person_profile_snapshots s on s.id=r.profile_snapshot_id where r.role_id=$1::uuid and r.id=$2::uuid`,
        [roleId, resultId],
      );
      const row = rows.rows[0];
      if (row === undefined)
        throw new Error("Autonomous compensation fixture result missing.");
      const component = {
        status: "estimated",
        confidence: 4,
        confidenceReason: "role_and_market_clear",
        range: { min: 300_000, max: 350_000 },
      };
      const zero = { ...component, range: { min: 0, max: 0 } };
      const estimate = candidateCompensationSchema.parse({
        schemaVersion: 1,
        currency: "CAD",
        currentRole: { title: row.title, employer: row.employer },
        base: component,
        bonus: zero,
        equity: zero,
        total: component,
      });
      await client.query(
        `insert into app.candidate_compensation_estimates(profile_snapshot_id,person_id,role_id,autonomous_cycle_id,prompt_version_id,status,estimate_json,completed_at)
      select $1::uuid,$2::uuid,$3::uuid,$4::uuid,p.id,$5::text,$6::jsonb,case when $5::text='completed' then now() else null end from app.ai_prompt_versions p where p.capability='candidate_compensation_estimation' order by p.version_number desc limit 1
      on conflict(profile_snapshot_id,prompt_version_id) do update set status=excluded.status,estimate_json=excluded.estimate_json,completed_at=excluded.completed_at`,
        [
          row.snapshotId,
          row.personId,
          roleId,
          row.cycleId,
          status,
          status === "completed" ? JSON.stringify(estimate) : null,
        ],
      );
      await client.query(
        `update app.autonomous_sourcing_cycles set compensation_policy_json=$2::jsonb where id=$1::uuid`,
        [
          row.cycleId,
          JSON.stringify({
            source: "search_override",
            roleBrainVersionId: null,
            budgets: [
              {
                basis: "total",
                currency: "CAD",
                period: "annual",
                min: 200_000,
                max: 250_000,
              },
            ],
          }),
        ],
      );
    },
  );
}
