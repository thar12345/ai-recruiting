import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
  loadTalentRoleBrief,
  type OutboxEventPublisherPort,
} from "@provena/application";
import {
  roleTargetRankingRequestedEventName,
  roleTargetSearchHintsSchema,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../../../scripts/local/workflow-runtime-diagnostics.js";
import { createOutboxDispatcher } from "../src/inngest/outbox-dispatcher.js";
import { createRankRoleTargetCompanies } from "../src/inngest/rank-role-target-companies.js";

const failureMessage =
  "The local role target ranking integration check failed.";

/** The seeded policy version the data-rule signals of the market tickets are written under. */
const dataRulePolicyVersionId = "a5000000-0000-4000-8000-000000000001";

interface RankingFixture {
  readonly authUserId: string;
  readonly brainId: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly excludedId: string;
  readonly feederOneId: string;
  readonly feederTwoId: string;
  readonly firstKey: string;
  readonly industryLabel: string;
  readonly industryOpenId: string;
  readonly industryQuietId: string;
  readonly marketClientId: string;
  readonly memberId: string;
  readonly namedByDomainId: string;
  readonly namedByNameId: string;
  readonly roleId: string;
  readonly secondKey: string;
  readonly strangerAuthUserId: string;
  readonly strangerMemberId: string;
  readonly studyId: string;
  readonly suffix: string;
  readonly versionId: string;
}

function fixture(): RankingFixture {
  const companyId = randomUUID();
  return Object.freeze({
    authUserId: randomUUID(),
    brainId: randomUUID(),
    companyId,
    correlationId: randomUUID(),
    excludedId: randomUUID(),
    feederOneId: randomUUID(),
    feederTwoId: randomUUID(),
    firstKey: `rt-int-first-${randomUUID()}`,
    industryLabel: `rt-industry-${companyId.slice(0, 8)}`,
    industryOpenId: randomUUID(),
    industryQuietId: randomUUID(),
    marketClientId: randomUUID(),
    memberId: randomUUID(),
    namedByDomainId: randomUUID(),
    namedByNameId: randomUUID(),
    roleId: randomUUID(),
    secondKey: `rt-int-second-${randomUUID()}`,
    strangerAuthUserId: randomUUID(),
    strangerMemberId: randomUUID(),
    studyId: randomUUID(),
    suffix: companyId.replaceAll("-", "").slice(0, 12),
    versionId: randomUUID(),
  });
}

const marketCompanyIds = (input: RankingFixture): readonly string[] => [
  input.excludedId,
  input.feederOneId,
  input.feederTwoId,
  input.industryOpenId,
  input.industryQuietId,
  input.marketClientId,
  input.namedByDomainId,
  input.namedByNameId,
];

const clientDomain = (input: RankingFixture) =>
  `client-${input.suffix}.example.invalid`;
const namedDomain = (input: RankingFixture) =>
  `named-${input.suffix}.example.invalid`;
const namedName = (input: RankingFixture) => `Namedbyname ${input.suffix}`;
const excludedName = (input: RankingFixture) =>
  `Excluded Works ${input.suffix}`;

async function insertMarketCompany(
  owner: Client,
  input: RankingFixture,
  company: Readonly<{
    id: string;
    name: string;
    domain: string;
    crustId: string | null;
    headcount: number;
    openness: number | null;
  }>,
): Promise<void> {
  await owner.query(
    `insert into app.market_companies (
       id, exa_company_id, name, domain, crust_company_id, crust_match_confidence,
       industries, latest_headcount, entry_reason, tracking_status, openness_score,
       openness_scored_on, openness_policy_version_id, openness_rule_version
     ) values (
       $1::uuid, $2::text, $3::text, $4::text, $5::text,
       case when $5::text is null then null else 1 end, array[$6::text],
       $7::integer, 'role_target', 'tracked', $8::integer,
       case when $8::integer is null then null
         else pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) end,
       case when $8::integer is null then null else $9::uuid end,
       case when $8::integer is null then null else 'market-signal-rules-v1' end
     )`,
    [
      company.id,
      `exa-rt-int-${company.id.replaceAll("-", "").slice(0, 20)}`,
      company.name,
      company.domain,
      company.crustId,
      input.industryLabel,
      company.headcount,
      company.openness,
      dataRulePolicyVersionId,
    ],
  );
}

async function insertFixture(
  owner: Client,
  input: RankingFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query(
      "insert into auth.users (id) values ($1::uuid), ($2::uuid)",
      [input.authUserId, input.strangerAuthUserId],
    );
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (id, auth_user_id, email, display_name, status)
       values
         ($1::uuid, $2::uuid, $3::text, 'Synthetic Ranking Member', 'active'),
         ($4::uuid, $5::uuid, $6::text, 'Synthetic Other Member', 'active')`,
      [
        input.memberId,
        input.authUserId,
        `rt-int-${input.suffix}@example.invalid`,
        input.strangerMemberId,
        input.strangerAuthUserId,
        `rt-int-other-${input.suffix}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, primary_domain, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Synthetic Ranking Client', $2::text, $3::text, 'active',
         'UTC', $4::uuid
       )`,
      [
        input.companyId,
        `rt-int-${input.suffix}`,
        clientDomain(input),
        input.memberId,
      ],
    );
    await owner.query(
      `insert into app.client_company_stages (
         company_id, headcount, growth_basis_points, latest_round,
         latest_round_on, funding_total_usd, source
       ) values ($1::uuid, 120, 18000, 'series_b', '2026-03-01', 40000000, 'provider')`,
      [input.companyId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, activated_at, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 'Account Executive', 'active', 'America/Toronto',
         pg_catalog.now(), $3::uuid
       )`,
      [input.roleId, input.companyId, input.memberId],
    );

    await owner.query(
      `insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)`,
      [input.brainId, input.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id,
         seniority_band_json
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1, $3::text, '{}'::jsonb, $4::uuid,
         '{"levelMin": "senior", "levelMax": "lead", "yearsMin": 5, "yearsMax": 12}'::jsonb
       )`,
      [
        input.versionId,
        input.brainId,
        `rt-int-${input.suffix}`,
        input.memberId,
      ],
    );
    await owner.query(
      `insert into app.role_brain_approvals (
         role_brain_version_id, approved_by_member_id, approved_at
       ) values ($1::uuid, $2::uuid, pg_catalog.transaction_timestamp())`,
      [input.versionId, input.memberId],
    );
    await owner.query(
      `update app.role_brains
       set latest_approved_version_id = $1::uuid, current_version_id = $1::uuid
       where id = $2::uuid`,
      [input.versionId, input.brainId],
    );
    const targets = [
      `https://www.${namedDomain(input)}/`,
      namedName(input).toUpperCase(),
      // A named target reaches the ranking exclusion counter. The industry scan filters it first.
      excludedName(input),
      `No Such Company ${input.suffix}`,
    ];
    for (const [ordinal, text] of targets.entries()) {
      await owner.query(
        `insert into app.role_brain_items (
           role_brain_version_id, stable_key, section, display_text, ordinal,
           origin_kind, created_by_member_id, evidence_exemption_reason
         ) values (
           $1::uuid, $2::text, 'target_company', $3::text, $4::integer,
           'human_authored', $5::uuid, 'Synthetic local integration evidence.'
         )`,
        [
          input.versionId,
          `target_company:${ordinal}`,
          text,
          ordinal,
          input.memberId,
        ],
      );
    }

    await insertMarketCompany(owner, input, {
      crustId: null,
      domain: clientDomain(input),
      headcount: 120,
      id: input.marketClientId,
      name: "Synthetic Ranking Client",
      openness: null,
    });
    await insertMarketCompany(owner, input, {
      crustId: null,
      domain: namedDomain(input),
      headcount: 60,
      id: input.namedByDomainId,
      name: `Namedbydomain ${input.suffix}`,
      openness: null,
    });
    await insertMarketCompany(owner, input, {
      crustId: null,
      domain: `byname-${input.suffix}.example.invalid`,
      headcount: 60,
      id: input.namedByNameId,
      name: namedName(input),
      openness: null,
    });
    await insertMarketCompany(owner, input, {
      crustId: `7${input.suffix.replace(/[a-f]/gu, "1").slice(0, 8)}1`,
      domain: `feeder-one-${input.suffix}.example.invalid`,
      headcount: 60,
      id: input.feederOneId,
      name: `Feederone ${input.suffix}`,
      openness: null,
    });
    await insertMarketCompany(owner, input, {
      crustId: `8${input.suffix.replace(/[a-f]/gu, "2").slice(0, 8)}2`,
      domain: `feeder-two-${input.suffix}.example.invalid`,
      headcount: 60,
      id: input.feederTwoId,
      name: `Feedertwo ${input.suffix}`,
      openness: null,
    });
    await insertMarketCompany(owner, input, {
      crustId: null,
      domain: `industry-open-${input.suffix}.example.invalid`,
      headcount: 60,
      id: input.industryOpenId,
      name: `Industryopen ${input.suffix}`,
      openness: 50,
    });
    await insertMarketCompany(owner, input, {
      crustId: null,
      domain: `industry-quiet-${input.suffix}.example.invalid`,
      headcount: 60,
      id: input.industryQuietId,
      name: `Industryquiet ${input.suffix}`,
      openness: null,
    });
    await insertMarketCompany(owner, input, {
      crustId: null,
      domain: `excluded-${input.suffix}.example.invalid`,
      headcount: 60,
      id: input.excludedId,
      name: excludedName(input),
      openness: 40,
    });
    await owner.query(
      `insert into app.market_signals (
         id, market_company_id, kind, function_key, origin, strength,
         occurred_on, last_confirmed_on, is_live, evidence_json, rule_version,
         policy_version_id, dedupe_key
       ) values (
         $1::uuid, $2::uuid, 'function_shrinking', 'sales', 'data_rule', 'medium',
         pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 3,
         pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 3,
         true,
         '{"anchorMonth": "2026-05-01", "companyBase": 400, "companyDeclineBp": 100,
           "companyNow": 396, "declineBp": 1786, "periodMonth": "2026-11-01",
           "teamBase": 84, "teamNow": 69}'::jsonb,
         'market-signal-rules-v1', $3::uuid, $4::text
       )`,
      [
        randomUUID(),
        input.industryOpenId,
        dataRulePolicyVersionId,
        `function_shrinking:sales:${input.suffix}`,
      ],
    );
    await owner.query(
      `insert into app.market_signals (
         id, market_company_id, kind, function_key, origin, strength,
         occurred_on, last_confirmed_on, is_live, evidence_json, rule_version,
         policy_version_id, dedupe_key
       ) values (
         $1::uuid, $2::uuid, 'function_shrinking', 'sales', 'data_rule', 'medium',
         pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 3,
         pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 3,
         true,
         '{"anchorMonth": "2026-05-01", "companyBase": 400, "companyDeclineBp": 100,
           "companyNow": 396, "declineBp": 1786, "periodMonth": "2026-11-01",
           "teamBase": 84, "teamNow": 69}'::jsonb,
         'market-signal-rules-v1', $3::uuid, $4::text
       )`,
      [
        randomUUID(),
        input.excludedId,
        dataRulePolicyVersionId,
        `function_shrinking:sales:excluded:${input.suffix}`,
      ],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_exclusions (
         role_id, kind, origin, display_name, name_key, created_by_member_id
       ) values ($1::uuid, 'member_added', 'member', 'Excluded Works', 'excluded works', $2::uuid)`,
      [input.roleId, input.memberId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * A settled study of the Role for the brief the worker reads, written as the owner with the foreign keys and
 * triggers of its tables off: the study's own writers belong to another ticket and have their own checks.
 */
async function insertStudy(
  owner: Client,
  input: RankingFixture,
  briefFingerprint: string,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.role_talent_studies (
         id, role_id, brief_fingerprint, request_reason, idempotency_key,
         correlation_id, status, policy_version_id, comparison_market_company_ids,
         comparison_widened, comparison_candidates_truncated, size_basis,
         industry_source, function_key, seniority_min, seniority_max, sample_limit,
         reservation_id, reserved_micro_usd, credit_price_micro_usd, cost_micro_usd,
         dispatched_at, settled_at, provider_row_count, dropped_count, sample_size,
         role_tenure_sample_size, median_role_tenure_months, feeders_omitted,
         titles_omitted
       )
       select $1::uuid, $2::uuid, $3::text, 'first', $4::text, $5::uuid,
         'completed', policy_row.id, array[$6::uuid], false, false, 'unknown',
         'none', 'sales', 'senior', 'lead', 100, pg_catalog.gen_random_uuid(), 1000,
         1000, 900, pg_catalog.now(), pg_catalog.now(), 60, 0, 60, 24, 30, 0, 0
       from app.talent_intelligence_policy_versions as policy_row
       order by policy_row.version_number desc limit 1`,
      [
        input.studyId,
        input.roleId,
        briefFingerprint,
        `rt-int-study-${input.suffix}`,
        input.correlationId,
        input.marketClientId,
      ],
    );
    const feeders = [
      {
        id: input.feederOneId,
        name: "Feederone",
        people: 12,
        share: 2000,
        rank: 1,
      },
      {
        id: input.feederTwoId,
        name: "Feedertwo",
        people: 6,
        share: 1000,
        rank: 2,
      },
    ];
    for (const feeder of feeders) {
      const providerId = (
        await owner.query<{ readonly crust_company_id: string }>(
          "select crust_company_id from app.market_companies where id = $1::uuid",
          [feeder.id],
        )
      ).rows[0]?.crust_company_id;
      assert.ok(providerId);
      await owner.query(
        `insert into app.role_talent_study_feeders (
           study_id, rank, employer_key, provider_company_id, market_company_id,
           company_name, people_count, share_bp, median_tenure_months,
           tenure_sample_size, early_joiner_count, early_joiner_known_count
         ) values (
           $1::uuid, $2::smallint, $3::text, $4::text, $5::uuid, $6::text,
           $7::integer, $8::integer, 20, 3, 1, 3
         )`,
        [
          input.studyId,
          feeder.rank,
          `crust:${providerId}`,
          providerId,
          feeder.id,
          `${feeder.name} ${input.suffix}`,
          feeder.people,
          feeder.share,
        ],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

type Publication = Parameters<OutboxEventPublisherPort["publish"]>[0];

/**
 * The generic dispatcher claims the request's event and a fake publisher takes it, so no event leaves this
 * process; the ranking function then runs on exactly the envelope the dispatcher published.
 */
async function dispatchAndRank(
  worker: Database,
  requestId: string,
): Promise<{ readonly outcome: string; readonly settledCount: number }> {
  const publications: Publication[] = [];
  const publisher: OutboxEventPublisherPort = Object.freeze({
    publish: async (event: Publication) => {
      publications.push(event);
      return Object.freeze({
        externalEventId: event.externalEventId,
        outcome: "accepted" as const,
      });
    },
  });
  const dispatcher = createOutboxDispatcher(
    new Inngest({ id: "local-role-target-dispatch", isDev: true }),
    worker,
    { claimToken: randomUUID, now: () => new Date(), publisher },
  );
  const dispatched = await new InngestTestEngine({
    function: dispatcher,
  }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
  assert.equal(dispatched.error, undefined);
  const publication = publications.find(
    (event) =>
      event.eventName === roleTargetRankingRequestedEventName &&
      event.envelope.recordId === requestId,
  );
  assert.ok(publication, "the request's event was published");

  const ranker = createRankRoleTargetCompanies(
    new Inngest({ id: "local-role-target-worker", isDev: true }),
    worker,
  );
  const completed = await new InngestTestEngine({ function: ranker }).execute({
    events: [
      { data: publication.envelope, name: roleTargetRankingRequestedEventName },
    ],
  });
  assert.equal(completed.error, undefined);
  const result: unknown = completed.result;
  assert.ok(typeof result === "object" && result !== null);
  const outcome = "outcome" in result ? result.outcome : undefined;
  const settledCount =
    "settledCount" in result ? result.settledCount : undefined;
  assert.ok(typeof outcome === "string" && typeof settledCount === "number");
  return { outcome, settledCount };
}

async function exercise(
  owner: Client,
  web: Database,
  worker: Database,
  input: RankingFixture,
): Promise<void> {
  const brief = await loadTalentRoleBrief(worker, input.roleId);
  assert.equal(brief.outcome, "ready");
  if (brief.outcome !== "ready") throw new Error(failureMessage);
  await insertStudy(owner, input, brief.brief.fingerprint);

  const first = await worker.requestRoleTargetRanking({
    correlationId: input.correlationId,
    idempotencyKey: input.firstKey,
    reason: "first",
    roleId: input.roleId,
  });
  assert.equal(first.outcome, "requested");
  if (first.outcome !== "requested") throw new Error(failureMessage);
  const ranked = await dispatchAndRank(worker, first.requestId);
  assert.equal(ranked.outcome, "stored");
  assert.equal(ranked.settledCount, 1);

  const loaded = await worker.loadRoleTargetRecommendations({
    roleId: input.roleId,
  });
  assert.equal(loaded.outcome, "loaded");
  if (loaded.outcome !== "loaded" || loaded.set === null) {
    throw new Error(failureMessage);
  }
  const set = loaded.set;
  assert.equal(set.setNumber, 1);
  assert.equal(set.studyId, input.studyId);
  assert.equal(set.studyUsed, true);
  assert.equal(loaded.state.pending, null);
  assert.equal(loaded.state.lastSettled?.outcome, "stored");

  const listed = set.entries.map((entry) => entry.marketCompanyId);
  for (const expected of [
    input.namedByDomainId,
    input.namedByNameId,
    input.feederOneId,
    input.feederTwoId,
    input.industryOpenId,
  ]) {
    assert.ok(listed.includes(expected), "a company the rules list is listed");
  }
  assert.ok(
    !listed.includes(input.excludedId),
    "a company the Role excludes is never listed",
  );
  assert.ok(
    !listed.includes(input.marketClientId),
    "the client's own company is never listed",
  );
  assert.ok(
    !listed.includes(input.industryQuietId),
    "an industry company with no signal is not a candidate",
  );
  assert.equal(new Set(listed).size, listed.length);
  assert.equal(set.exclusions.roleExclusion, 1);
  assert.equal(set.exclusions.unresolvedNamed, 1);
  set.entries.forEach((entry, index) => {
    assert.equal(entry.rank, index + 1);
    assert.ok(entry.reasons.length >= 1, "every entry carries a reason");
    const above = set.entries[index - 1];
    if (above !== undefined) assert.ok(above.score >= entry.score);
  });
  const hints = roleTargetSearchHintsSchema.parse(set.hints);
  assert.equal(hints.studyId, input.studyId);
  assert.ok(hints.feeders.length >= 1);

  const memberRead = await web.loadRoleTargetRecommendationsForMember({
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    roleId: input.roleId,
  });
  assert.equal(memberRead.outcome, "loaded");
  if (memberRead.outcome === "loaded") {
    assert.equal(memberRead.set?.setId, set.setId);
  }
  const strangerRead = await web.loadRoleTargetRecommendationsForMember({
    actorAuthUserId: input.strangerAuthUserId,
    actorMemberId: input.memberId,
    roleId: input.roleId,
  });
  assert.equal(strangerRead.outcome, "actor_forbidden");

  const changes = await worker.loadRoleTargetRecommendationChanges({
    roleId: input.roleId,
  });
  assert.equal(changes.outcome, "loaded");
  if (changes.outcome === "loaded") {
    assert.equal(changes.changes?.firstSet, true);
    assert.equal(changes.changes?.currentSetNumber, 1);
  }

  // The same inputs again store nothing: the request settles as unchanged and still one set exists.
  const second = await worker.requestRoleTargetRanking({
    correlationId: input.correlationId,
    idempotencyKey: input.secondKey,
    reason: "outcomes_changed",
    roleId: input.roleId,
  });
  assert.equal(second.outcome, "requested");
  if (second.outcome !== "requested") throw new Error(failureMessage);
  const again = await dispatchAndRank(worker, second.requestId);
  assert.equal(again.outcome, "unchanged");
  assert.equal(again.settledCount, 1);

  const state = await owner.query<{
    readonly outbox_unsent: number;
    readonly requests_open: number;
    readonly sets: number;
  }>(
    `select
       (select pg_catalog.count(*)::integer from app.role_target_recommendation_sets
        where role_id = $1::uuid) as sets,
       (select pg_catalog.count(*)::integer from app.role_target_ranking_requests
        where role_id = $1::uuid and settled_at is null) as requests_open,
       (select pg_catalog.count(*)::integer from app.outbox_events as event_row
        join app.role_target_ranking_requests as request_row
          on request_row.id = event_row.aggregate_id
        where request_row.role_id = $1::uuid
          and event_row.status <> 'succeeded') as outbox_unsent`,
    [input.roleId],
  );
  assert.deepEqual(state.rows[0], {
    outbox_unsent: 0,
    requests_open: 0,
    sets: 1,
  });
}

async function removeFixture(
  owner: Client,
  input: RankingFixture,
): Promise<void> {
  const ids = marketCompanyIds(input);
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.role_target_recommendations where set_id in (
         select id from app.role_target_recommendation_sets where role_id = $1::uuid)`,
      [input.roleId],
    );
    await owner.query(
      "delete from app.role_target_recommendation_sets where role_id = $1::uuid",
      [input.roleId],
    );
    await owner.query(
      `delete from app.outbox_events where aggregate_type = 'role_target_ranking_request'
         and aggregate_id in (
           select id from app.role_target_ranking_requests where role_id = $1::uuid)`,
      [input.roleId],
    );
    await owner.query(
      "delete from app.role_target_ranking_requests where role_id = $1::uuid",
      [input.roleId],
    );
    await owner.query(
      "delete from app.role_talent_study_feeders where study_id = $1::uuid",
      [input.studyId],
    );
    await owner.query(
      "delete from app.role_talent_studies where id = $1::uuid",
      [input.studyId],
    );
    await owner.query(
      "delete from app.autonomous_sourcing_exclusions where role_id = $1::uuid",
      [input.roleId],
    );
    await owner.query(
      "delete from app.market_signals where market_company_id = any($1::uuid[])",
      [ids],
    );
    await owner.query(
      "delete from app.market_company_identifiers where market_company_id = any($1::uuid[])",
      [ids],
    );
    await owner.query(
      "delete from app.market_companies where id = any($1::uuid[])",
      [ids],
    );
    await owner.query(
      "delete from app.role_brain_approvals where role_brain_version_id = $1::uuid",
      [input.versionId],
    );
    await owner.query(
      "delete from app.role_brain_items where role_brain_version_id = $1::uuid",
      [input.versionId],
    );
    await owner.query(
      "delete from app.role_brain_versions where id = $1::uuid",
      [input.versionId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      input.brainId,
    ]);
    await owner.query(
      "delete from app.audit_events where member_id = any($1::uuid[])",
      [[input.memberId, input.strangerMemberId]],
    );
    await owner.query("delete from app.roles where id = $1::uuid", [
      input.roleId,
    ]);
    await owner.query(
      "delete from app.client_company_stages where company_id = $1::uuid",
      [input.companyId],
    );
    await owner.query("delete from app.companies where id = $1::uuid", [
      input.companyId,
    ]);
    await owner.query("delete from app.members where id = any($1::uuid[])", [
      [input.memberId, input.strangerMemberId],
    ]);
    await owner.query("reset role");
    await owner.query("delete from auth.users where id = any($1::uuid[])", [
      [input.authUserId, input.strangerAuthUserId],
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/** Ranks a fixture Role from its brief to its list against the local database, with no provider call. */
export async function verifyRoleTargetRankingIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    throw new Error(failureMessage);
  }
  const input = fixture();
  const owner = new Client({
    application_name: "provena_role_target_ranking_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let web: Database | undefined;
  let worker: Database | undefined;
  let connected = false;
  let inserted = false;
  let failed = false;
  let stage: WorkflowRuntimeChildStage = "topology";
  const cleanupFailed = (caught?: unknown): void => {
    reportWorkflowRuntimeChildFailure("cleanup", caught);
    failed = true;
  };
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") {
      throw new Error(failureMessage);
    }
    stage = "fixture";
    await owner.connect();
    connected = true;
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    inserted = true;
    await insertFixture(owner, input);
    stage = "exercise";
    await exercise(owner, web, worker, input);
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (worker !== undefined) await worker.close().catch(cleanupFailed);
    if (web !== undefined) await web.close().catch(cleanupFailed);
    if (connected && inserted) {
      await removeFixture(owner, input).catch(cleanupFailed);
    }
    if (connected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) throw new Error(failureMessage);
}
