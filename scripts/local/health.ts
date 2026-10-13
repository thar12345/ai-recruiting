import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { createDatabase } from "../../packages/database/src/client.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";
import {
  createLocalEnvironmentBundle,
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
  type LocalEnvironmentBundle,
  type LocalSupabasePublicEnvironment,
} from "./environment.js";
import {
  readDatabaseTableInventory,
  readProductionBackupClassification,
  verifyDatabaseBackupClassification,
} from "../backup/classification.js";
import {
  readDatasetColumnInventory,
  readTrainingDatasetColumnClassification,
  verifyTrainingDatasetColumnClassification,
} from "../dataset/classification.js";

const healthFailureMessage = "The local infrastructure health check failed.";

export class LocalFoundationHealthError extends Error {
  constructor() {
    super(healthFailureMessage);
    this.name = "LocalFoundationHealthError";
  }
}

export const localRuntimeProvisioningSql = `
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';
set local password_encryption = 'scram-sha-256';

do $provision$
declare
  mapping record;
begin
  for mapping in
    select *
    from (
      values
        ('provena_web_login', 'provena_web'),
        ('provena_worker_login', 'provena_worker')
    ) as mappings(login_name, group_name)
  loop
    if exists (
      select 1
      from pg_catalog.pg_roles as role_row
      where role_row.rolname = mapping.login_name
        and (
          role_row.rolsuper
          or role_row.rolcreatedb
          or role_row.rolcreaterole
          or role_row.rolreplication
          or role_row.rolbypassrls
        )
    ) then
      raise exception 'local runtime login has elevated attributes';
    end if;

    if exists (
      select 1
      from pg_catalog.pg_auth_members as membership
      inner join pg_catalog.pg_roles as granted_role
        on granted_role.oid = membership.roleid
      inner join pg_catalog.pg_roles as member_role
        on member_role.oid = membership.member
      where (
        member_role.rolname = mapping.login_name
        and granted_role.rolname <> mapping.group_name
      )
        or (
          granted_role.rolname = mapping.login_name
          and not (
            member_role.rolname = 'postgres'
            and membership.admin_option
            and not membership.inherit_option
            and not membership.set_option
          )
        )
    ) then
      raise exception 'local runtime login has unexpected memberships';
    end if;

    if not exists (
      select 1
      from pg_catalog.pg_roles as role_row
      where role_row.rolname = mapping.login_name
    ) then
      execute pg_catalog.format('create role %I', mapping.login_name);
    end if;
  end loop;
end
$provision$;

alter role provena_web_login
  with login nocreatedb nocreaterole inherit noreplication
  nobypassrls connection limit -1 password 'fake-local-only'
  valid until 'infinity';
alter role provena_worker_login
  with login nocreatedb nocreaterole inherit noreplication
  nobypassrls connection limit -1 password 'fake-local-only'
  valid until 'infinity';

grant provena_web to provena_web_login
  with admin false, inherit true, set false;
grant provena_worker to provena_worker_login
  with admin false, inherit true, set false;

alter role provena_web_login reset all;
alter role provena_web_login set statement_timeout = '10s';
alter role provena_web_login set lock_timeout = '2s';
alter role provena_web_login
  set idle_in_transaction_session_timeout = '10s';

alter role provena_worker_login reset all;
alter role provena_worker_login set statement_timeout = '60s';
alter role provena_worker_login
  set idle_in_transaction_session_timeout = '60s';

commit;
`;

interface RuntimeProfile {
  readonly group: "provena_web" | "provena_worker";
  readonly idleTransactionTimeout: number;
  readonly lockTimeout: number;
  readonly login: "provena_web_login" | "provena_worker_login";
  readonly runtime: "web" | "worker";
  readonly statementTimeout: number;
  readonly url: string;
}

const runtimeProfiles: readonly RuntimeProfile[] = [
  {
    group: "provena_web",
    idleTransactionTimeout: 10_000,
    lockTimeout: 2_000,
    login: "provena_web_login",
    runtime: "web",
    statementTimeout: 10_000,
    url: localWebDatabaseUrl,
  },
  {
    group: "provena_worker",
    idleTransactionTimeout: 60_000,
    lockTimeout: 0,
    login: "provena_worker_login",
    runtime: "worker",
    statementTimeout: 60_000,
    url: localWorkerDatabaseUrl,
  },
];

