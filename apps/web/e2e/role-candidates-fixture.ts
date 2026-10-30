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

export type RoleCandidateSeed = Readonly<{
  /** Minutes since the current state began; smaller sorts first. */
  ageMinutes: number;
  company?: string | null;
  /** The person's saved headline. */
  headline?: string | null;
  linkedinOnly?: boolean;
  /** The state whose change the synthetic Member made; every other change is
   * the system's. */
  memberMovedTo?: FixtureCandidateState;
  name: string;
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
             current_profile_snapshot_id, surfaced_at
           )
           values ($1::uuid, $2::uuid, $3::uuid,
             $4::app.candidate_pipeline_state, $5::uuid,
             $6::smallint, $7::numeric, $8::uuid,
             now() - $9::integer * interval '1 minute'
               - $10::integer * interval '1 hour')`,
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
        candidates.map(({ candidacyId, name, state }) =>
          Object.freeze({ candidacyId, name, state }),
        ),
      ),
      roleId: role.roleId,
      roleTitle: role.roleTitle,
    });
  });
}
