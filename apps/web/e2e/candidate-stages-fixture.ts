import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";

/**
 * PRO-349. A Role with one candidate who has been introduced, written as the
 * state history the product would have produced: surfaced through
 * client_approved, then introduced. The introduction has no door a browser
 * test can call without Slack, so this fixture writes the events directly as
 * the migrator, the way `roles-dashboard-fixture.ts` writes candidate history.
 * `supabase/tests/190_record_candidate_stage.test.sql` seeds the same rows.
 *
 * The stages and outcomes themselves are never written here: the spec records
 * them through the product control. A test that starts later in the walk asks
 * for a resting state, and its history then runs through the earlier stages.
 */

const fixtureFailureMessage =
  "Synthetic candidate stages fixture setup failed.";

export type CandidateStagesFixture = Readonly<{
  candidacyId: string;
  candidateName: string;
  roleId: string;
  roleTitle: string;
}>;

const introducedHistory = [
  "surfaced",
  "cpl_approved",
  "published",
  "replied",
  "submitted",
  "client_approved",
  "introduced",
] as const;
const postIntroductionStages = ["scheduled", "interviewing", "offer"] as const;

export type CandidateStagesRestingState =
  "introduced" | (typeof postIntroductionStages)[number];

function historyThrough(restingState: CandidateStagesRestingState) {
  const stages =
    restingState === "introduced"
      ? []
      : postIntroductionStages.slice(
          0,
          postIntroductionStages.indexOf(restingState) + 1,
        );
  return [...introducedHistory, ...stages];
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

export async function createCandidateStagesFixture(
  memberId: string,
  restingState: CandidateStagesRestingState = "introduced",
): Promise<CandidateStagesFixture> {
  const history = historyThrough(restingState);
  const role = await createStoredRoleFixture(memberId);
  const suffix = randomUUID().slice(0, 8);
  const candidateName = `Ada Stage ${suffix}`;
  const personId = randomUUID();
  const candidacyId = randomUUID();
  const eventIds = history.map(() => randomUUID());

  return withOwnerClient(
    "provena_e2e_candidate_stages_fixture",
    async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set constraints all deferred");
        await owner.query("set local role provena_migrator");
        const company = await owner.query<{ companyId: string }>(
          `select company_id as "companyId" from app.roles where id = $1::uuid`,
          [role.roleId],
        );
        const companyId = company.rows[0]?.companyId;
        if (companyId === undefined) throw new Error(fixtureFailureMessage);
        await owner.query(
          "insert into app.people (id, full_name) values ($1::uuid, $2::text)",
          [personId, candidateName],
        );
        await owner.query(
          `insert into app.candidacies (
           id, role_id, person_id, current_pipeline_state,
           current_state_event_id, surfaced_at
         )
         values ($1::uuid, $2::uuid, $3::uuid,
           $5::app.candidate_pipeline_state, $4::uuid,
           now() - interval '3 days')`,
          [candidacyId, role.roleId, personId, eventIds.at(-1), restingState],
        );
        for (const [index, state] of history.entries()) {
          await owner.query(
            `insert into app.candidate_state_events (
             id, candidacy_id, sequence_number, role_id, company_id,
             from_state, to_state, actor_kind, source_type, occurred_at
           )
           values ($1::uuid, $2::uuid, $3::integer, $4::uuid, $5::uuid,
             $6::app.candidate_pipeline_state, $7::app.candidate_pipeline_state,
             'system', 'candidate-stages-e2e',
             now() - interval '3 days' + $3::integer * interval '1 hour')`,
            [
              eventIds[index],
              candidacyId,
              index + 1,
              role.roleId,
              companyId,
              index === 0 ? null : history[index - 1],
              state,
            ],
          );
        }
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw new Error(
          `${fixtureFailureMessage}${error instanceof Error ? ` ${error.message}` : ""}`,
          { cause: error },
        );
      }
      return Object.freeze({
        candidacyId,
        candidateName,
        roleId: role.roleId,
        roleTitle: role.roleTitle,
      });
    },
  );
}

export type CandidateStageFootprint = Readonly<{
  auditActions: readonly string[];
  currentState: string;
  lockVersion: string;
  stageEvents: readonly Readonly<{
    actorKind: string;
    reason: string | null;
    sourceType: string;
    toState: string;
  }>[];
  states: readonly string[];
}>;

/** What the stage commands stored for one candidacy, read from the tables. */
export async function readCandidateStageFootprint(
  candidacyId: string,
): Promise<CandidateStageFootprint> {
  return withOwnerClient(
    "provena_e2e_candidate_stages_footprint",
    async (owner) => {
      const result = await owner.query<{
        auditActions: string[];
        currentState: string;
        lockVersion: string;
        stageEvents: CandidateStageFootprint["stageEvents"];
        states: string[];
      }>(
        `select
         candidacy.current_pipeline_state::text as "currentState",
         candidacy.lock_version::text as "lockVersion",
         (select coalesce(array_agg(event_row.to_state::text
            order by event_row.sequence_number), '{}')
            from app.candidate_state_events as event_row
           where event_row.candidacy_id = candidacy.id) as states,
         (select coalesce(jsonb_agg(jsonb_build_object(
            'actorKind', event_row.actor_kind,
            'reason', event_row.reason,
            'sourceType', event_row.source_type,
            'toState', event_row.to_state) order by event_row.sequence_number),
            '[]'::jsonb)
            from app.candidate_state_events as event_row
           where event_row.candidacy_id = candidacy.id
             and event_row.source_type = 'stage_update') as "stageEvents",
         (select coalesce(array_agg(audit_row.action
            order by audit_row.occurred_at, audit_row.id), '{}')
            from app.audit_events as audit_row
           where audit_row.resource_type = 'candidacy'
             and audit_row.resource_id = candidacy.id) as "auditActions"
       from app.candidacies as candidacy
       where candidacy.id = $1::uuid`,
        [candidacyId],
      );
      const row = result.rows[0];
      if (row === undefined) throw new Error(fixtureFailureMessage);
      return Object.freeze(row);
    },
  );
}
