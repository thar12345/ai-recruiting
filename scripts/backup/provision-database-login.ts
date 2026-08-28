import { pathToFileURL } from "node:url";

import {
  loadBackupDatabaseProvisioningConfig,
  type BackupDatabaseProvisioningConfig,
} from "../../packages/config/src/backup.js";
import { Client } from "pg";

import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import {
  readDatabaseTableInventory,
  readProductionBackupClassification,
  verifyDatabaseBackupClassification,
} from "./classification.js";

const failureMessage = "Production backup database login provisioning failed.";

export const backupLoginProvisioningSql = `
do $provision$
begin
  if exists (
    select 1
    from pg_catalog.pg_roles as role_row
    where role_row.rolname = 'provena_backup_login'
      and (
        role_row.rolsuper
        or role_row.rolcreatedb
        or role_row.rolcreaterole
        or role_row.rolreplication
        or role_row.rolbypassrls
      )
  ) then
    raise exception 'backup login has elevated attributes';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_auth_members as membership
    inner join pg_catalog.pg_roles as granted_role
      on granted_role.oid = membership.roleid
    inner join pg_catalog.pg_roles as member_role
      on member_role.oid = membership.member
    where (
      member_role.rolname = 'provena_backup_login'
      and (
        granted_role.rolname <> 'provena_backup'
        or membership.admin_option
        or not membership.inherit_option
        or membership.set_option
      )
    )
      or (
        granted_role.rolname = 'provena_backup_login'
        and not (
          member_role.rolname = 'postgres'
          and membership.admin_option
          and not membership.inherit_option
          and not membership.set_option
        )
      )
  ) then
    raise exception 'backup login has unexpected memberships';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_roles as role_row
    where role_row.rolname = 'provena_backup_login'
  ) then
    create role provena_backup_login;
  end if;

  execute pg_catalog.format(
    'alter role provena_backup_login with login nocreatedb nocreaterole inherit connection limit 1 password %L valid until %L',
    pg_catalog.current_setting('provena.backup_password'),
    'infinity'
  );
end
$provision$;

revoke provena_backup from provena_backup_login;
grant provena_backup to provena_backup_login
  with admin false, inherit true, set false;

alter role provena_backup_login reset all;
alter role provena_backup_login set statement_timeout = '25min';
alter role provena_backup_login set lock_timeout = '5s';
alter role provena_backup_login
  set idle_in_transaction_session_timeout = '5min';
`.trim();

interface BackupLoginHealthRow {
  readonly backup_membership: boolean;
  readonly current_revision: string | null;
  readonly direct_membership_count: number;
  readonly idle_transaction_timeout_ms: number;
  readonly lock_timeout_ms: number;
  readonly minimum_runtime_revision: string | null;
  readonly private_schema_usage: boolean;
  readonly role_bypass_rls: boolean;
  readonly role_can_login: boolean;
  readonly role_connection_limit: number;
  readonly role_create_database: boolean;
  readonly role_create_role: boolean;
  readonly role_inherit: boolean;
  readonly role_replication: boolean;
  readonly role_superuser: boolean;
  readonly schema_metadata_select: boolean;
  readonly statement_timeout_ms: number;
}