interface RuntimeHealthRow {
  readonly current_revision: string | null;
  readonly direct_membership_count: number;
  readonly effective_membership_count: number;
  readonly expected_direct_membership: boolean;
  readonly idle_transaction_timeout_ms: number;
  readonly lock_timeout_ms: number;
  readonly login: string;
  readonly minimum_runtime_revision: string | null;
  readonly role_bypass_rls: boolean;
  readonly role_can_login: boolean;
  readonly role_connection_limit: number;
  readonly role_create_database: boolean;
  readonly role_create_role: boolean;
  readonly role_inherit: boolean;
  readonly role_replication: boolean;
  readonly role_superuser: boolean;
  readonly statement_timeout_ms: number;
}

export function parseLocalSupabasePublicStatus(
  output: string,
): LocalSupabasePublicEnvironment {
  try {
    const parsed: unknown = JSON.parse(output);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new LocalFoundationHealthError();
    }
    const status = parsed as Record<string, unknown>;
    if (
      typeof status.API_URL !== "string" ||
      typeof status.PUBLISHABLE_KEY !== "string"
    ) {
      throw new LocalFoundationHealthError();
    }
    return { publishableKey: status.PUBLISHABLE_KEY, url: status.API_URL };
  } catch {
    throw new LocalFoundationHealthError();
  }
}

