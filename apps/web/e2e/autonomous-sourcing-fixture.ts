// Fixtures for the autonomous sourcing page. A Company, a Role and their Brains
// have no SQL producer a browser test can call, so they are written as the
// migrator, as roles-dashboard-fixture.ts and outreach-fixture.ts do for the
// same rows; supabase/tests/313_autonomous_sourcing_foundation.test.sql writes
// them the same way. The switch itself is never written here: a story reaches
// it through the page, and the fixture only reads what the door stored.
//
// Every Company is new per call. Early company names keep these Roles near the
// top of the capped, Company-then-title list. A spec that opens the list can
// use a separate prefix to stay ahead of fixtures from earlier specs.
// Keep settings, audit and idempotency history. `pnpm local:setup` rebuilds
// local and CI databases.

import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

export type AutonomousSourcingFixture = Readonly<{
  /** An active Role with an approved Role Brain, in a Company with a Company Brain. */
  readyRole: AutonomousSourcingRole;
  /** An active Role whose Role Brain is current but was never approved. */
  unapprovedRole: AutonomousSourcingRole;
  /** An active Role in a Company with no Company Brain. */
  noCompanyBrainRole: AutonomousSourcingRole;
  /** Not listed: the Role is a draft. */
  draftRole: AutonomousSourcingRole;
  /** Not listed: the Role is paused. */
  pausedRole: AutonomousSourcingRole;
  companyId: string;
  companyName: string;
}>;

export type AutonomousSourcingRole = Readonly<{
  companyId: string;
  roleId: string;
  roleTitle: string;
}>;

export type AutonomousSourcingEvidence = Readonly<{
  auditActions: readonly string[];
  enabled: boolean | null;
  idempotencyRecords: number;
  lockVersion: number | null;
  outboxEvents: number;
}>;

/**
 * What a Role Brain version with no items records for its nine sections. The Role page reads
 * this document by exact keys, so a version a story opens there needs every section named.
 */
const emptyCoverage = Object.freeze({
  anti_pattern: "not_covered",
  location_rule: "not_covered",
  must_have: "not_covered",
  nice_to_have: "not_covered",
  salary_band: "not_covered",
  selling_point: "not_covered",
  seniority: "not_covered",
  target_background: "not_covered",
  target_company: "not_covered",
});

/** The band every fixture Role Brain has unless a story needs it to have none. */
const fixtureBand = Object.freeze({
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
});

export async function withMigrator<T>(
  operation: (owner: Client) => Promise<T>,
): Promise<T> {
  const owner = new Client({
    application_name: "provena_e2e_autonomous_sourcing_fixture",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    const result = await operation(owner);
    await owner.query("commit");
    return result;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(
      `Synthetic autonomous sourcing fixture failed${
        error instanceof Error ? `: ${error.message}` : ""
      }`,
      { cause: error },
    );
  } finally {
    await owner.end().catch(() => undefined);
  }
}

export async function insertCompany(
  owner: Client,
  memberId: string,
  withCompanyBrain: boolean,
  namePrefix = "Aaa Autonomous",
): Promise<Readonly<{ companyId: string; companyName: string }>> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const companyName = `${namePrefix} ${suffix}`;
  await owner.query(
    `insert into app.companies (id, name, slug, time_zone, created_by_member_id)
     values ($1::uuid, $2::text, $3::text, 'America/New_York', $4::uuid)`,
    [companyId, companyName, `autonomous-${suffix}`, memberId],
  );
  if (withCompanyBrain) {
    const brainId = randomUUID();
    const versionId = randomUUID();
    await owner.query(
      `insert into app.company_brains (id, company_id) values ($1::uuid, $2::uuid)`,
      [brainId, companyId],
    );
    await owner.query(
      `insert into app.company_brain_versions (
         id, company_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values ($1::uuid, $2::uuid, 1, 'human_edit'::app.brain_version_source, 1,
         'autonomous-sourcing-fixture', '{}'::jsonb, $3::uuid)`,
      [versionId, brainId, memberId],
    );
    await owner.query(
      `update app.company_brains set current_version_id = $1::uuid where id = $2::uuid`,
      [versionId, brainId],
    );
    // A client whose size and funding are known, so its Roles can run a cycle. The
    // companies the fixtures list are smaller (see `seedTargetStageFacts`), so the
    // stage rule lets them through.
    await owner.query(
      `insert into app.client_company_stages (
         company_id, headcount, growth_basis_points, latest_round,
         funding_total_usd, source, observed_at
       ) values ($1::uuid, 50, 5000, 'series_b', 20000000, 'provider',
         pg_catalog.now())`,
      [companyId],
    );
  }
  return Object.freeze({ companyId, companyName });
}

/**
 * The size of a listed company, as an Exa lookup would have recorded it. A company with
 * no recorded size is held for a lookup instead of being planned, so a fixture that lists
 * a company the cycle should plan records one smaller than the client's 50 people.
 */
