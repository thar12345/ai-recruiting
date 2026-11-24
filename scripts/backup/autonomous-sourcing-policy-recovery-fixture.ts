import { randomUUID } from "node:crypto";
import type { Client } from "pg";

/**
 * Synthetic expectations for the existing local backup smoke runner only. An operator changes one
 * setting, and a market refresh run pins the new version. The version table is not in the backup, so
 * the restore has to write the version again from the change row before its foreign key is checked.
 */
export interface AutonomousSourcingPolicyRecoveryFixture {
  readonly memberId: string;
  readonly runId: string;
}
export interface AutonomousSourcingPolicyRecoveryExpectation {
  /** The id the door chose for the change, which is also the id of the version it wrote. */
  readonly changeId: string;
  readonly fingerprint: string;
  readonly fixture: AutonomousSourcingPolicyRecoveryFixture;
}

const seededVersionId = "a5000000-0000-4000-8000-000000000001";
const fixtureReason = "Recovery smoke settings change.";
const fixtureRunDay = "2000-01-01";
const changedProfilesPerCompany = 20;

export function autonomousSourcingPolicyRecoveryFixture(
  memberId: string,
): AutonomousSourcingPolicyRecoveryFixture {
  return { memberId, runId: randomUUID() };
}

function requireProof(proven: boolean): void {
  if (!proven)
    throw new Error(
      "Synthetic autonomous sourcing policy recovery proof failed.",
    );
}

async function fingerprint(
  client: Client,
  fixture: AutonomousSourcingPolicyRecoveryFixture,
  changeId: string,
): Promise<string> {
  const result = await client.query<{ fingerprint: string; coherent: boolean }>(
    `select encode(extensions.digest(jsonb_build_object(
        'change', to_jsonb(change_row), 'version', to_jsonb(version_row),
        'run', to_jsonb(run_row))::text, 'sha256'), 'hex') as fingerprint,
      change_row.version_number = 2 and change_row.base_version_number = 1
      and change_row.changed_keys = array['profiles_per_company']
      and change_row.change_reason = $3::text
      and change_row.actor_member_id = $2::uuid
      and (change_row.settings_json ->> 'profiles_per_company')::integer = $4::integer
      and version_row.id = change_row.id and version_row.version_number = 2
      and version_row.origin = 'operator'
      and version_row.created_by_member_id = $2::uuid
      and version_row.change_reason = $3::text
      and version_row.created_at = change_row.created_at
      and private.autonomous_sourcing_policy_settings(version_row) = change_row.settings_json
      and run_row.policy_version_id = change_row.id as coherent
    from app.autonomous_sourcing_policy_changes as change_row
    join app.autonomous_sourcing_policy_versions as version_row on version_row.id = change_row.id
    join app.market_refresh_runs as run_row on run_row.id = $5::uuid
    where change_row.id = $1::uuid`,
    [
      changeId,
      fixture.memberId,
      fixtureReason,
      changedProfilesPerCompany,
      fixture.runId,
    ],
  );
  const row = result.rows[0];
  requireProof(
    result.rows.length === 1 &&
      row?.coherent === true &&
      /^[0-9a-f]{64}$/u.test(row.fingerprint),
  );
  if (row === undefined)
    throw new Error("Synthetic autonomous sourcing policy row missing.");
  return row.fingerprint;
}

async function counts(client: Client): Promise<string> {
  const result = await client.query<{ counts: string }>(
    `select (select count(*) from app.autonomous_sourcing_policy_versions)::text || ':'
      || (select count(*) from app.autonomous_sourcing_policy_changes)::text as counts`,
  );
  return result.rows[0]?.counts ?? "missing";
}

