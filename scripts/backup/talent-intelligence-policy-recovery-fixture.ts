import { randomUUID } from "node:crypto";
import type { Client } from "pg";

/**
 * Synthetic expectations for the existing local backup smoke runner only. A Member saves one policy
 * change, and a spend day pins the new version. The version table is not in the backup, so the restore
 * has to write the version again from the change row before the day's foreign key is checked.
 */
export interface TalentIntelligencePolicyRecoveryFixture {
  readonly authUserId: string;
  readonly dayId: string;
  readonly memberId: string;
}
export interface TalentIntelligencePolicyRecoveryExpectation {
  /** The cap the change set, a value the policy did not hold. */
  readonly capMicroUsd: number;
  /** The id the door chose for the change, which is also the id of the version it wrote. */
  readonly changeId: string;
  readonly fingerprint: string;
  readonly fixture: TalentIntelligencePolicyRecoveryFixture;
  /** The version the change made, one above the one the policy held when it was seeded. */
  readonly version: number;
}

const seededVersionId = "7a1e0000-0000-4000-8000-000000000001";
const fixtureReason = "Recovery smoke policy change.";
const fixtureDay = "2000-01-01";

export function talentIntelligencePolicyRecoveryFixture(
  authUserId: string,
  memberId: string,
): TalentIntelligencePolicyRecoveryFixture {
  return { authUserId, dayId: randomUUID(), memberId };
}

function requireProof(proven: boolean): void {
  if (!proven)
    throw new Error(
      "Synthetic talent intelligence policy recovery proof failed.",
    );
}

