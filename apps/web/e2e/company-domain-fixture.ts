import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { createOutreachFixture } from "./outreach-fixture";

async function withOwner<T>(body: (owner: Client) => Promise<T>): Promise<T> {
  const owner = new Client({
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  try {
    await owner.connect();
    return await body(owner);
  } finally {
    await owner.end();
  }
}

export async function createCompanyDomainFixture(memberId: string) {
  const source = await createOutreachFixture("no_domain", memberId, {
    companyPrimaryDomain: "client.example.test",
  });
  const roleId = randomUUID();
  const domainName = `shared-${randomUUID().slice(0, 8)}.example.test`;
  await withOwner(async (owner) => {
    await owner.query("begin");
    try {
      await owner.query(
        "grant provena_web, provena_worker to postgres with inherit false, set true",
      );
      await owner.query("set local role provena_migrator");
      const actor = await owner.query<{ auth_user_id: string }>(
        "select auth_user_id from app.members where id=$1",
        [memberId],
      );
      const authId = actor.rows[0]?.auth_user_id;
      if (authId === undefined) throw new Error("Synthetic actor missing");
      await owner.query(
        `insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1,$2,'Shared domain second role','active','America/New_York',$3)`,
        [roleId, source.companyId, memberId],
      );
      await owner.query("set local role provena_web");
      const setup = await owner.query<{
        outcome: string;
        sending_domain_id: string;
      }>(
        `select * from private.setup_role_sending($1,$2,$3,$4,$5::jsonb,$6,$7)`,
        [
          memberId,
          authId,
          source.roleId,
          domainName,
          JSON.stringify([
            {
              localPart: "alex",
              firstName: "Alex",
              lastName: "Example",
              title: "Founder",
            },
          ]),
          randomUUID(),
          randomUUID(),
        ],
      );
      if (setup.rows[0]?.outcome !== "set_up")
        throw new Error("Synthetic domain setup refused");
      await owner.query("set local role provena_migrator");
      const connection = await owner.query<{ status: string }>(
        "select status::text from app.provider_connections where provider='instantly' and scope_type='global' and scope_key='global'",
      );
      if (connection.rows.length === 0) {
        await owner.query("set local role provena_worker");
        await owner.query(
          "select private.record_provider_connection_probe('instantly','connected',null)",
        );
      } else if (connection.rows[0]?.status !== "connected") {
        throw new Error("Synthetic sending connection is unavailable");
      }
      await owner.query("set local role provena_worker");
      await owner.query("select private.record_sending_domain_ordered($1,$2)", [
        setup.rows[0].sending_domain_id,
        domainName,
      ]);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback");
      throw error;
    }
  });
  return {
    companyId: source.companyId,
    sourceRoleId: source.roleId,
    roleId,
    domainName,
  };
}

export async function readCompanyDomainInboxes(companyId: string) {
  return withOwner(async (owner) => {
    const result = await owner.query<{
      role_id: string;
      email: string;
      company_sending_domain_id: string;
      warmup_status: string;
      warmup_started_at: Date | null;
    }>(
      `select d.role_id,i.email::text,d.company_sending_domain_id,i.warmup_status::text,i.warmup_started_at
       from app.sending_inboxes i join app.sending_domains d on d.id=i.sending_domain_id
       where d.company_id=$1 order by i.email`,
      [companyId],
    );
    return result.rows;
  });
}
