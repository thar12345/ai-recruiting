import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

/** Read back only the Company created by the browser; writes use the real action. */
export async function readCompanyPreparation(slug: string) {
  const client = new Client({
    application_name: "provena_e2e_company_preparation",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await client.connect();
    await client.query("begin isolation level repeatable read read only");
    await client.query("set local role provena_migrator");
    const result = await client.query<{
      roleCount: number;
      jobCount: number;
      brainCount: number;
      trainingUse: string;
      primaryDomain: string | null;
      versionCount: number;
    }>(
      `select
      (select count(*)::integer from app.roles r where r.company_id=c.id) as "roleCount",
      (select count(*)::integer from app.company_brains b where b.company_id=c.id) as "brainCount",
      (select count(*)::integer from app.company_brain_versions v join app.company_brains b on b.id=v.company_brain_id where b.company_id=c.id) as "versionCount",
      (select count(*)::integer from app.job_runs j join app.company_brains b on b.id=j.subject_id where b.company_id=c.id and j.job_type='generate-company-brain-v1') as "jobCount",
      (select training_use from app.company_data_use_policies p where p.id=c.current_data_use_policy_id) as "trainingUse", c.primary_domain::text as "primaryDomain"
      from app.companies c where c.slug=$1`,
      [slug],
    );
    if (result.rows.length !== 1 || result.rows[0] === undefined)
      throw new Error("Synthetic Company preparation read failed.");
    await client.query("commit");
    return Object.freeze(result.rows[0]);
  } catch {
    await client.query("rollback").catch(() => undefined);
    throw new Error("Synthetic Company preparation read failed.");
  } finally {
    await client.end().catch(() => undefined);
  }
}
