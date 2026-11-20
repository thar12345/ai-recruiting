import { createHash, randomUUID } from "node:crypto";

import { sourcingProfileV4Schema } from "@provena/contracts";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { createStoredRoleFixture } from "./roles-dashboard-fixture";

/**
 * PRO-468. A Role with candidacies at chosen pipeline states, written as the
 * state history the product would have produced. Like
 * `candidate-stages-fixture.ts`, the events are written directly as the
 * migrator: the doors that normally move a candidacy need sourcing, a
 * provider or Slack. `supabase/tests/226_load_role_candidates.test.sql` seeds
 * the same shape.
 *
 * Each candidacy's current state began `ageMinutes` ago, so a spec fixes the
 * order the tab shows (newest change first) without reading the clock.
 *
 * PRO-469. A seed may carry a saved v4 profile, pinned on the candidacy the way
 * a sourcing run pins it, and name the state whose change the synthetic Member
 * made. `supabase/tests/231_load_role_candidate_detail.test.sql` seeds the same
 * shape.
 *
 * PRO-483. A seed may name the chat that found it: its own chat (strategy), a
 * completed sourcing run of that chat and the result row that holds the
 * candidacy. `supabase/tests/243_role_candidates_found_by.test.sql` seeds the
 * same shape.
 */

const fixtureFailureMessage = "Synthetic Role candidates fixture setup failed.";

/** The note every Member-made or rejecting change carries; the detail read
 * must never return it. */
export const SYNTHETIC_REASON = "Synthetic fixture reason";

export type FixtureCandidateState =
  | "client_approved"
  | "client_passed"
  | "cpl_approved"
  | "cpl_rejected"
  | "hired"
  | "in_sequence"
  | "interviewing"
  | "introduced"
  | "offer"
  | "offer_declined"
  | "published"
  | "rejected_by_client"
  | "replied"
  | "scheduled"
  | "submitted"
  | "surfaced";

type PartialDate = Readonly<{
  precision: "day" | "month" | "year";
  value: string;
}>;

type ProfileEmployment = Readonly<{
  employerDomain?: string | null;
  employerName: string;
  endDate?: PartialDate | null;
  startDate?: PartialDate | null;
  title: string;
}>;

/** The saved profile a candidacy's detail draws, as the v4 profile stores it. */
export type RoleCandidateProfileSeed = Readonly<{
  employment?: Readonly<{
    current?: readonly ProfileEmployment[];
    past?: readonly ProfileEmployment[];
  }>;
  linkedinUrl?: string | null;
  location?: string | null;
  schools?: readonly Readonly<{
    degree?: string | null;
    endDate?: PartialDate | null;
    location?: string | null;
    name: string;
    startDate?: PartialDate | null;
  }>[];
}>;

/** The chat that found a candidacy; none for a candidacy no search holds. */
export type RoleCandidateFoundBySeed = Readonly<{
  /** The run's source; a search by default. */
  source?: "candidate_csv" | "crust_search" | "linkedin_url_import";
  /** The chat's title; null while it is untitled. */
  title: string | null;
}>;

export type RoleCandidateSeed = Readonly<{
  /** Minutes since the current state began; smaller sorts first. */
  ageMinutes: number;
  company?: string | null;
  /** The chat that found the candidacy; none when omitted. */
  foundBy?: RoleCandidateFoundBySeed;
  /** The person's saved headline. */
  headline?: string | null;
  linkedinOnly?: boolean;
  /** The state whose change the synthetic Member made; every other change is
   * the system's. */
  memberMovedTo?: FixtureCandidateState;
  name: string;
  /** Stored as the candidacy's origin; the default sourcing origin when omitted. */
  origin?: "autonomous_sourcing";
  /** A saved profile pinned on the candidacy; none when omitted. */
  profile?: RoleCandidateProfileSeed;
  score?: number | null;
  state: FixtureCandidateState;
  tier?: 1 | 2 | 3 | null;
  title?: string | null;
}>;

