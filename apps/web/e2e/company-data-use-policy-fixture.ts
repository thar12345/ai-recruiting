import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

const fixtureFailureMessage = "Synthetic company data-use fixture failed.";

/**
 * A Company of its own per test, with no policy row.
 *
 * The policy history is append-only, so a test that records one changes state
 * every later test and every later run would see. Each test therefore owns its
 * Company rather than sharing a seeded one.
 */
export type CompanyDataUsePolicyFixture = Readonly<{
  companyId: string;
  companyName: string;
  slug: string;
}>;

export type StoredCompanyDataUsePolicy = Readonly<{
  basisCode: string;
  documentReference: string | null;
  note: string | null;
  recordedByMemberId: string;
  trainingUse: string;
}>;

async function withOwner<T>(
  applicationName: string,
  operation: (owner: Client) => Promise<T>,
): Promise<T> {
  const owner = new Client({
    application_name: applicationName,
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
    throw new Error(fixtureFailureMessage, { cause: error });
  } finally {
    await owner.end().catch(() => undefined);
  }
}

export async function createCompanyDataUsePolicyFixture(
  memberId: string,
): Promise<CompanyDataUsePolicyFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const companyName = `Data Use ${suffix}`;
  const slug = `data-use-${suffix}`;
  await withOwner("provena_e2e_company_data_use", async (owner) => {
    await owner.query(
      `insert into app.companies (id, name, slug, time_zone, created_by_member_id)
       values ($1::uuid, $2::text, $3::text, 'America/New_York', $4::uuid)`,
      [companyId, companyName, slug, memberId],
    );
  });
  return Object.freeze({ companyId, companyName, slug });
}

/**
 * Move the Company's `lock_version` the way a second Member's recording would,
 * so a page rendered before it holds a stale version.
 */
export async function advanceCompanyLockVersion(
  companyId: string,
): Promise<void> {
  await withOwner("provena_e2e_company_data_use_lock", async (owner) => {
    await owner.query(
      `update app.companies set lock_version = lock_version + 1
       where id = $1::uuid`,
      [companyId],
    );
  });
}

/** The stored history, oldest recording first. */
export async function readStoredCompanyDataUsePolicies(
  companyId: string,
): Promise<readonly StoredCompanyDataUsePolicy[]> {
  return withOwner("provena_e2e_company_data_use_read", async (owner) => {
    const result = await owner.query<{
      basis_code: string;
      document_reference: string | null;
      note: string | null;
      recorded_by_member_id: string;
      training_use: string;
    }>(
      `select training_use, basis_code, document_reference, note,
         recorded_by_member_id::text as recorded_by_member_id
       from app.company_data_use_policies
       where company_id = $1::uuid
       order by recorded_at, effective_from, id`,
      [companyId],
    );
    return Object.freeze(
      result.rows.map((row) =>
        Object.freeze({
          basisCode: row.basis_code,
          documentReference: row.document_reference,
          note: row.note,
          recordedByMemberId: row.recorded_by_member_id,
          trainingUse: row.training_use,
        }),
      ),
    );
  });
}
