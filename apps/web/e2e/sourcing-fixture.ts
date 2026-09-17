import { randomUUID } from "node:crypto";

import { Client } from "pg";
import type { RoleBrainCoverage, RoleBrainSection } from "@provena/domain";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";

/**
 * PRO-252 (F2). A Role with an approved Role Brain and a stored sourcing
 * strategy, written directly against PostgreSQL: nothing yet creates a
 * strategy root, so a browser fixture that needs one writes it the way
 * `outreach-fixture.ts` writes sequence rows for the slice it does not own.
 *
 * `createStoredRoleFixture` already gives an active Company and Role with an
 * unapproved Role Brain root; this file only adds what F2 owns -- the
 * approval and the strategy itself.
 */

const fixtureFailureMessage = "Synthetic sourcing fixture setup failed.";

function fail(cause: unknown): never {
  throw new Error(fixtureFailureMessage, { cause });
}

async function withOwnerClient<T>(
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

// Every Role Overview panel that reads Brain coverage needs every section
// named, even when this fixture supplies no Brain content.
const emptyRoleBrainCoverage = Object.freeze({
  anti_pattern: "not_covered",
  location_rule: "not_covered",
  must_have: "not_covered",
  nice_to_have: "not_covered",
  salary_band: "not_covered",
  selling_point: "not_covered",
  seniority: "not_covered",
  target_background: "not_covered",
  target_company: "not_covered",
} satisfies Readonly<Record<RoleBrainSection, RoleBrainCoverage>>);

async function ensureApprovedRoleBrain(
  owner: Client,
  roleId: string,
  memberId: string,
): Promise<string> {
  const existing = await owner.query<{ versionId: string | null }>(
    `select brain_row.latest_approved_version_id as "versionId"
     from app.role_brains as brain_row
     where brain_row.role_id = $1::uuid`,
    [roleId],
  );
  const found = existing.rows[0]?.versionId;
  if (found !== undefined && found !== null) return found;

  const versionId = randomUUID();
  await owner.query(
    `insert into app.role_brain_versions (
       id, role_brain_id, version_number, source, schema_version,
       content_checksum, section_coverage_json, created_by_member_id
     )
     select
       $1::uuid, brain_row.id,
       coalesce(
         (
           select max(version_row.version_number) + 1
           from app.role_brain_versions as version_row
           where version_row.role_brain_id = brain_row.id
         ),
         1
       ),
       'human_edit'::app.brain_version_source, 1,
       'sourcing-fixture-checksum', $4::jsonb, $3::uuid
     from app.role_brains as brain_row
     where brain_row.role_id = $2::uuid`,
    [versionId, roleId, memberId, JSON.stringify(emptyRoleBrainCoverage)],
  );
  await owner.query(
    `update app.role_brains
     set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
     where role_id = $2::uuid`,
    [versionId, roleId],
  );
  return versionId;
}

export type SourcingFixture = Readonly<{
  companyName: string;
  companySlug: string;
  memberId: string;
  roleId: string;
  roleTitle: string;
}>;

/** An active Role with an approved Role Brain and no strategy yet. */
export async function createSourcingFixture(
  memberId: string,
): Promise<SourcingFixture> {
  const role = await createStoredRoleFixture(memberId);
  await withOwnerClient("provena_e2e_sourcing_brain_approve", async (owner) => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      await ensureApprovedRoleBrain(owner, role.roleId, memberId);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  });
  return Object.freeze({ ...role, memberId });
}

/**
 * The Role's stored strategy, standing in for F3's future agent turn: nothing
 * yet creates a strategy root, so the fixture writes it directly. `spec` is
 * the closed `SourcingSearchSpec` shape as plain JSON; the fixture does not
 * import the contracts package so it stays a browser-side dependency edge
 * rather than reaching into product code.
 */