export type RoleCandidatesFixture = Readonly<{
  candidates: readonly Readonly<{
    candidacyId: string;
    name: string;
    state: FixtureCandidateState;
    /** The chat (strategy) that found the candidacy; null when none did. */
    threadId: string | null;
  }>[];
  roleId: string;
  roleTitle: string;
}>;

const mainPath = [
  "surfaced",
  "cpl_approved",
  "published",
  "in_sequence",
  "replied",
  "submitted",
  "client_approved",
  "introduced",
  "scheduled",
  "interviewing",
  "offer",
] as const satisfies readonly FixtureCandidateState[];

function pathPrefix(
  through: (typeof mainPath)[number],
): FixtureCandidateState[] {
  return mainPath.slice(0, mainPath.indexOf(through) + 1);
}

/** The legal walk from surfaced to a state, as `candidatePipelineStates` allows. */
function historyTo(state: FixtureCandidateState): FixtureCandidateState[] {
  switch (state) {
    case "cpl_rejected":
      return ["surfaced", "cpl_rejected"];
    case "client_passed":
      return [...pathPrefix("submitted"), "client_passed"];
    case "hired":
    case "offer_declined":
    case "rejected_by_client":
      return [...pathPrefix("offer"), state];
    default:
      return pathPrefix(state);
  }
}

const reasonRequiredStates: ReadonlySet<FixtureCandidateState> = new Set([
  "client_passed",
  "cpl_rejected",
]);

function employmentEntry(entry: ProfileEmployment) {
  return {
    companyId: null,
    employerDomain: entry.employerDomain ?? null,
    employerName: entry.employerName,
    endDate: entry.endDate ?? null,
    startDate: entry.startDate ?? null,
    title: entry.title,
  };
}

function candidateProfileJson(
  seed: RoleCandidateSeed,
  profile: RoleCandidateProfileSeed,
): Record<string, unknown> {
  const current = (profile.employment?.current ?? []).map(employmentEntry);
  const past = (profile.employment?.past ?? []).map(employmentEntry);
  const schools = (profile.schools ?? []).map((school) => ({
    degree: school.degree ?? null,
    degreeTruncated: false,
    description: null,
    descriptionTruncated: false,
    endDate: school.endDate ?? null,
    location: school.location ?? null,
    locationTruncated: false,
    name: school.name,
    startDate: school.startDate ?? null,
  }));
  const evidence = (count: number) => ({
    invalidWithinLimitCount: 0,
    omittedByLimitCount: 0,
    receivedCount: count,
  });
  return sourcingProfileV4Schema.parse({
    collectionEvidence: {
      currentEmployment: evidence(current.length),
      employmentTruncated: false,
      pastEmployment: evidence(past.length),
      schools: evidence(schools.length),
    },
    currentCompanyName: seed.company ?? null,
    currentEmployment: current,
    currentTitle: seed.title ?? null,
    fullName: seed.name,
    headline: seed.headline ?? null,
    linkedinUrl: profile.linkedinUrl ?? null,
    location: profile.location ?? null,
    pastEmployment: past,
    photoUrl: null,
    schemaVersion: 4,
    schools,
  }) as Record<string, unknown>;
}

/** Candidates named `<prefix> 01`, `<prefix> 02`, and so on, newest first. */
export function bulkRoleCandidateSeeds(
  count: number,
  prefix: string,
): readonly RoleCandidateSeed[] {
  return Array.from({ length: count }, (_, index) => ({
    ageMinutes: index + 1,
    name: `${prefix} ${String(index + 1).padStart(2, "0")}`,
    state: "surfaced" as const,
  }));
}

const emptySignalScores = JSON.stringify({
  criteria: [],
  facts: {
    tenure: { averageMonths: null, currentMonths: null, employers: 0 },
    trajectory: { label: "unknown", promotions: 0, spanMonths: null },
  },
  judgementPending: 0,
  schemaVersion: 1,
});

