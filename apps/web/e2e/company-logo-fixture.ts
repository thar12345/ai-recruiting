import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

const fixtureFailureMessage = "Synthetic company logo fixture failed.";

/**
 * A Company of its own per test, with no primary domain and no uploaded logo,
 * so its avatar starts as initials and nothing another test uploads reaches it.
 */
export type CompanyLogoFixture = Readonly<{
  companyId: string;
  companyName: string;
  slug: string;
}>;

export type StoredCompanyLogo = Readonly<{
  bytesBase64: string;
  lockVersion: string;
  mediaType: string;
  uploadedByMemberId: string;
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

export async function createCompanyLogoFixture(
  memberId: string,
): Promise<CompanyLogoFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const companyName = `Logo Upload ${suffix}`;
  const slug = `logo-upload-${suffix}`;
  await withOwner("provena_e2e_company_logo", async (owner) => {
    await owner.query(
      `insert into app.companies (id, name, slug, time_zone, created_by_member_id)
       values ($1::uuid, $2::text, $3::text, 'America/New_York', $4::uuid)`,
      [companyId, companyName, slug, memberId],
    );
  });
  return Object.freeze({ companyId, companyName, slug });
}

export async function readStoredCompanyLogo(
  companyId: string,
): Promise<StoredCompanyLogo | null> {
  return withOwner("provena_e2e_company_logo_read", async (owner) => {
    const result = await owner.query<{
      bytes_base64: string;
      lock_version: string;
      media_type: string;
      uploaded_by_member_id: string;
    }>(
      `select pg_catalog.encode(content, 'base64') as bytes_base64,
         lock_version::text as lock_version, media_type,
         uploaded_by_member_id::text as uploaded_by_member_id
       from app.company_logos
       where company_id = $1::uuid`,
      [companyId],
    );
    const row = result.rows[0];
    return row === undefined
      ? null
      : Object.freeze({
          // pg_catalog.encode wraps base64 every 76 characters.
          bytesBase64: row.bytes_base64.replace(/\s/gu, ""),
          lockVersion: row.lock_version,
          mediaType: row.media_type,
          uploadedByMemberId: row.uploaded_by_member_id,
        });
  });
}

/**
 * Move the logo's version the way a second Member's replacement would, so a
 * page rendered before it holds a stale version.
 */
export async function advanceCompanyLogoVersion(
  companyId: string,
): Promise<void> {
  await withOwner("provena_e2e_company_logo_lock", async (owner) => {
    await owner.query(
      `update app.company_logos set lock_version = lock_version + 1
       where company_id = $1::uuid`,
      [companyId],
    );
  });
}