export async function seedTargetStageFacts(
  owner: Client,
  providerCompanyId: string,
  headcount = 10,
): Promise<void> {
  await owner.query(
    `insert into app.autonomous_sourcing_company_stages (
       provider_company_id, lookup_status, headcount, facts_observed_at
     ) values ($1::text, 'found', $2::integer, pg_catalog.now())
     on conflict do nothing`,
    [providerCompanyId, headcount],
  );
}

export async function insertRole(
  owner: Client,
  memberId: string,
  companyId: string,
  label: string,
  status: "active" | "draft" | "paused",
  brain: "approved" | "unapproved",
  band: "banded" | "none" = "banded",
): Promise<AutonomousSourcingRole> {
  const roleId = randomUUID();
  const roleTitle = `${label} ${randomUUID().slice(0, 8)}`;
  await owner.query(
    `insert into app.roles (
       id, company_id, title, status, time_zone, activated_at, paused_at,
       created_by_member_id
     ) values (
       $1::uuid, $2::uuid, $3::text, $4::app.role_status,
       case when $4::text = 'draft' then null else 'America/New_York' end,
       case when $4::text = 'draft' then null else pg_catalog.now() end,
       case when $4::text = 'paused' then pg_catalog.now() else null end,
       $5::uuid
     )`,
    [roleId, companyId, roleTitle, status, memberId],
  );
  const brainId = randomUUID();
  const versionId = randomUUID();
  await owner.query(
    `insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)`,
    [brainId, roleId],
  );
  await owner.query(
    `insert into app.role_brain_versions (
       id, role_brain_id, version_number, source, schema_version,
       content_checksum, section_coverage_json, created_by_member_id,
       seniority_band_json
     ) values ($1::uuid, $2::uuid, 1, 'human_edit'::app.brain_version_source, 1,
       'autonomous-sourcing-fixture', $6::jsonb, $3::uuid,
       case when $4::text = 'banded' then $5::jsonb else null end)`,
    [
      versionId,
      brainId,
      memberId,
      band,
      JSON.stringify(fixtureBand),
      JSON.stringify(emptyCoverage),
    ],
  );
  await owner.query(
    `update app.role_brains
        set current_version_id = $1::uuid,
            latest_approved_version_id = case when $3::text = 'approved'
              then $1::uuid else null end
      where id = $2::uuid`,
    [versionId, brainId, brain],
  );
  return Object.freeze({ companyId, roleId, roleTitle });
}

/** A Company with a Company Brain, and a second Company without one. */
export async function createAutonomousSourcingFixture(
  memberId: string,
  namePrefix?: string,
): Promise<AutonomousSourcingFixture> {
  return withMigrator(async (owner) => {
    const company = await insertCompany(owner, memberId, true, namePrefix);
    const bare = await insertCompany(owner, memberId, false, namePrefix);
    return Object.freeze({
      companyId: company.companyId,
      companyName: company.companyName,
      draftRole: await insertRole(
        owner,
        memberId,
        company.companyId,
        "Draft Role",
        "draft",
        "approved",
      ),
      noCompanyBrainRole: await insertRole(
        owner,
        memberId,
        bare.companyId,
        "No Company Brain Role",
        "active",
        "approved",
      ),
      pausedRole: await insertRole(
        owner,
        memberId,
        company.companyId,
        "Paused Role",
        "paused",
        "approved",
      ),
      readyRole: await insertRole(
        owner,
        memberId,
        company.companyId,
        "Ready Role",
        "active",
        "approved",
      ),
      unapprovedRole: await insertRole(
        owner,
        memberId,
        company.companyId,
        "Unapproved Brain Role",
        "active",
        "unapproved",
      ),
    });
  });
}

/**
 * The Roles a seniority band story needs: one active Role whose approved Role Brain has no
 * band and one that has a band, in a single Company with a Company Brain. The Role Brains
 * record complete coverage, so the Role page can open them.
 */
export async function createSeniorityBandFixture(
  memberId: string,
  namePrefix?: string,
): Promise<
  Readonly<{
    noBandRole: AutonomousSourcingRole;
    readyRole: AutonomousSourcingRole;
  }>
> {
  return withMigrator(async (owner) => {
    const company = await insertCompany(owner, memberId, true, namePrefix);
    return Object.freeze({
      noBandRole: await insertRole(
        owner,
        memberId,
        company.companyId,
        "No Band Role",
        "active",
        "approved",
        "none",
      ),
      readyRole: await insertRole(
        owner,
        memberId,
        company.companyId,
        "Ready Role",
        "active",
        "approved",
      ),
    });
  });
}