/** The caller owns the existing synthetic Member and the transaction. */
export async function seedAutonomousSourcingPolicyRecoveryFixture(
  client: Client,
  fixture: AutonomousSourcingPolicyRecoveryFixture,
): Promise<AutonomousSourcingPolicyRecoveryExpectation> {
  requireProof((await counts(client)) === "1:0");
  const changed = await client.query<{
    outcome: string;
    policy_version_id: string;
  }>(
    `select door.outcome, door.policy_version_id::text as policy_version_id
     from private.set_autonomous_sourcing_policy(
       $1::uuid, 1, $2::jsonb, $3::text) as door`,
    [
      fixture.memberId,
      JSON.stringify({ profiles_per_company: changedProfilesPerCompany }),
      fixtureReason,
    ],
  );
  requireProof(
    changed.rows.length === 1 && changed.rows[0]?.outcome === "changed",
  );
  const changeId = changed.rows[0]?.policy_version_id;
  if (typeof changeId !== "string")
    throw new Error("Synthetic autonomous sourcing policy change id missing.");
  await client.query(
    `insert into app.market_refresh_runs (id, run_date, policy_version_id, daily_cap_micro_usd)
     values ($1::uuid, $2::date, $3::uuid, 50000000)`,
    [fixture.runId, fixtureRunDay, changeId],
  );
  requireProof((await counts(client)) === "2:1");
  return {
    changeId,
    fingerprint: await fingerprint(client, fixture, changeId),
    fixture,
  };
}

/**
 * Runs against the restored database: the version row was written by the restore's trigger, the
 * current policy is the operator's version with the same values, the seeded version is untouched and
 * nothing else was written.
 */
export async function verifyAutonomousSourcingPolicyRecoveryFixture(
  client: Client,
  expected: AutonomousSourcingPolicyRecoveryExpectation,
): Promise<void> {
  requireProof((await counts(client)) === "2:1");
  requireProof(
    (await fingerprint(client, expected.fixture, expected.changeId)) ===
      expected.fingerprint,
  );
  const current = await client.query<{ current: string }>(
    `select current_policy.id::text || ':' || current_policy.version_number || ':'
      || current_policy.origin || ':' || current_policy.profiles_per_company as current
     from private.current_autonomous_sourcing_policy() as current_policy`,
  );
  requireProof(
    current.rows.length === 1 &&
      current.rows[0]?.current ===
        `${expected.changeId}:2:operator:${changedProfilesPerCompany}`,
  );
  const seeded = await client.query<{ seeded: boolean }>(
    `select count(*) = 1 and bool_and(version_row.origin = 'migration'
        and version_row.created_by_member_id is null and version_row.change_reason is null
        and version_row.profiles_per_company = 50) as seeded
     from app.autonomous_sourcing_policy_versions as version_row
     where version_row.id = $1::uuid and version_row.version_number = 1`,
    [seededVersionId],
  );
  requireProof(seeded.rows[0]?.seeded === true);
}

/**
 * Called inside the smoke runner's existing owner-only replica cleanup, which also skips the key
 * checks. Everything is found by the synthetic Member and run, so a failure before the id was known
 * leaves nothing behind.
 */
export async function cleanAutonomousSourcingPolicyRecoveryFixture(
  client: Client,
  fixture: AutonomousSourcingPolicyRecoveryFixture,
): Promise<void> {
  await client.query(
    "delete from app.market_refresh_runs where id = $1::uuid",
    [fixture.runId],
  );
  await client.query(
    `delete from app.audit_events
     where action = 'autonomous_sourcing.policy_changed' and member_id = $1::uuid`,
    [fixture.memberId],
  );
  await client.query(
    "delete from app.autonomous_sourcing_policy_versions where created_by_member_id = $1::uuid",
    [fixture.memberId],
  );
  await client.query(
    "delete from app.autonomous_sourcing_policy_changes where actor_member_id = $1::uuid",
    [fixture.memberId],
  );
  requireProof((await counts(client)) === "1:0");
  const residue = await client.query<{ empty: boolean }>(
    `select not exists(select 1 from app.market_refresh_runs where id = $1::uuid)
       and not exists(select 1 from app.audit_events
         where action = 'autonomous_sourcing.policy_changed' and member_id = $2::uuid) as empty`,
    [fixture.runId, fixture.memberId],
  );
  requireProof(residue.rows[0]?.empty === true);
}