export async function seedSourcingStrategy(
  roleId: string,
  memberId: string,
  spec: unknown,
  filtersDisplayText: string,
  criteriaDisplayText: string,
): Promise<Readonly<{ strategyId: string; versionId: string }>> {
  return withOwnerClient(
    "provena_e2e_sourcing_strategy_seed",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const brain = await owner.query<{ versionId: string | null }>(
          `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
          [roleId],
        );
        const roleBrainVersionId = brain.rows[0]?.versionId;
        if (roleBrainVersionId === undefined || roleBrainVersionId === null) {
          fail(
            new Error("Role Brain must be approved before seeding a strategy"),
          );
        }

        const strategyId = randomUUID();
        const versionId = randomUUID();
        // `current_version_id` starts null because `strategy_versions_strategy_id_fkey`
        // is not deferrable: the version row needs its parent strategy to exist first.
        await owner.query(
          `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
          [strategyId, roleId],
        );
        await owner.query(
          `insert into app.strategy_versions (
           id, strategy_id, version_number, source, role_brain_version_id,
           filters_json, filters_display_text, criteria_display_text
         ) values (
           $1::uuid, $2::uuid, 1, 'brain_generated'::app.strategy_version_source,
           $3::uuid, $4::jsonb, $5::text, $6::text
         )`,
          [
            versionId,
            strategyId,
            roleBrainVersionId,
            JSON.stringify(spec),
            filtersDisplayText,
            criteriaDisplayText,
          ],
        );
        await owner.query(
          `update app.strategies set current_version_id = $1::uuid where id = $2::uuid`,
          [versionId, strategyId],
        );
        await owner.query("commit");
        return Object.freeze({ strategyId, versionId });
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}

/**
 * Append a version behind the Member's back, the way another browser tab's
 * save would: locks the root, writes directly into `app.strategy_versions`
 * bypassing `save_sourcing_strategy_edit`, and repoints the current pointer
 * and lock version -- exactly what provokes the tab's own save into a
 * conflict.
 */
export async function appendConcurrentStrategyVersion(
  roleId: string,
  memberId: string,
  spec: unknown,
  filtersDisplayText: string,
  criteriaDisplayText: string,
  changeReason: string,
): Promise<void> {
  return withOwnerClient(
    "provena_e2e_sourcing_concurrent_edit",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const strategy = await owner.query<{
          currentVersionId: string;
          id: string;
        }>(
          `select id, current_version_id as "currentVersionId"
         from app.strategies where role_id = $1::uuid for update`,
          [roleId],
        );
        const strategyRow = strategy.rows[0];
        if (strategyRow === undefined) {
          fail(new Error("No strategy root to race a concurrent edit against"));
        }

        const brain = await owner.query<{ versionId: string | null }>(
          `select current_version_id as "versionId"
         from app.role_brains where role_id = $1::uuid`,
          [roleId],
        );
        const roleBrainVersionId = brain.rows[0]?.versionId;

        const nextNumber = await owner.query<{ next: number }>(
          `select coalesce(max(version_number), 0) + 1 as next
         from app.strategy_versions where strategy_id = $1::uuid`,
          [strategyRow.id],
        );
        const versionId = randomUUID();
        await owner.query(
          `insert into app.strategy_versions (
           id, strategy_id, version_number, parent_version_id, source,
           role_brain_version_id, filters_json, filters_display_text,
           criteria_display_text, change_reason, created_by_member_id
         ) values (
           $1::uuid, $2::uuid, $3::int, $4::uuid, 'human_edit'::app.strategy_version_source,
           $5::uuid, $6::jsonb, $7::text, $8::text, $9::text, $10::uuid
         )`,
          [
            versionId,
            strategyRow.id,
            nextNumber.rows[0]!.next,
            strategyRow.currentVersionId,
            roleBrainVersionId,
            JSON.stringify(spec),
            filtersDisplayText,
            criteriaDisplayText,
            changeReason,
            memberId,
          ],
        );
        await owner.query(
          `update app.strategies
         set current_version_id = $1::uuid, lock_version = lock_version + 1
         where id = $2::uuid`,
          [versionId, strategyRow.id],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    },
  );
}
