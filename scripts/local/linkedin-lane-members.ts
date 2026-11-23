import { Client } from "pg";

/** The LinkedIn concurrency lanes share one disposable reset, and each lane
 * starts behind `local:members:require-empty`. A lane's synthetic Members end
 * their email with this suffix, so revoking exactly those keeps that guard
 * strict for the next lane without touching any other Member. */
export async function revokeLinkedInLaneMembers(
  connectionString: string,
  emailSuffix: string,
): Promise<void> {
  if (!/^[a-z0-9-]+@example\.test$/u.test(emailSuffix))
    throw new Error("Invalid LinkedIn lane Member suffix.");
  const owner = new Client({
    connectionString,
    application_name: "linkedin-lane-members",
    connectionTimeoutMillis: 10000,
    query_timeout: 15000,
    options: "-c statement_timeout=15s",
  });
  await owner.connect();
  try {
    await owner.query("begin");
    await owner.query("set local role provena_migrator");
    const revoked = await owner.query(
      "update app.members set status='revoked',revoked_at=pg_catalog.clock_timestamp() where status='active' and email::text like $1",
      [`%${emailSuffix}`],
    );
    if (revoked.rowCount === 0)
      throw new Error("LinkedIn lane left no synthetic Member to revoke.");
    await owner.query("commit");
  } finally {
    await owner.query("rollback").catch(() => undefined);
    await owner.end();
  }
}