/**
 * One chat for each candidate that names one: the strategy and its version, a
 * completed run (an import for a LinkedIn or CSV source) and the eligible
 * result row that holds the candidacy. Runs are numbered in seed order, so the
 * earlier seed is the earlier run. The Role needs an approved Role Brain
 * version, which the stored Role does not have.
 */
async function insertFoundByRuns(
  owner: Client,
  input: Readonly<{
    candidates: readonly Readonly<{
      candidacyId: string;
      personId: string;
      seed: RoleCandidateSeed;
      threadId: string | null;
    }>[];
    companyId: string;
    memberId: string;
    roleId: string;
  }>,
): Promise<void> {
  const brain = await owner.query<{ brainId: string }>(
    `select id as "brainId" from app.role_brains where role_id = $1::uuid`,
    [input.roleId],
  );
  const brainId = brain.rows[0]?.brainId;
  if (brainId === undefined) throw new Error(fixtureFailureMessage);
  const brainVersionId = randomUUID();
  await owner.query(
    `insert into app.role_brain_versions (
       id, role_brain_id, version_number, source, schema_version,
       content_checksum, section_coverage_json, created_by_member_id
     )
     values ($1::uuid, $2::uuid, 1, 'human_edit'::app.brain_version_source, 1,
       $3::text, '{}'::jsonb, $4::uuid)`,
    [brainVersionId, brainId, randomUUID(), input.memberId],
  );
  await owner.query(
    `update app.role_brains
     set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
     where id = $2::uuid`,
    [brainVersionId, brainId],
  );

  for (const [index, candidate] of input.candidates.entries()) {
    const { foundBy } = candidate.seed;
    if (foundBy === undefined || candidate.threadId === null) continue;
    const source = foundBy.source ?? "crust_search";
    const number = index + 1;
    const versionId = randomUUID();
    const runId = randomUUID();
    const jobId = randomUUID();
    const correlationId = randomUUID();
    const importId = source === "crust_search" ? null : randomUUID();
    await owner.query(
      `insert into app.strategies (id, role_id, thread_number, title)
       values ($1::uuid, $2::uuid, $3::integer, $4::text)`,
      [candidate.threadId, input.roleId, number, foundBy.title],
    );
    await owner.query(
      `insert into app.strategy_versions (
         id, strategy_id, version_number, source, role_brain_version_id,
         filters_json, filters_display_text, criteria_display_text,
         change_reason, created_by_member_id
       )
       values ($1::uuid, $2::uuid, 1, 'human_edit'::app.strategy_version_source,
         $3::uuid, '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
         'No filters', 'No ranking criteria', 'Synthetic fixture.', $4::uuid)`,
      [versionId, candidate.threadId, brainVersionId, input.memberId],
    );
    if (importId !== null) {
      await owner.query(
        `insert into app.imports (
           id, type, company_id, role_id, status, row_count,
           created_by_member_id, completed_at
         )
         values ($1::uuid, $2::text, $3::uuid, $4::uuid, 'succeeded', 0,
           $5::uuid, now())`,
        [
          importId,
          source === "candidate_csv" ? "candidate_csv" : "linkedin_urls",
          input.companyId,
          input.roleId,
          input.memberId,
        ],
      );
    }
    await owner.query(
      `insert into app.job_runs (
         id, job_type, workload_lane, subject_type, subject_id, status,
         attempt_number, idempotency_key, input_json, correlation_id, completed_at
       )
       values ($1::uuid, 'execute-sourcing-run-v1', 'bulk', 'sourcing_run',
         $2::uuid, 'succeeded'::app.work_status, 1, $1::text, '{}'::jsonb,
         $3::uuid, now())`,
      [jobId, runId, correlationId],
    );
    await owner.query(
      `insert into app.sourcing_runs (
         id, role_id, strategy_id, run_number, source, source_import_id,
         strategy_version_id, role_brain_version_id, requested_batch_size,
         status, requested_by_member_id, job_run_id, correlation_id, completed_at
       )
       values ($1::uuid, $2::uuid, $3::uuid, $4::integer,
         $5::app.run_source, $6::uuid, $7::uuid, $8::uuid, 100,
         'completed'::app.run_status, $9::uuid, $10::uuid, $11::uuid, now())`,
      [
        runId,
        input.roleId,
        candidate.threadId,
        number,
        source,
        importId,
        versionId,
        brainVersionId,
        input.memberId,
        jobId,
        correlationId,
      ],
    );
    const snapshotId = randomUUID();
    await owner.query(
      `insert into app.person_profile_snapshots (
         id, person_id, profile_schema_version, full_name, profile_json,
         content_checksum, observed_at
       )
       values ($1::uuid, $2::uuid, 2, $3::text, '{"schemaVersion":2}'::jsonb,
         $4::text, now())`,
      [snapshotId, candidate.personId, candidate.seed.name, randomUUID()],
    );
    await owner.query(
      `insert into app.sourcing_run_results (
         sourcing_run_id, role_id, strategy_version_id, person_id, candidacy_id,
         profile_snapshot_id, provider_rank, signal_scores_json, is_net_new,
         eligibility, review_disposition
       )
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 1,
         $7::jsonb, true, 'eligible', 'pending')`,
      [
        runId,
        input.roleId,
        versionId,
        candidate.personId,
        candidate.candidacyId,
        snapshotId,
        emptySignalScores,
      ],
    );
  }
}

