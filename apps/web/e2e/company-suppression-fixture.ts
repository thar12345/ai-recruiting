import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

const fixtureFailureMessage = "Synthetic company suppression fixture failed.";

/**
 * A Company of its own per test.
 *
 * The suppression list is stored now, so a test that adds someone changes state
 * every later test and every later run would see. The outreach specs already
 * solve this by owning their fixtures; this does the same rather than sharing
 * the seeded Company and depending on test order.
 */
export type CompanySuppressionFixture = Readonly<{
  companyId: string;
  companyName: string;
  slug: string;
}>;

export async function createCompanySuppressionFixture(
  memberId: string,
): Promise<CompanySuppressionFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const companyName = `Suppression ${suffix}`;
  const slug = `suppression-${suffix}`;

  const owner = new Client({
    application_name: "provena_e2e_company_suppression",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await owner.connect();
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.companies (id, name, slug, time_zone, created_by_member_id)
       values ($1::uuid, $2::text, $3::text, 'America/New_York', $4::uuid)`,
      [companyId, companyName, slug, memberId],
    );

    // Both kinds of stored entry, so the list has something to render and to
    // reconcile a repeat add against.
    for (const entry of [
      {
        kind: "email",
        name: "Marcus Lee",
        reason: "not_interested",
        source: "provider_unsubscribe",
        value: "marcus@example.com",
      },
      {
        kind: "linkedin_url",
        name: "Avery Ross",
        reason: "client_dnc",
        source: "client_list",
        value: "linkedin.com/in/avery-ross",
      },
    ]) {
      const suppressionId = randomUUID();
      await owner.query(
        `insert into app.company_suppressions (
           id, company_id, display_name, reason, source_type,
           created_by_actor_kind, created_by_member_id
         )
         values ($1::uuid, $2::uuid, $3::text, $4::text, $5::text,
           'member'::app.actor_kind, $6::uuid)`,
        [
          suppressionId,
          companyId,
          entry.name,
          entry.reason,
          entry.source,
          memberId,
        ],
      );
      await owner.query(
        `insert into app.company_suppression_identifiers (
           suppression_id, company_id, kind, raw_value, normalized_value
         )
         values ($1::uuid, $2::uuid, $3::text, $4::text, $5::text)`,
        [suppressionId, companyId, entry.kind, entry.value, entry.value],
      );
    }

    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }

  return Object.freeze({ companyId, companyName, slug });
}
