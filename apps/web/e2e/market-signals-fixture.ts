import { randomUUID } from "node:crypto";

import { withMigrator } from "./autonomous-sourcing-fixture";

const policyVersionId = "a5000000-0000-4000-8000-000000000001";
const ruleVersion = "market-signal-rules-v1";

/** The database's UTC day, the one clock the screens and the evaluation read. */
const utcToday =
  "(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp()))::date";

export type MarketFixtureCompany = Readonly<{
  exaCompanyId: string;
  marketCompanyId: string;
  name: string;
}>;

export type MarketFixtureSignal = Readonly<{
  /** Days before the database's UTC day that the event happened. */
  daysAgo: number;
  kind: string;
  live: boolean;
  /** News signals carry the page; data rules carry none. */
  publisher: "news.example.test" | null;
  signalId: string;
  strength: "high" | "low" | "medium";
}>;

/** The database's UTC day the given number of days back, as `YYYY-MM-DD`. */
export async function databaseUtcDay(daysAgo = 0): Promise<string> {
  return withMigrator(async (owner) => {
    const result = await owner.query<{ day: string }>(
      `select (${utcToday} - $1::integer)::text as day`,
      [daysAgo],
    );
    const day = result.rows[0]?.day;
    if (day === undefined) throw new Error("The database has no day.");
    return day;
  });
}

/**
 * A market company written directly, under a name that is unique to the test. Scores near the cap
 * come first on the overview, whatever else the shared database holds. The company is scored the
 * given number of days before the database's UTC day, or never when the score is null.
 */
export async function insertMarketCompany(options: {
  /** A dormant company has been quiet for a while and is scored zero. */
  readonly dormant?: boolean;
  readonly listedOn?: Readonly<{ day: string; memberId: string }>;
  readonly name: string;
  readonly score: number | null;
  readonly scoredDaysAgo?: number;
}): Promise<MarketFixtureCompany> {
  const marketCompanyId = randomUUID();
  const exaCompanyId = `e2e-market-signals-${marketCompanyId}`;
  await withMigrator(async (owner) => {
    await owner.query(
      `insert into app.market_companies (
         id, exa_company_id, name, domain, entry_reason, tracking_status,
         quiet_since, openness_score, openness_scored_on, openness_policy_version_id, openness_rule_version
       ) values (
         $1::uuid, $2::text, $3::text, $4::text, 'role_target', $9::text,
         case when $9::text = 'dormant' then ${utcToday} - 50 end,
         $5::integer,
         case when $5::integer is not null then ${utcToday} - $6::integer end,
         case when $5::integer is not null then $7::uuid end,
         case when $5::integer is not null then $8::text end
       )`,
      [
        marketCompanyId,
        exaCompanyId,
        options.name,
        `${marketCompanyId.slice(0, 8)}.example.test`,
        options.score,
        options.scoredDaysAgo ?? 0,
        policyVersionId,
        ruleVersion,
        options.dormant === true ? "dormant" : "tracked",
      ],
    );
  });
  return { exaCompanyId, marketCompanyId, name: options.name };
}

/** The Exa company id a Role's target company carries once Exa confirmed it. */
export async function readTargetProviderId(
  roleId: string,
  targetName: string,
): Promise<string> {
  return withMigrator(async (owner) => {
    const result = await owner.query<{ provider_company_id: string | null }>(
      `select provider_company_id from app.autonomous_sourcing_target_companies
        where role_id = $1::uuid and name = $2::text`,
      [roleId, targetName],
    );
    const providerId = result.rows[0]?.provider_company_id;
    if (providerId === null || providerId === undefined) {
      throw new Error("The target company has no provider id.");
    }
    return providerId;
  });
}

/**
 * The market company a Role's target points at, written under the target's own Exa id, so the
 * Companies list and the review cards find it. It upserts on that id, and a story removes it after.
 */
export async function insertMarketCompanyForTarget(
  exaCompanyId: string,
  options: Readonly<{ name: string; score: number }>,
): Promise<MarketFixtureCompany> {
  return withMigrator(async (owner) => {
    const result = await owner.query<{ id: string }>(
      `insert into app.market_companies (
         exa_company_id, name, entry_reason, tracking_status, openness_score,
         openness_scored_on, openness_policy_version_id, openness_rule_version
       ) values (
         $1::text, $2::text, 'role_target', 'tracked', $3::integer,
         ${utcToday}, $4::uuid, $5::text
       )
       on conflict (exa_company_id) do update set
         name = excluded.name, tracking_status = 'tracked', quiet_since = null,
         openness_score = excluded.openness_score,
         openness_scored_on = excluded.openness_scored_on,
         openness_policy_version_id = excluded.openness_policy_version_id,
         openness_rule_version = excluded.openness_rule_version
       returning id`,
      [exaCompanyId, options.name, options.score, policyVersionId, ruleVersion],
    );
    const id = result.rows[0]?.id;
    if (id === undefined)
      throw new Error("The market company was not written.");
    return { exaCompanyId, marketCompanyId: id, name: options.name };
  });
}

/**
 * A signal written directly. A news signal has a page, a publisher and an evidence detail, which a
 * screen shows only as the sentence of a closed detail. A signal about a team names its function,
 * and is a data rule or a function-head arrival.
 */
