import { pathToFileURL } from "node:url";

import {
  loadDatasetDatabaseProvisioningConfig,
  type DatasetDatabaseProvisioningConfig,
} from "../../packages/config/src/dataset.js";
import { Client, type ClientConfig } from "pg";

import { verifiedPostgresConnection } from "@provena/database/transport-security";

import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import {
  readDatasetColumnInventory,
  readTrainingDatasetColumnClassification,
  verifyTrainingDatasetColumnClassification,
  type TrainingDatasetColumnClassification,
} from "./classification.js";

const failureMessage = "Production dataset reader login provisioning failed.";
const usageMessage =
  "Usage: pnpm dataset:database:provision -- production [--revoke]";

/**
 * Creates or refreshes the only login that may assume the training dataset
 * reader. It holds one session at a time and expires four hours after the
 * owner transaction starts, so a forgotten credential stops working the same
 * day. The password and expiry come from transaction-local settings, never
 * from SQL text.
 */
export const datasetLoginProvisioningSql = `
do $provision$
begin
  if exists (
    select 1
    from pg_catalog.pg_roles as role_row
    where role_row.rolname = 'provena_dataset_reader_login'
      and (
        role_row.rolsuper
        or role_row.rolcreatedb
        or role_row.rolcreaterole
        or role_row.rolreplication
        or role_row.rolbypassrls
      )
  ) then
    raise exception 'dataset reader login has elevated attributes';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_auth_members as membership
    inner join pg_catalog.pg_roles as granted_role
      on granted_role.oid = membership.roleid
    inner join pg_catalog.pg_roles as member_role
      on member_role.oid = membership.member
    where (
      member_role.rolname = 'provena_dataset_reader_login'
      and (
        granted_role.rolname <> 'provena_dataset_reader'
        or membership.admin_option
        or not membership.inherit_option
        or membership.set_option
      )
    )
      or (
        granted_role.rolname = 'provena_dataset_reader_login'
        and not (
          member_role.rolname = 'postgres'
          and membership.admin_option
          and not membership.inherit_option
          and not membership.set_option
        )
      )
  ) then
    raise exception 'dataset reader login has unexpected memberships';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_roles as role_row
    where role_row.rolname = 'provena_dataset_reader_login'
  ) then
    create role provena_dataset_reader_login;
  end if;

  execute pg_catalog.format(
    'alter role provena_dataset_reader_login with login nocreatedb nocreaterole inherit connection limit 1 password %L valid until %L',
    pg_catalog.current_setting('provena.dataset_password'),
    pg_catalog.now() + interval '4 hours'
  );
end
$provision$;

revoke provena_dataset_reader from provena_dataset_reader_login;
grant provena_dataset_reader to provena_dataset_reader_login
  with admin false, inherit true, set false;

alter role provena_dataset_reader_login reset all;
alter role provena_dataset_reader_login set statement_timeout = '25min';
alter role provena_dataset_reader_login set lock_timeout = '5s';
alter role provena_dataset_reader_login
  set idle_in_transaction_session_timeout = '30min';
`.trim();

/**
 * Ends the login's authority without dropping it. ALTER ROLE does not end a
 * session that is already open, so revocation refuses while one is, rather
 * than reporting a revocation an open export would outlive.
 */
export const datasetLoginRevocationSql = `
do $revoke$
begin
  if exists (
    select 1
    from pg_catalog.pg_stat_activity as activity
    where activity.usename = 'provena_dataset_reader_login'
  ) then
    raise exception 'dataset reader login has an open session';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_roles as role_row
    where role_row.rolname = 'provena_dataset_reader_login'
  ) then
    execute 'alter role provena_dataset_reader_login with nologin password null valid until ''-infinity''';
    execute 'revoke provena_dataset_reader from provena_dataset_reader_login';
    execute 'alter role provena_dataset_reader_login reset all';
  end if;
end
$revoke$;
`.trim();

const datasetLoginRevocationCheckSql = `
select
  coalesce(bool_or(role_row.rolcanlogin), false) as role_can_login,
  (
    select pg_catalog.count(*)::integer
    from pg_catalog.pg_auth_members as membership
    inner join pg_catalog.pg_roles as member_role
      on member_role.oid = membership.member
    where member_role.rolname = 'provena_dataset_reader_login'
  ) as direct_membership_count
from pg_catalog.pg_roles as role_row
where role_row.rolname = 'provena_dataset_reader_login'
`.trim();