async function withOwnerClient<T>(
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: "provena_e2e_role_candidates_fixture",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function createRoleCandidatesFixture(
  memberId: string,
  seeds: readonly RoleCandidateSeed[],
): Promise<RoleCandidatesFixture> {
  const role = await createStoredRoleFixture(memberId);
  const candidates = seeds.map((seed) => ({
    candidacyId: randomUUID(),
    name: seed.name,
    personId: randomUUID(),
    seed,
    state: seed.state,
    threadId: seed.foundBy === undefined ? null : randomUUID(),
  }));

  return withOwnerClient(async (owner) => {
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

      for (const candidate of candidates) {
        const { seed } = candidate;
        const history = historyTo(seed.state);
        const eventIds = history.map(() => randomUUID());
        await owner.query(
          `insert into app.people (
             id, full_name, current_headline, current_title, current_company_name
           )
           values ($1::uuid, $2::text, $3::text, $4::text, $5::text)`,
          [
            candidate.personId,
            seed.name,
            seed.headline ?? null,
            seed.title ?? null,
            seed.company ?? null,
          ],
        );
        let snapshotId: string | null = null;
        if (seed.profile !== undefined) {
          snapshotId = randomUUID();
          const profileJson = candidateProfileJson(seed, seed.profile);
          await owner.query(
            `insert into app.person_profile_snapshots (
               id, person_id, profile_schema_version, full_name,
               profile_json, content_checksum, observed_at
             )
             values ($1::uuid, $2::uuid, 4, $3::text, $4::jsonb, $5::text, now())`,
            [
              snapshotId,
              candidate.personId,
              seed.name,
              JSON.stringify(profileJson),
              createHash("sha256")
                .update(JSON.stringify(profileJson))
                .digest("hex"),
            ],
          );
        }
        await owner.query(
          `insert into app.candidacies (
             id, role_id, person_id, current_pipeline_state,
             current_state_event_id, current_tier, current_score,
             current_profile_snapshot_id, surfaced_at, origin
           )
           values ($1::uuid, $2::uuid, $3::uuid,
             $4::app.candidate_pipeline_state, $5::uuid,
             $6::smallint, $7::numeric, $8::uuid,
             now() - $9::integer * interval '1 minute'
               - $10::integer * interval '1 hour', $11::text)`,
          [
            candidate.candidacyId,
            role.roleId,
            candidate.personId,
            seed.state,
            eventIds.at(-1),
            seed.tier ?? null,
            seed.score ?? null,
            snapshotId,
            seed.ageMinutes,
            history.length,
            seed.origin ?? "sourcing",
          ],
        );
        for (const [index, state] of history.entries()) {
          const byMember = seed.memberMovedTo === state;
          await owner.query(
            `insert into app.candidate_state_events (
               id, candidacy_id, sequence_number, role_id, company_id,
               from_state, to_state, actor_kind, actor_member_id,
               source_type, reason, occurred_at
             )
             values ($1::uuid, $2::uuid, $3::integer, $4::uuid, $5::uuid,
               $6::app.candidate_pipeline_state, $7::app.candidate_pipeline_state,
               $8::app.actor_kind, $9::uuid, 'role-candidates-e2e', $10::text,
               now() - $11::integer * interval '1 minute'
                 - $12::integer * interval '1 hour')`,
            [
              eventIds[index],
              candidate.candidacyId,
              index + 1,
              role.roleId,
              companyId,
              index === 0 ? null : history[index - 1],
              state,
              byMember ? "member" : "system",
              byMember ? memberId : null,
              byMember || reasonRequiredStates.has(state)
                ? SYNTHETIC_REASON
                : null,
              seed.ageMinutes,
              history.length - 1 - index,
            ],
          );
        }
      }

      const found = candidates.filter(({ seed }) => seed.foundBy !== undefined);
      if (found.length > 0) {
        await insertFoundByRuns(owner, {
          candidates: found,
          companyId,
          memberId,
          roleId: role.roleId,
        });
      }

      const linkedinOnly = candidates.filter(
        ({ seed }) => seed.linkedinOnly === true,
      );
      if (linkedinOnly.length > 0) {
        const campaignId = randomUUID();
        const versionId = randomUUID();
        const batchId = randomUUID();
        await owner.query(
          `insert into app.campaigns (id, company_id, role_id, status, created_by_member_id)
           values ($1::uuid, $2::uuid, $3::uuid, 'draft', $4::uuid)`,
          [campaignId, companyId, role.roleId, memberId],
        );
        await owner.query(
          `insert into app.campaign_versions (
             id, campaign_id, company_id, version_number, schema_version,
             created_by_member_id, origin, content_hash
           )
           values ($1::uuid, $2::uuid, $3::uuid, 1, 1, $4::uuid, 'cpl_edited',
             private.campaign_sequence_content_hash('[]'::jsonb))`,
          [versionId, campaignId, companyId, memberId],
        );
        await owner.query(
          `insert into app.campaign_publication_batches (
             id, campaign_id, campaign_version_id, published_by_member_id,
             idempotency_key, confirmed_at, request_hash
           )
           values ($1::uuid, $2::uuid, $3::uuid, $4::uuid,
             $5::text, now(), private.campaign_publication_request_hash($6::uuid[]))`,
          [
            batchId,
            campaignId,
            versionId,
            memberId,
            `role-candidates-e2e-${batchId}`,
            linkedinOnly.map(({ candidacyId }) => candidacyId),
          ],
        );
        for (const candidate of linkedinOnly) {
          await owner.query(
            `insert into app.campaign_memberships (
               id, campaign_id, campaign_version_id, publication_batch_id,
               candidacy_id, role_id, person_id, status, linkedin_only_at, published_at
             )
             values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
               $7::uuid, 'linkedin_only', now(), now())`,
            [
              randomUUID(),
              campaignId,
              versionId,
              batchId,
              candidate.candidacyId,
              role.roleId,
              candidate.personId,
            ],
          );
        }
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
      candidates: Object.freeze(
        candidates.map(({ candidacyId, name, state, threadId }) =>
          Object.freeze({ candidacyId, name, state, threadId }),
        ),
      ),
      roleId: role.roleId,
      roleTitle: role.roleTitle,
    });
  });
}
