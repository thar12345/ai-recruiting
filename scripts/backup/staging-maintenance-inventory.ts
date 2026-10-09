import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { QueryResultRow } from "pg";

export interface StagingInventoryClient {
  query<T extends QueryResultRow>(sql: string): Promise<{ rows: T[] }>;
}

export type StagingTableInventory = Readonly<{
  schema: string;
  table: string;
  rows: string;
  digest: string;
}>;
export type StagingDatabaseInventory = Readonly<{
  currentRevision: string;
  minimumRuntimeRevision: string;
  migrationVersions: readonly string[];
  security: unknown;
  tables: readonly StagingTableInventory[];
}>;
export type StagingBackupFile = Readonly<{
  path: string;
  bytes: number;
  sha256: string;
}>;
export type StagingStorageObject = Readonly<{
  bucket: string;
  name: string;
  path: string;
  bytes: number;
  sha256: string;
}>;
export type StagingMaintenanceManifest = Readonly<{
  formatVersion: 1;
  environment: "staging" | "production";
  projectRef: string;
  gitSha: string;
  backupId: string;
  createdAt: string;
  database: StagingDatabaseInventory;
  files: readonly StagingBackupFile[];
  storageObjects: readonly StagingStorageObject[];
}>;

const quoteIdentifier = (value: string) => `"${value.replaceAll('"', '""')}"`;

/** pg_dump can omit an explicit ACL equal to the default. Compare effective
 * grants, using role names rather than cluster-local OIDs or ACL array order. */
const effectiveAcl = (acl: string, owner: string, kind: string) => `(
  select coalesce(jsonb_agg(to_jsonb(grant_row)
    order by grant_row.grantor, grant_row.grantee,
      grant_row.privilege_type, grant_row.is_grantable), '[]'::jsonb)
  from (select pg_get_userbyid(a.grantor) as grantor,
    case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end as grantee,
    a.privilege_type, a.is_grantable
    from aclexplode(coalesce(${acl}, acldefault(${kind}, ${owner}))) a) grant_row
)`;

/** Call inside a read-only repeatable-read transaction, shared with pg_dump. */
export async function readStagingDatabaseInventory(
  client: StagingInventoryClient,
): Promise<StagingDatabaseInventory> {
  // Hosted owner connections receive provena_migrator with NOINHERIT. Assume
  // that role only for the protected schema-state function, then return to the
  // owner connection before inventorying Auth, Storage and other schemas.
  await client.query("set local role provena_migrator");
  const state = await client.query<{
    current_revision: string;
    minimum_runtime_revision: string;
  }>("select * from private.current_schema_state()");
  await client.query("reset role");
  const row = state.rows[0];
  if (state.rows.length !== 1 || row === undefined)
    throw new Error("staging_backup_inventory_invalid");
  const migrations = await client.query<{ version: string }>(
    "select version from supabase_migrations.schema_migrations order by version",
  );
  const tableNames = await client.query<{ schema: string; table: string }>(`
    select n.nspname as schema, c.relname as table
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname not like 'pg_%'
      and n.nspname <> 'information_schema'
    order by n.nspname collate "C", c.relname collate "C"
  `);
  const tables: StagingTableInventory[] = [];
  for (const table of tableNames.rows) {
    // Order-independent multiset digest, including duplicates and null fields.
    // Row MD5s keep aggregation bounded; archive integrity uses SHA-256 separately.
    const counted = await client.query<{ rows: string; digest: string }>(`
      select count(*)::text as rows,
        md5(coalesce(string_agg(row_digest, '' order by row_digest collate "C"), '')) as digest
      from (select md5(to_jsonb(t)::text) as row_digest
        from ${quoteIdentifier(table.schema)}.${quoteIdentifier(table.table)} t) rows
    `);
    const result = counted.rows[0];
    if (
      result === undefined ||
      !/^\d+$/.test(result.rows) ||
      !/^[a-f0-9]{32}$/.test(result.digest)
    )
      throw new Error("staging_backup_inventory_invalid");
    tables.push({ ...table, ...result });
  }
  const security = await client.query<{ security: unknown }>(`
    select jsonb_build_object(
      'roles', (select coalesce(jsonb_agg(to_jsonb(r) order by r.rolname), '[]'::jsonb) from
        (select rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin,
          rolreplication, rolbypassrls, rolconnlimit, rolvaliduntil, rolconfig
          from pg_catalog.pg_roles where rolname like 'provena_%') r),
      'memberships', (select coalesce(jsonb_agg(to_jsonb(m) order by m.role, m.member, m.grantor, m.admin_option, m.inherit_option, m.set_option), '[]'::jsonb) from
        (select r.rolname as role, u.rolname as member, g.rolname as grantor,
          a.admin_option, a.inherit_option, a.set_option
          from pg_catalog.pg_auth_members a
          join pg_catalog.pg_roles r on r.oid=a.roleid
          join pg_catalog.pg_roles u on u.oid=a.member
          join pg_catalog.pg_roles g on g.oid=a.grantor
          where r.rolname like 'provena_%' or u.rolname like 'provena_%') m),
      'schemas', (select coalesce(jsonb_agg(to_jsonb(s) order by s.name), '[]'::jsonb) from
        (select nspname as name, pg_get_userbyid(nspowner) as owner, ${effectiveAcl("nspacl", "nspowner", "'n'")} as acl
          from pg_catalog.pg_namespace where nspname in ('app','private')) s),
      'relations', (select coalesce(jsonb_agg(to_jsonb(t) order by t.schema,t.name), '[]'::jsonb) from
        (select n.nspname as schema, c.relname as name, c.relkind,
          pg_get_userbyid(c.relowner) as owner, ${effectiveAcl("c.relacl", "c.relowner", "case when c.relkind = 'S' then 's'::\"char\" else 'r'::\"char\" end")} as acl,
          c.relrowsecurity, c.relforcerowsecurity
          from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
          where n.nspname in ('app','private')) t),
      'functions', (select coalesce(jsonb_agg(to_jsonb(f) order by f.schema,f.name,f.arguments), '[]'::jsonb) from
        (select n.nspname as schema,p.proname as name, pg_get_function_identity_arguments(p.oid) as arguments,
          pg_get_userbyid(p.proowner) as owner,${effectiveAcl("p.proacl", "p.proowner", "'f'")} as acl,p.prosecdef,p.proconfig
          from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
          where n.nspname in ('app','private')) f),
      'constraints', (select coalesce(jsonb_agg(to_jsonb(c) order by c.schema,c.relation,c.name), '[]'::jsonb) from
        (select n.nspname as schema,t.relname as relation,c.conname as name,
          pg_get_constraintdef(c.oid, true) as definition,c.convalidated,c.condeferrable,c.condeferred
          from pg_catalog.pg_constraint c join pg_catalog.pg_namespace n on n.oid=c.connamespace
          left join pg_catalog.pg_class t on t.oid=c.conrelid where n.nspname in ('app','private')) c)
    ) as security
  `);
  return {
    security: security.rows[0]?.security,
    currentRevision: row.current_revision,
    minimumRuntimeRevision: row.minimum_runtime_revision,
    migrationVersions: migrations.rows.map(({ version }) => version),
    tables,
  };
}

export async function stagingFileRecord(
  absolutePath: string,
  archivePath: string,
): Promise<StagingBackupFile> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(absolutePath)) hash.update(chunk);
  return {
    path: archivePath,
    bytes: (await stat(absolutePath)).size,
    sha256: hash.digest("hex"),
  };
}