async function fingerprint(
  client: Client,
  fixture: TalentIntelligencePolicyRecoveryFixture,
  proof: Readonly<{
    capMicroUsd: number;
    changeId: string;
    version: number;
  }>,
): Promise<string> {
  const result = await client.query<{ fingerprint: string; coherent: boolean }>(
    `select encode(extensions.digest(jsonb_build_object(
        'change', to_jsonb(change_row), 'version', to_jsonb(version_row),
        'day', to_jsonb(day_row))::text, 'sha256'), 'hex') as fingerprint,
      change_row.version_number = $6::integer
      and change_row.base_version_number = $6::integer - 1
      and change_row.changed_keys = array['daily_cap_micro_usd']
      and change_row.change_reason = $3::text
      and change_row.actor_member_id = $2::uuid
      and (change_row.settings_json ->> 'daily_cap_micro_usd')::bigint = $4::bigint
      and version_row.id = change_row.id and version_row.version_number = $6::integer
      and version_row.origin = 'member'
      and version_row.created_by_member_id = $2::uuid
      and version_row.change_reason = $3::text
      and version_row.created_at = change_row.created_at
      and private.talent_intelligence_policy_settings(version_row) = change_row.settings_json
      and day_row.policy_version_id = change_row.id
      and day_row.daily_cap_micro_usd = $4::bigint as coherent
    from app.talent_intelligence_policy_changes as change_row
    join app.talent_intelligence_policy_versions as version_row on version_row.id = change_row.id
    join app.talent_intelligence_spend_days as day_row on day_row.id = $5::uuid
    where change_row.id = $1::uuid`,
    [
      proof.changeId,
      fixture.memberId,
      fixtureReason,
      proof.capMicroUsd,
      fixture.dayId,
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
    throw new Error("Synthetic talent intelligence policy row missing.");
  return row.fingerprint;
}

/**
 * The rows of this fixture's Member that are in the database: its changes, the versions it made and
 * its spend day. Other changes are not counted.
 */
async function ownRows(
  client: Client,
  fixture: TalentIntelligencePolicyRecoveryFixture,
): Promise<string> {
  const result = await client.query<{ rows: string }>(
    `select (select count(*) from app.talent_intelligence_policy_changes
        where actor_member_id = $1::uuid)::text || ':'
      || (select count(*) from app.talent_intelligence_policy_versions
        where created_by_member_id = $1::uuid)::text || ':'
      || (select count(*) from app.talent_intelligence_spend_days where id = $2::uuid)::text as rows`,
    [fixture.memberId, fixture.dayId],
  );
  return result.rows[0]?.rows ?? "missing";
}

/** Every change has exactly one version row of its own, and version 1 is the one more. */
async function versionsMirrorChanges(client: Client): Promise<boolean> {
  const result = await client.query<{ mirrored: boolean }>(
    `select (select count(*) from app.talent_intelligence_policy_versions)
        = (select count(*) from app.talent_intelligence_policy_changes) + 1
      and not exists (select 1 from app.talent_intelligence_policy_changes as change_row
        where not exists (select 1 from app.talent_intelligence_policy_versions as version_row
          where version_row.id = change_row.id
            and version_row.version_number = change_row.version_number)) as mirrored`,
  );
  return result.rows[0]?.mirrored === true;
}

/** The caller owns the existing synthetic Member, bound to the fixture's auth user, and the transaction. */
export async function seedTalentIntelligencePolicyRecoveryFixture(
  client: Client,
  fixture: TalentIntelligencePolicyRecoveryFixture,
): Promise<TalentIntelligencePolicyRecoveryExpectation> {
  requireProof((await ownRows(client, fixture)) === "0:0:0");
  const held = await client.query<{ cap: string; version: number }>(
    `select current_policy.version_number as version,
       current_policy.daily_cap_micro_usd::text as cap
     from private.current_talent_intelligence_policy() as current_policy`,
  );
  const version = held.rows[0]?.version;
  const heldCap = Number(held.rows[0]?.cap);
  if (
    held.rows.length !== 1 ||
    typeof version !== "number" ||
    !Number.isSafeInteger(heldCap)
  )
    throw new Error("Synthetic talent intelligence policy version missing.");
  const capMicroUsd = heldCap === 40_000_000 ? 45_000_000 : 40_000_000;
  const saved = await client.query<{
    outcome: string;
    policy_version_id: string;
  }>(
    `select door.outcome, door.policy_version_id::text as policy_version_id
     from private.save_talent_intelligence_policy(
       $1::uuid, $2::uuid, $3::integer, $4::jsonb, $5::text, $6::uuid) as door`,
    [
      fixture.memberId,
      fixture.authUserId,
      version,
      JSON.stringify({ daily_cap_micro_usd: capMicroUsd }),
      fixtureReason,
      randomUUID(),
    ],
  );
  requireProof(saved.rows.length === 1 && saved.rows[0]?.outcome === "changed");
  const changeId = saved.rows[0]?.policy_version_id;
  if (typeof changeId !== "string")
    throw new Error("Synthetic talent intelligence policy change id missing.");
  await client.query(
    `insert into app.talent_intelligence_spend_days (id, spend_date, policy_version_id, daily_cap_micro_usd)
     values ($1::uuid, $2::date, $3::uuid, $4::bigint)`,
    [fixture.dayId, fixtureDay, changeId, capMicroUsd],
  );
  requireProof((await ownRows(client, fixture)) === "1:1:1");
  requireProof(await versionsMirrorChanges(client));
  const proof = { capMicroUsd, changeId, version: version + 1 };
  return {
    ...proof,
    fingerprint: await fingerprint(client, fixture, proof),
    fixture,
  };
}

/**
 * Runs against the restored database: the version row was written by the restore's trigger, the
 * current policy is the Member's version with the same values, the seeded version is untouched, the
 * spend day still points at the rebuilt version and every change has exactly one version row.
 */
export async function verifyTalentIntelligencePolicyRecoveryFixture(
  client: Client,
  expected: TalentIntelligencePolicyRecoveryExpectation,
): Promise<void> {
  requireProof((await ownRows(client, expected.fixture)) === "1:1:1");
  requireProof(await versionsMirrorChanges(client));
  requireProof(
    (await fingerprint(client, expected.fixture, expected)) ===
      expected.fingerprint,
  );
  const current = await client.query<{ current: string }>(
    `select current_policy.id::text || ':' || current_policy.version_number || ':'
      || current_policy.origin || ':' || current_policy.daily_cap_micro_usd as current
     from private.current_talent_intelligence_policy() as current_policy`,
  );
  requireProof(
    current.rows.length === 1 &&
      current.rows[0]?.current ===
        `${expected.changeId}:${expected.version}:member:${expected.capMicroUsd}`,
  );
  const seeded = await client.query<{ seeded: boolean }>(
    `select count(*) = 1 and bool_and(version_row.origin = 'migration'
        and version_row.created_by_member_id is null and version_row.change_reason is null
        and version_row.daily_cap_micro_usd = 50000000
        and version_row.reservation_timeout_minutes = 30) as seeded
     from app.talent_intelligence_policy_versions as version_row
     where version_row.id = $1::uuid and version_row.version_number = 1`,
    [seededVersionId],
  );
  requireProof(seeded.rows[0]?.seeded === true);
}

/**
 * Called inside the smoke runner's existing owner-only replica cleanup, which also skips the key
 * checks. Everything is found by the synthetic Member and day, so a failure before the id was known
 * leaves nothing behind.
 */
export async function cleanTalentIntelligencePolicyRecoveryFixture(
  client: Client,
  fixture: TalentIntelligencePolicyRecoveryFixture,
): Promise<void> {
  await client.query(
    "delete from app.talent_intelligence_spend_days where id = $1::uuid",
    [fixture.dayId],
  );
  await client.query(
    `delete from app.audit_events
     where action = 'talent_intelligence.policy_changed' and member_id = $1::uuid`,
    [fixture.memberId],
  );
  await client.query(
    "delete from app.talent_intelligence_policy_versions where created_by_member_id = $1::uuid",
    [fixture.memberId],
  );
  await client.query(
    "delete from app.talent_intelligence_policy_changes where actor_member_id = $1::uuid",
    [fixture.memberId],
  );
  requireProof((await ownRows(client, fixture)) === "0:0:0");
  const residue = await client.query<{ empty: boolean }>(
    `select not exists(select 1 from app.audit_events
       where action = 'talent_intelligence.policy_changed' and member_id = $1::uuid) as empty`,
    [fixture.memberId],
  );
  requireProof(residue.rows[0]?.empty === true);
}