export const datasetLoginHealthSql = `
select
  login_role.rolcanlogin as role_can_login,
  login_role.rolsuper as role_superuser,
  login_role.rolcreatedb as role_create_database,
  login_role.rolcreaterole as role_create_role,
  login_role.rolinherit as role_inherit,
  login_role.rolreplication as role_replication,
  login_role.rolbypassrls as role_bypass_rls,
  login_role.rolconnlimit as role_connection_limit,
  (
    login_role.rolvaliduntil > pg_catalog.now()
    and login_role.rolvaliduntil <= pg_catalog.now() + interval '4 hours'
  ) as role_valid_until_bounded,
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
      and granted_role.rolname = 'provena_dataset_reader'
      and not membership.admin_option
      and membership.inherit_option
      and not membership.set_option
  ) as dataset_reader_membership,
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
  pg_catalog.has_function_privilege(
    current_user,
    'private.record_training_dataset_release(uuid, timestamptz, text, text, text, text, integer, integer, integer, text, text, jsonb, jsonb, text)',
    'EXECUTE'
  ) as release_door_execute,
  pg_catalog.has_function_privilege(
    current_user,
    'private.company_training_use_allowed_at(uuid, timestamptz)',
    'EXECUTE'
  ) as consent_helper_execute,
  pg_catalog.has_function_privilege(
    current_user,
    'private.current_schema_state()',
    'EXECUTE'
  ) as runtime_schema_state_execute,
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
where login_role.rolname = current_user
`.trim();

export const datasetLoginPeopleProbeSql = "select id from app.people limit 0";

export interface DatasetLoginHealthRow {
  readonly consent_helper_execute: boolean;
  readonly current_revision: string | null;
  readonly dataset_reader_membership: boolean;
  readonly direct_membership_count: number;
  readonly idle_transaction_timeout_ms: number;
  readonly lock_timeout_ms: number;
  readonly minimum_runtime_revision: string | null;
  readonly private_schema_usage: boolean;
  readonly release_door_execute: boolean;
  readonly role_bypass_rls: boolean;
  readonly role_can_login: boolean;
  readonly role_connection_limit: number;
  readonly role_create_database: boolean;
  readonly role_create_role: boolean;
  readonly role_inherit: boolean;
  readonly role_replication: boolean;
  readonly role_superuser: boolean;
  readonly role_valid_until_bounded: boolean;
  readonly runtime_schema_state_execute: boolean;
  readonly schema_metadata_select: boolean;
  readonly statement_timeout_ms: number;
}

export function datasetLoginHealthIsExpected(
  rows: readonly DatasetLoginHealthRow[],
): boolean {
  const row = rows[0];
  return (
    rows.length === 1 &&
    row?.role_can_login === true &&
    row.role_superuser === false &&
    row.role_create_database === false &&
    row.role_create_role === false &&
    row.role_inherit === true &&
    row.role_replication === false &&
    row.role_bypass_rls === false &&
    row.role_connection_limit === 1 &&
    row.role_valid_until_bounded === true &&
    row.direct_membership_count === 1 &&
    row.dataset_reader_membership === true &&
    row.private_schema_usage === true &&
    row.schema_metadata_select === false &&
    row.release_door_execute === true &&
    row.consent_helper_execute === true &&
    row.runtime_schema_state_execute === false &&
    row.current_revision === MAX_SCHEMA_REVISION &&
    row.minimum_runtime_revision === MINIMUM_RUNTIME_SCHEMA_REVISION &&
    row.statement_timeout_ms === 1_500_000 &&
    row.lock_timeout_ms === 5_000 &&
    row.idle_transaction_timeout_ms === 1_800_000
  );
}

