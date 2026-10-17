import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";

/**
 * Reads what archiving a Role leaves behind. The Roles themselves come from
 * `createOutreachFixture`, whose `ready` state holds a warmed mailbox and whose
 * `live` state holds an enrolled member on a launched campaign. Nothing is
 * written here, so there is nothing to restore.
 */

export type RoleArchiveFootprint = Readonly<{
  archivedAuditRows: number;
  campaignStatus: string | null;
  mailboxes: readonly Readonly<{
    released: boolean;
    retired: boolean;
  }>[];
  roleArchived: boolean;
  roleStatus: string;
}>;

export async function readRoleArchiveFootprint(
  roleId: string,
): Promise<RoleArchiveFootprint> {
  const owner = new Client({
    application_name: "provena_e2e_role_archive",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    const role = await owner.query<{
      archived: boolean;
      status: string;
    }>(
      "select status::text, archived_at is not null as archived from app.roles where id = $1",
      [roleId],
    );
    const campaign = await owner.query<{ status: string }>(
      "select status::text from app.campaigns where role_id = $1",
      [roleId],
    );
    const mailboxes = await owner.query<{
      released: boolean;
      retired: boolean;
    }>(
      `select inbox.released_at is not null as released,
              inbox.retired_at is not null as retired
       from app.sending_inboxes as inbox
       join app.sending_domains as setup on setup.id = inbox.sending_domain_id
       where setup.role_id = $1
       order by inbox.email`,
      [roleId],
    );
    const audit = await owner.query<{ count: number }>(
      "select count(*)::integer as count from app.audit_events where action = 'role.archived' and resource_id = $1",
      [roleId],
    );
    const storedRole = role.rows[0];
    if (storedRole === undefined) throw new Error("Synthetic Role missing");
    return Object.freeze({
      archivedAuditRows: audit.rows[0]?.count ?? 0,
      campaignStatus: campaign.rows[0]?.status ?? null,
      mailboxes: Object.freeze(mailboxes.rows),
      roleArchived: storedRole.archived,
      roleStatus: storedRole.status,
    });
  } finally {
    await owner.end();
  }
}
