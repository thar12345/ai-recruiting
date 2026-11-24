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
  /** The setting the change made, a value the policy did not hold. */
  readonly profilesPerCompany: number;
  /** The version the change made, one above the one the policy held when it was seeded. */
  readonly version: number;
}

const seededVersionId = "a5000000-0000-4000-8000-000000000001";
const fixtureReason = "Recovery smoke settings change.";
const fixtureRunDay = "2000-01-01";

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
  proof: Readonly<{
    changeId: string;
    profilesPerCompany: number;
    version: number;
  }>,
): Promise<string> {
  const result = await client.query<{ fingerprint: string; coherent: boolean }>(
    `select encode(extensions.digest(jsonb_build_object(
        'change', to_jsonb(change_row), 'version', to_jsonb(version_row),
        'run', to_jsonb(run_row))::text, 'sha256'), 'hex') as fingerprint,
      change_row.version_number = $6::integer
      and change_row.base_version_number = $6::integer - 1
      and change_row.changed_keys = array['profiles_per_company']
      and change_row.change_reason = $3::text
      and change_row.actor_member_id = $2::uuid
      and (change_row.settings_json ->> 'profiles_per_company')::integer = $4::integer
      and version_row.id = change_row.id and version_row.version_number = $6::integer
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
      proof.changeId,
      fixture.memberId,
      fixtureReason,
      proof.profilesPerCompany,
      fixture.runId,
      proof.version,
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

/**
 * The rows of this fixture's Member that are in the database: its changes, the versions it made and
 * its run. Other changes, such as a trial's, are not counted.
 */
async function ownRows(
  client: Client,
  fixture: AutonomousSourcingPolicyRecoveryFixture,
): Promise<string> {
  const result = await client.query<{ rows: string }>(
    `select (select count(*) from app.autonomous_sourcing_policy_changes
        where actor_member_id = $1::uuid)::text || ':'
      || (select count(*) from app.autonomous_sourcing_policy_versions
        where created_by_member_id = $1::uuid)::text || ':'
      || (select count(*) from app.market_refresh_runs where id = $2::uuid)::text as rows`,
    [fixture.memberId, fixture.runId],
  );
  return result.rows[0]?.rows ?? "missing";
}

/** Every change has exactly one version row of its own, and version 1 is the one more. */
async function versionsMirrorChanges(client: Client): Promise<boolean> {
  const result = await client.query<{ mirrored: boolean }>(
    `select (select count(*) from app.autonomous_sourcing_policy_versions)
        = (select count(*) from app.autonomous_sourcing_policy_changes) + 1
      and not exists (select 1 from app.autonomous_sourcing_policy_changes as change_row
        where not exists (select 1 from app.autonomous_sourcing_policy_versions as version_row
          where version_row.id = change_row.id
            and version_row.version_number = change_row.version_number)) as mirrored`,
  );
  return result.rows[0]?.mirrored === true;
}

/** The caller owns the existing synthetic Member and the transaction. */
export async function seedAutonomousSourcingPolicyRecoveryFixture(
  client: Client,
  fixture: AutonomousSourcingPolicyRecoveryFixture,
): Promise<AutonomousSourcingPolicyRecoveryExpectation> {
  requireProof((await ownRows(client, fixture)) === "0:0:0");
  const held = await client.query<{ profiles: number; version: number }>(
    `select current_policy.version_number as version,
       current_policy.profiles_per_company as profiles
     from private.current_autonomous_sourcing_policy() as current_policy`,
  );
  const version = held.rows[0]?.version;
  const heldProfiles = held.rows[0]?.profiles;
  if (
    held.rows.length !== 1 ||
    typeof version !== "number" ||
    typeof heldProfiles !== "number"
  )
    throw new Error("Synthetic autonomous sourcing policy version missing.");
  const profilesPerCompany = heldProfiles === 20 ? 21 : 20;
  const changed = await client.query<{
    outcome: string;
    policy_version_id: string;
  }>(
    `select door.outcome, door.policy_version_id::text as policy_version_id
     from private.set_autonomous_sourcing_policy(
       $1::uuid, $2::integer, $3::jsonb, $4::text) as door`,
    [
      fixture.memberId,
      version,
      JSON.stringify({ profiles_per_company: profilesPerCompany }),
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
  requireProof((await ownRows(client, fixture)) === "1:1:1");
  requireProof(await versionsMirrorChanges(client));
  const proof = { changeId, profilesPerCompany, version: version + 1 };
  return {
    ...proof,
    fingerprint: await fingerprint(client, fixture, proof),
    fixture,
  };
}

/**
 * Runs against the restored database: the version row was written by the restore's trigger, the
 * current policy is the operator's version with the same values, the seeded version is untouched and
 * every change has exactly one version row. Changes that were there before the fixture are not counted.
 */
export async function verifyAutonomousSourcingPolicyRecoveryFixture(
  client: Client,
  expected: AutonomousSourcingPolicyRecoveryExpectation,
): Promise<void> {
  requireProof((await ownRows(client, expected.fixture)) === "1:1:1");
  requireProof(await versionsMirrorChanges(client));
  requireProof(
    (await fingerprint(client, expected.fixture, expected)) ===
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
        `${expected.changeId}:${expected.version}:operator:${expected.profilesPerCompany}`,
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
  requireProof((await ownRows(client, fixture)) === "0:0:0");
  const residue = await client.query<{ empty: boolean }>(
    `select not exists(select 1 from app.audit_events
       where action = 'autonomous_sourcing.policy_changed' and member_id = $1::uuid) as empty`,
    [fixture.memberId],
  );
  requireProof(residue.rows[0]?.empty === true);
}