export function datasetLoginClientConfig(
  connectionString: string,
  applicationName: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: applicationName,
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

function hasSqlState(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

export type DatasetLoginSession = Pick<Client, "end" | "query">;

export interface DatasetLoginSessions {
  /** Opens a connected session; the caller ends it. */
  readonly open: (
    connectionString: string,
    applicationName: string,
  ) => Promise<DatasetLoginSession>;
  readonly readClassification: () => TrainingDatasetColumnClassification;
}

async function openVerifiedSession(
  connectionString: string,
  applicationName: string,
): Promise<DatasetLoginSession> {
  const client = new Client(
    datasetLoginClientConfig(connectionString, applicationName),
  );
  try {
    await client.connect();
  } catch (error) {
    await client.end().catch(() => undefined);
    throw error;
  }
  return client;
}

const verifiedSessions: DatasetLoginSessions = Object.freeze({
  open: openVerifiedSession,
  readClassification: readTrainingDatasetColumnClassification,
});

async function withOwnerTransaction(
  sessions: DatasetLoginSessions,
  directUrl: string,
  applicationName: string,
  run: (owner: DatasetLoginSession) => Promise<void>,
): Promise<void> {
  const owner = await sessions.open(directUrl, applicationName);
  try {
    await owner.query("begin");
    try {
      await owner.query("set local lock_timeout = '2s'");
      await owner.query("set local statement_timeout = '30s'");
      await run(owner);
      await owner.query("commit");
    } catch (error) {
      await owner.query("rollback").catch(() => undefined);
      throw error;
    }
  } finally {
    await owner.end();
  }
}

async function verifySecondSessionRefused(
  sessions: DatasetLoginSessions,
  datasetUrl: string,
): Promise<void> {
  let second: DatasetLoginSession;
  try {
    second = await sessions.open(
      datasetUrl,
      "provena_dataset_reader_login_limit_verification",
    );
  } catch {
    return;
  }
  await second.end().catch(() => undefined);
  throw new Error(failureMessage);
}

export async function provisionDatasetDatabaseLogin(
  config: DatasetDatabaseProvisioningConfig,
  sessions: DatasetLoginSessions = verifiedSessions,
): Promise<void> {
  await withOwnerTransaction(
    sessions,
    config.directUrl,
    "provena_dataset_reader_login_provisioning",
    async (owner) => {
      await owner.query("set local password_encryption = 'scram-sha-256'");
      await owner.query(
        "select pg_catalog.set_config('provena.dataset_password', $1, true)",
        [config.password],
      );
      await owner.query(datasetLoginProvisioningSql);
    },
  );

  const reader = await sessions.open(
    config.datasetUrl,
    "provena_dataset_reader_login_verification",
  );
  try {
    const health = await reader.query<DatasetLoginHealthRow>(
      datasetLoginHealthSql,
    );
    if (!datasetLoginHealthIsExpected(health.rows)) {
      throw new Error(failureMessage);
    }
    try {
      await reader.query(datasetLoginPeopleProbeSql);
      throw new Error(failureMessage);
    } catch (error) {
      if (!hasSqlState(error, "42501")) throw error;
    }
    verifyTrainingDatasetColumnClassification(
      sessions.readClassification(),
      await readDatasetColumnInventory(reader),
    );
    // The verification session stays open so the limit of one is proven live.
    await verifySecondSessionRefused(sessions, config.datasetUrl);
  } finally {
    await reader.end();
  }
}

export async function revokeDatasetDatabaseLogin(
  config: DatasetDatabaseProvisioningConfig,
  sessions: DatasetLoginSessions = verifiedSessions,
): Promise<void> {
  await withOwnerTransaction(
    sessions,
    config.directUrl,
    "provena_dataset_reader_login_revocation",
    async (owner) => {
      await owner.query(datasetLoginRevocationSql);
      const check = await owner.query<{
        readonly direct_membership_count: number;
        readonly role_can_login: boolean;
      }>(datasetLoginRevocationCheckSql);
      const row = check.rows[0];
      if (
        check.rows.length !== 1 ||
        row?.role_can_login !== false ||
        row.direct_membership_count !== 0
      ) {
        throw new Error(failureMessage);
      }
    },
  );
}

interface ProvisioningDependencies {
  readonly loadConfig: () => DatasetDatabaseProvisioningConfig;
  readonly provision: (
    config: DatasetDatabaseProvisioningConfig,
  ) => Promise<void>;
  readonly revoke: (config: DatasetDatabaseProvisioningConfig) => Promise<void>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export async function runDatasetDatabaseProvisioningCli(
  arguments_: readonly string[],
  dependencies: ProvisioningDependencies,
): Promise<number> {
  const normalized =
    arguments_[0] === "--" ? arguments_.slice(1) : [...arguments_];
  const revoke = normalized.length === 2 && normalized[1] === "--revoke";
  if (normalized[0] !== "production" || (normalized.length !== 1 && !revoke)) {
    dependencies.stderr(usageMessage);
    return 2;
  }
  try {
    const config = dependencies.loadConfig();
    if (revoke) {
      await dependencies.revoke(config);
      dependencies.stdout("Production dataset reader login revoked.");
    } else {
      await dependencies.provision(config);
      dependencies.stdout("Production dataset reader login provisioned.");
    }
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
  void runDatasetDatabaseProvisioningCli(process.argv.slice(2), {
    loadConfig: loadDatasetDatabaseProvisioningConfig,
    provision: (config) => provisionDatasetDatabaseLogin(config),
    revoke: (config) => revokeDatasetDatabaseLogin(config),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