export async function insertMarketSignal(
  marketCompanyId: string,
  signal: Readonly<{
    daysAgo: number;
    /** A news signal's closed detail. It defaults to a value no sentence uses, which no screen shows. */
    detail?: string;
    /** A data rule's stored figures. They default to one that no sentence reads. */
    evidence?: Readonly<Record<string, number | string | null>>;
    functionKey?: string;
    kind: string;
    live?: boolean;
    news?: boolean;
    strength: "high" | "low" | "medium";
  }>,
): Promise<MarketFixtureSignal> {
  const signalId = randomUUID();
  const news = signal.news ?? true;
  await withMigrator(async (owner) => {
    await owner.query(
      `insert into app.market_signals (
         id, market_company_id, kind, origin, strength, occurred_on, last_confirmed_on, is_live,
         source_url, evidence_json, rule_version, policy_version_id, dedupe_key, function_key
       ) values (
         $1::uuid, $2::uuid, $3::text, $4::text, $5::text,
         ${utcToday} - $6::integer,
         case when $4::text = 'data_rule' then ${utcToday} - $6::integer end,
         $7::boolean, $8::text, $9::jsonb,
         case when $4::text = 'data_rule' then $10::text end,
         case when $4::text = 'data_rule' then $11::uuid end,
         $12::text, $13::text
       )`,
      [
        signalId,
        marketCompanyId,
        signal.kind,
        news ? "news_research" : "data_rule",
        signal.strength,
        signal.daysAgo,
        signal.live ?? true,
        news ? `https://news.example.test/e2e-${signalId}` : null,
        news
          ? JSON.stringify({
              detail: signal.detail ?? "secret-e2e-detail",
              publisher: "news.example.test",
            })
          : JSON.stringify(signal.evidence ?? { figure: 7 }),
        ruleVersion,
        policyVersionId,
        `${signal.kind}:${signalId}`,
        signal.functionKey ?? null,
      ],
    );
  });
  return {
    daysAgo: signal.daysAgo,
    kind: signal.kind,
    live: signal.live ?? true,
    publisher: news ? "news.example.test" : null,
    signalId,
    strength: signal.strength,
  };
}

/** A change written directly, dated the given number of days before the database's UTC day. */
export async function insertMarketChange(
  marketCompanyId: string,
  signalId: string,
  change: Readonly<{
    change: "gained" | "lost";
    daysAgo: number;
    reason: string;
  }>,
): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `insert into app.market_signal_changes (
         market_signal_id, market_company_id, change, reason, changed_on,
         policy_version_id, rule_version
       ) values (
         $1::uuid, $2::uuid, $3::text, $4::text, ${utcToday} - $5::integer, $6::uuid, $7::text
       )`,
      [
        signalId,
        marketCompanyId,
        change.change,
        change.reason,
        change.daysAgo,
        policyVersionId,
        ruleVersion,
      ],
    );
  });
}

/** The lock version a competing writer raises, as the daily pass would. */
export async function bumpMarketCompanyLockVersion(
  marketCompanyId: string,
): Promise<void> {
  await withMigrator(async (owner) => {
    await owner.query(
      `update app.market_companies set lock_version = lock_version + 1 where id = $1::uuid`,
      [marketCompanyId],
    );
  });
}

/**
 * What a company's listing day holds now, for the story to read what a Member's save stored: the
 * day, its origin, the lock version, who set it and the audit rows with exactly their keys.
 */
export async function readMarketCompanyListing(
  marketCompanyId: string,
): Promise<
  Readonly<{
    auditAfterKeys: readonly string[];
    auditBeforeKeys: readonly string[];
    auditCount: number;
    listedOn: string | null;
    lockVersion: number;
    origin: string | null;
    setByMemberId: string | null;
  }>
> {
  return withMigrator(async (owner) => {
    const company = await owner.query<{
      listed_on: string | null;
      listed_on_origin: string | null;
      listed_on_set_by_member_id: string | null;
      lock_version: string;
    }>(
      `select listed_on::text, listed_on_origin, listed_on_set_by_member_id::text,
          lock_version::text
       from app.market_companies where id = $1::uuid`,
      [marketCompanyId],
    );
    const audit = await owner.query<{
      after_keys: string[];
      before_keys: string[];
    }>(
      `select (select coalesce(array_agg(key order by key), '{}') from jsonb_object_keys(after_json) as key) as after_keys,
          (select coalesce(array_agg(key order by key), '{}') from jsonb_object_keys(before_json) as key) as before_keys
       from app.audit_events
       where resource_type = 'market_company' and resource_id = $1::uuid
       order by occurred_at desc, id`,
      [marketCompanyId],
    );
    const row = company.rows[0];
    if (row === undefined)
      throw new Error("Market company fixture is missing.");
    return {
      auditAfterKeys: audit.rows[0]?.after_keys ?? [],
      auditBeforeKeys: audit.rows[0]?.before_keys ?? [],
      auditCount: audit.rows.length,
      listedOn: row.listed_on,
      lockVersion: Number(row.lock_version),
      origin: row.listed_on_origin,
      setByMemberId: row.listed_on_set_by_member_id,
    };
  });
}

/**
 * Removes the companies a story made, child rows first, so the shared market tables are as they
 * were. Audit rows are append-only and stay, naming a company that is gone.
 */
export async function deleteMarketCompanies(
  companies: readonly MarketFixtureCompany[],
): Promise<void> {
  if (companies.length === 0) return;
  const ids = companies.map((company) => company.marketCompanyId);
  await withMigrator(async (owner) => {
    await owner.query(
      "alter table app.market_signal_changes disable trigger market_signal_changes_immutable",
    );
    await owner.query(
      `delete from app.market_signal_changes where market_company_id = any($1::uuid[])`,
      [ids],
    );
    await owner.query(
      "alter table app.market_signal_changes enable trigger market_signal_changes_immutable",
    );
    await owner.query(
      `delete from app.idempotency_records
        where resource_type = 'market_company' and resource_id = any($1::uuid[])`,
      [ids],
    );
    await owner.query(
      `delete from app.market_signals where market_company_id = any($1::uuid[])`,
      [ids],
    );
    await owner.query(
      `delete from app.market_companies where id = any($1::uuid[])`,
      [ids],
    );
  });
}