export async function provisionBackupDatabaseLogin(
  config: BackupDatabaseProvisioningConfig,
): Promise<void> {
  const owner = new Client({
    application_name: "provena_backup_login_provisioning",
    connectionString: config.directUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await owner.connect();
    await owner.query("begin");
    try {
      await owner.query("set local lock_timeout = '2s'");
      await owner.query("set local statement_timeout = '30s'");
      await owner.query("set local password_encryption = 'scram-sha-256'");
      await owner.query(
        "select pg_catalog.set_config('provena.backup_password', $1, true)",
        [config.password],
      );
      await owner.query(backupLoginProvisioningSql);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  } finally {
    await owner.end();
  }

  const backup = new Client({
    application_name: "provena_backup_login_verification",
    connectionString: config.backupUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await backup.connect();
    const result = await backup.query<BackupLoginHealthRow>(
      `select
         login_role.rolcanlogin as role_can_login,
         login_role.rolsuper as role_superuser,
         login_role.rolcreatedb as role_create_database,
         login_role.rolcreaterole as role_create_role,
         login_role.rolinherit as role_inherit,
         login_role.rolreplication as role_replication,
         login_role.rolbypassrls as role_bypass_rls,
         login_role.rolconnlimit as role_connection_limit,
         (
           select pg_catalog.count(*)::integer
           from pg_catalog.pg_auth_members as membership
           where membership.member = login_role.oid
         ) as direct_membership_count,
         exists (
           select 1
           from pg_catalog.pg_auth_members as membership
           inner join pg_catalog.pg_roles as granted_role
             on granted_role.oid = membership.roleid
           where membership.member = login_role.oid
             and granted_role.rolname = 'provena_backup'
             and not membership.admin_option
             and membership.inherit_option
             and not membership.set_option
         ) as backup_membership,
         pg_catalog.has_schema_privilege(
           current_user,
           'private',
           'USAGE'
         ) as private_schema_usage,
         pg_catalog.has_table_privilege(
           current_user,
           'app.schema_revisions',
           'SELECT'
         ) as schema_metadata_select,
         state.current_revision,
         state.minimum_runtime_revision,
         (extract(epoch from current_setting('statement_timeout')::interval) * 1000)::integer
           as statement_timeout_ms,
         (extract(epoch from current_setting('lock_timeout')::interval) * 1000)::integer
           as lock_timeout_ms,
         (extract(epoch from current_setting('idle_in_transaction_session_timeout')::interval) * 1000)::integer
           as idle_transaction_timeout_ms
       from pg_catalog.pg_roles as login_role
       cross join app.current_backup_schema_state() as state
       where login_role.rolname = current_user`,
    );
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      row?.role_can_login !== true ||
      row.role_superuser !== false ||
      row.role_create_database !== false ||
      row.role_create_role !== false ||
      row.role_inherit !== true ||
      row.role_replication !== false ||
      row.role_bypass_rls !== false ||
      row.role_connection_limit !== 1 ||
      row.direct_membership_count !== 1 ||
      row.backup_membership !== true ||
      row.private_schema_usage !== false ||
      row.schema_metadata_select !== false ||
      row.current_revision !== MAX_SCHEMA_REVISION ||
      row.minimum_runtime_revision !== MINIMUM_RUNTIME_SCHEMA_REVISION ||
      row.statement_timeout_ms !== 1_500_000 ||
      row.lock_timeout_ms !== 5_000 ||
      row.idle_transaction_timeout_ms !== 300_000
    ) {
      throw new Error(failureMessage);
    }
    verifyDatabaseBackupClassification(
      readProductionBackupClassification(),
      await readDatabaseTableInventory(backup),
    );
  } finally {
    await backup.end();
  }
}

interface ProvisioningDependencies {
  readonly loadConfig: () => BackupDatabaseProvisioningConfig;
  readonly provision: (
    config: BackupDatabaseProvisioningConfig,
  ) => Promise<void>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export async function runBackupDatabaseProvisioningCli(
  arguments_: readonly string[],
  dependencies: ProvisioningDependencies,
): Promise<number> {
  const normalized =
    arguments_[0] === "--" ? arguments_.slice(1) : [...arguments_];
  if (normalized.length !== 1 || normalized[0] !== "production") {
    dependencies.stderr("Usage: pnpm backup:database:provision -- production");
    return 2;
  }
  try {
    const config = dependencies.loadConfig();
    await dependencies.provision(config);
    dependencies.stdout("Production backup database login provisioned.");
    return 0;
  } catch {
    dependencies.stderr(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runBackupDatabaseProvisioningCli(process.argv.slice(2), {
    loadConfig: loadBackupDatabaseProvisioningConfig,
    provision: provisionBackupDatabaseLogin,
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