/**
 * A queued company the market group added to a Role's list, with the one market source the
 * claim writes for it: the industries the company shares with the Role's companies. Written
 * directly, as the other rows of the list are, so a browser story can read the reason a Member
 * sees without a market company, a signal or a cycle behind it.
 */
export async function insertMarketTarget(
  roleId: string,
  target: Readonly<{ domain: string | null; name: string; reason: string }>,
): Promise<void> {
  await withMigrator(async (owner) => {
    const targetId = randomUUID();
    await owner.query(
      `insert into app.autonomous_sourcing_target_companies (
         id, role_id, provider, provider_company_id, name, domain, source_group, status
       ) values ($1::uuid, $2::uuid, 'exa', $3::text, $4::text, $5::text, 'market', 'queued')`,
      [targetId, roleId, `e2e-market-${targetId}`, target.name, target.domain],
    );
    await seedTargetStageFacts(owner, `e2e-market-${targetId}`);
    await owner.query(
      `insert into app.autonomous_sourcing_target_company_sources (
         role_id, target_company_id, source_group, reason, ordinal
       ) values ($1::uuid, $2::uuid, 'market', $3::text, 1)`,
      [roleId, targetId, target.reason],
    );
  });
}

/** The Role Brain stays current but is no longer the approved version. */
export async function withdrawRoleBrainApproval(roleId: string): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `update app.role_brains set latest_approved_version_id = null where role_id = $1::uuid`,
      [roleId],
    );
  });
}

/**
 * The Role Brain moves on to a version with no band that is current and approved, as an
 * approved edit that cleared the band would leave it. Versions are immutable, so the old
 * version stays and the Role Brain points at a new one.
 */
export async function replaceRoleBrainWithBandlessVersion(
  roleId: string,
  memberId: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    const versionId = randomUUID();
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) select $1::uuid, brain.id, 2, 'human_edit'::app.brain_version_source, 1,
           'autonomous-sourcing-fixture-bandless', '{}'::jsonb, $3::uuid
         from app.role_brains as brain where brain.role_id = $2::uuid`,
      [versionId, roleId, memberId],
    );
    await owner.query(
      `update app.role_brains
          set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
        where role_id = $2::uuid`,
      [versionId, roleId],
    );
  });
}

export async function archiveRole(roleId: string): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `update app.roles
          set status = 'archived'::app.role_status, archived_at = pg_catalog.now()
        where id = $1::uuid`,
      [roleId],
    );
  });
}

/**
 * Moves a Role to the Role personas mode the way the door does, as the table owner: the settings row
 * is created switched off when the Role never had one. The guard allows only this one move.
 */
export async function moveRoleToRolePersonas(
  roleId: string,
  memberId: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `insert into app.autonomous_sourcing_settings
          (role_id, enabled, enabled_changed_by_member_id, enabled_changed_at, persona_mode, lock_version)
        values ($1::uuid, false, $2::uuid, pg_catalog.now(), 'role_personas', 1)
        on conflict (role_id) do update
          set persona_mode = 'role_personas',
              lock_version = app.autonomous_sourcing_settings.lock_version + 1`,
      [roleId, memberId],
    );
  });
}

/** The Company Brain row stays; it just has no current version. */
export async function clearCompanyBrainVersion(
  companyId: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `update app.company_brains set current_version_id = null where company_id = $1::uuid`,
      [companyId],
    );
  });
}

/** What the switch door stored for a Role, read from the tables. */
export async function readAutonomousSourcingEvidence(
  roleId: string,
): Promise<AutonomousSourcingEvidence> {
  return withMigrator(async (owner) => {
    const settings = await owner.query<{
      enabled: boolean;
      lock_version: string;
    }>(
      `select enabled, lock_version::text as lock_version
         from app.autonomous_sourcing_settings where role_id = $1::uuid`,
      [roleId],
    );
    const audit = await owner.query<{ action: string }>(
      `select action from app.audit_events
        where resource_type = 'role' and resource_id = $1::uuid
          and action like 'autonomous_sourcing.%'
        order by occurred_at, recorded_at`,
      [roleId],
    );
    const idempotency = await owner.query<{ count: string }>(
      `select count(*)::text as count from app.idempotency_records
        where scope = $1::text`,
      [`autonomous_sourcing.set:${roleId}`],
    );
    const outbox = await owner.query<{ count: string }>(
      `select count(*)::text as count from app.outbox_events
        where aggregate_id = $1::uuid`,
      [roleId],
    );
    const stored = settings.rows[0];
    return Object.freeze({
      auditActions: Object.freeze(audit.rows.map((row) => row.action)),
      enabled: stored === undefined ? null : stored.enabled,
      idempotencyRecords: Number(idempotency.rows[0]?.count ?? "0"),
      lockVersion: stored === undefined ? null : Number(stored.lock_version),
      outboxEvents: Number(outbox.rows[0]?.count ?? "0"),
    });
  });
}