async function provisionRuntimeLogins(): Promise<void> {
  const client = new Client({
    application_name: "provena_local_setup",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await client.connect();
    await client.query(localRuntimeProvisioningSql);
  } finally {
    await client.end();
  }
}

async function verifyBackupClassification(): Promise<void> {
  const client = new Client({
    application_name: "provena_local_backup_classification",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await client.connect();
    const classification = readProductionBackupClassification();
    verifyDatabaseBackupClassification(
      classification,
      await readDatabaseTableInventory(client),
    );
    const storage = await client.query<{ readonly name: string }>(
      `select bucket.id::text as name
       from storage.buckets as bucket
       order by bucket.id collate pg_catalog."C" asc`,
    );
    if (
      storage.rows.map(({ name }) => name).join("\n") !==
      classification.storageBuckets.map(({ name }) => name).join("\n")
    ) {
      throw new Error("The production backup classification is incomplete.");
    }
  } finally {
    await client.end();
  }
}

async function verifyTrainingDatasetClassification(): Promise<void> {
  const client = new Client({
    application_name: "provena_local_training_dataset_classification",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await client.connect();
    verifyTrainingDatasetColumnClassification(
      readTrainingDatasetColumnClassification(),
      await readDatasetColumnInventory(client),
    );
  } finally {
    await client.end();
  }
}

function hasSqlState(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

/** The dataset reader login is production-only; no local stack may hold it. */
async function verifyDatasetReaderLoginAbsent(): Promise<void> {
  const client = new Client({
    application_name: "provena_local_dataset_reader_login_absence",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await client.connect();
    const result = await client.query<{ readonly login_count: number }>(
      `select pg_catalog.count(*)::integer as login_count
       from pg_catalog.pg_roles as role_row
       where role_row.rolname = 'provena_dataset_reader_login'`,
    );
    if (result.rows.length !== 1 || result.rows[0]?.login_count !== 0) {
      throw new Error("The local stack holds the production dataset login.");
    }
  } finally {
    await client.end();
  }
}

async function verifyRuntimeProfile(profile: RuntimeProfile): Promise<void> {
  const database = createDatabase(profile.url, { runtime: profile.runtime });
  try {
    const compatibility = await database.checkSchemaCompatibility();
    if (
      compatibility.status !== "compatible" ||
      compatibility.currentRevision !== MAX_SCHEMA_REVISION ||
      compatibility.minimumRuntimeRevision !== MINIMUM_RUNTIME_SCHEMA_REVISION
    ) {
      throw new LocalFoundationHealthError();
    }
  } finally {
    await database.close();
  }

  const client = new Client({
    application_name: `provena_local_health_${profile.runtime}`,
    connectionString: profile.url,
    connectionTimeoutMillis: 10_000,
    query_timeout: profile.statementTimeout,
  });
  try {
    await client.connect();
    const result = await client.query<RuntimeHealthRow>(
      `select
        current_user::text as login,
        state.current_revision,
        state.minimum_runtime_revision,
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
        (
          select pg_catalog.count(*)::integer
          from pg_catalog.pg_roles as candidate_role
          where candidate_role.oid <> login_role.oid
            and pg_catalog.pg_has_role(
              login_role.oid,
              candidate_role.oid,
              'MEMBER'
            )
        ) as effective_membership_count,
        exists (
          select 1
          from pg_catalog.pg_auth_members as membership
          inner join pg_catalog.pg_roles as granted_role
            on granted_role.oid = membership.roleid
          where membership.member = login_role.oid
            and granted_role.rolname = $1
            and not membership.admin_option
            and membership.inherit_option
            and not membership.set_option
        ) as expected_direct_membership,
        (extract(epoch from current_setting('statement_timeout')::interval) * 1000)::integer
          as statement_timeout_ms,
        (extract(epoch from current_setting('lock_timeout')::interval) * 1000)::integer
          as lock_timeout_ms,
        (extract(epoch from current_setting('idle_in_transaction_session_timeout')::interval) * 1000)::integer
          as idle_transaction_timeout_ms
      from pg_catalog.pg_roles as login_role
      cross join private.current_schema_state() as state
      where login_role.rolname = current_user`,
      [profile.group],
    );
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      row?.login !== profile.login ||
      row.current_revision !== MAX_SCHEMA_REVISION ||
      row.minimum_runtime_revision !== MINIMUM_RUNTIME_SCHEMA_REVISION ||
      row.role_can_login !== true ||
      row.role_superuser !== false ||
      row.role_create_database !== false ||
      row.role_create_role !== false ||
      row.role_inherit !== true ||
      row.role_replication !== false ||
      row.role_bypass_rls !== false ||
      row.role_connection_limit !== -1 ||
      row.direct_membership_count !== 1 ||
      row.effective_membership_count !== 1 ||
      row.expected_direct_membership !== true ||
      row.statement_timeout_ms !== profile.statementTimeout ||
      row.lock_timeout_ms !== profile.lockTimeout ||
      row.idle_transaction_timeout_ms !== profile.idleTransactionTimeout
    ) {
      throw new LocalFoundationHealthError();
    }

    try {
      await client.query("select revision from app.schema_revisions limit 1");
      throw new LocalFoundationHealthError();
    } catch (error) {
      if (!hasSqlState(error, "42501")) throw error;
    }
  } finally {
    await client.end();
  }
}

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready") {
    throw new LocalFoundationHealthError();
  }
}

export async function verifyLocalFoundation(
  options: { readonly provision?: boolean } = {},
): Promise<LocalEnvironmentBundle> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new LocalFoundationHealthError();

  let bundle: LocalEnvironmentBundle | undefined;
  let failed = false;
  try {
    await requireReadyTopology(prepared.session.runtime);
    const status = prepared.session.runtime.runSupabase("status");
    if (status.status !== 0 || typeof status.stdout !== "string") {
      throw new LocalFoundationHealthError();
    }
    const publicEnvironment = parseLocalSupabasePublicStatus(status.stdout);
    bundle = createLocalEnvironmentBundle(publicEnvironment);

    if (options.provision === true) await provisionRuntimeLogins();
    await verifyBackupClassification();
    await verifyTrainingDatasetClassification();
    for (const profile of runtimeProfiles) await verifyRuntimeProfile(profile);
    await verifyDatasetReaderLoginAbsent();
    await requireReadyTopology(prepared.session.runtime);
  } catch {
    failed = true;
  }

  if (!prepared.session.dispose() || failed || bundle === undefined) {
    throw new LocalFoundationHealthError();
  }
  return bundle;
}

export async function runLocalFoundationHealthCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm local:health");
    return 2;
  }
  try {
    await verifyLocalFoundation();
    console.log("Local infrastructure health checks passed.");
    return 0;
  } catch {
    console.error(healthFailureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalFoundationHealthCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
