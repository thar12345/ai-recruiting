import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import { verifiedPostgresConnection } from "@provena/database/transport-security";

const failureMessage = "Staging ready-pool admission failed.";
const usageMessage =
  "Usage: pnpm outreach:admit-staging-ready-pool --environment staging --confirm-staging-project-ref <project-ref> --role-id <uuid> --actor-member-id <uuid> --candidacy-id <uuid> --candidacy-id <uuid> --candidacy-id <uuid>";
const projectRefPattern = /^[a-z0-9]{20}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const replayNamespace = "provena:staging-ready-pool-admission:v1";

export interface StagingReadyPoolArguments {
  readonly actorMemberId: string;
  readonly candidacyIds: readonly [string, string, string];
  readonly confirmedProjectRef: string;
  readonly environment: "staging";
  readonly roleId: string;
}

export interface StagingReadyPoolConfig {
  readonly directUrl: string;
  readonly environment: "staging";
  readonly projectRef: string;
}

export interface StagingReadyPoolResult {
  readonly alreadyApprovedCount: number;
  readonly approvedCount: 3;
  readonly transitionedCount: number;
}

interface DatabaseClient {
  readonly connect: () => Promise<void>;
  readonly end: () => Promise<void>;
  readonly query: (
    statement: string,
    parameters?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

interface CliDependencies {
  readonly admit: (
    config: StagingReadyPoolConfig,
    arguments_: StagingReadyPoolArguments,
  ) => Promise<StagingReadyPoolResult>;
  readonly loadConfig: () => StagingReadyPoolConfig;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

interface EnvironmentVariables {
  readonly DIRECT_URL?: string | undefined;
  readonly PRODUCTION_SUPABASE_PROJECT_REF?: string | undefined;
  readonly STAGING_SUPABASE_PROJECT_REF?: string | undefined;
  readonly SUPABASE_PROJECT_REF?: string | undefined;
  readonly SUPABASE_REGION?: string | undefined;
}

function readEnvironment(): EnvironmentVariables {
  return {
    DIRECT_URL: process.env.DIRECT_URL,
    PRODUCTION_SUPABASE_PROJECT_REF:
      process.env.PRODUCTION_SUPABASE_PROJECT_REF,
    STAGING_SUPABASE_PROJECT_REF: process.env.STAGING_SUPABASE_PROJECT_REF,
    SUPABASE_PROJECT_REF: process.env.SUPABASE_PROJECT_REF,
    SUPABASE_REGION: process.env.SUPABASE_REGION,
  };
}

function decoded(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

function parseDatabaseUrl(value: string): URL | undefined {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "postgres:" || parsed.protocol === "postgresql:"
      ? parsed
      : undefined;
  } catch {
    return undefined;
  }
}

function validHostedOwnerUrl(parsed: URL): boolean {
  const username = decoded(parsed.username);
  const password = decoded(parsed.password);
  const sslModes = parsed.searchParams.getAll("sslmode");
  const directEndpoint =
    username === "postgres" &&
    /^db[.][a-z0-9]{20}[.]supabase[.]co$/u.test(parsed.hostname);
  const sessionPooler =
    /^postgres[.][a-z0-9]{20}$/u.test(username ?? "") &&
    /^[a-z0-9-]+[.]pooler[.]supabase[.]com$/u.test(parsed.hostname);
  return (
    password !== undefined &&
    password !== "" &&
    password !== "fake-local-only" &&
    parsed.port === "5432" &&
    decoded(parsed.pathname.slice(1)) === "postgres" &&
    parsed.hash === "" &&
    parsed.searchParams.size === 1 &&
    sslModes.length === 1 &&
    new Set(["require", "verify-ca", "verify-full"]).has(sslModes[0] ?? "") &&
    (directEndpoint || sessionPooler)
  );
}

function hostedUrlMatchesProject(parsed: URL, projectRef: string): boolean {
  const username = decoded(parsed.username);
  return (
    (username === "postgres" &&
      parsed.hostname === `db.${projectRef}.supabase.co`) ||
    username === `postgres.${projectRef}`
  );
}

export function loadStagingReadyPoolConfig(
  environment: EnvironmentVariables,
): StagingReadyPoolConfig {
  const directUrl = environment.DIRECT_URL;
  const stagingProjectRef = environment.STAGING_SUPABASE_PROJECT_REF;
  const productionProjectRef = environment.PRODUCTION_SUPABASE_PROJECT_REF;
  const parsed =
    directUrl === undefined ? undefined : parseDatabaseUrl(directUrl);
  if (
    directUrl === undefined ||
    parsed === undefined ||
    !validHostedOwnerUrl(parsed) ||
    environment.SUPABASE_REGION !== "us-east-1" ||
    stagingProjectRef === undefined ||
    productionProjectRef === undefined ||
    !projectRefPattern.test(stagingProjectRef) ||
    !projectRefPattern.test(productionProjectRef) ||
    stagingProjectRef === productionProjectRef ||
    environment.SUPABASE_PROJECT_REF !== stagingProjectRef ||
    !hostedUrlMatchesProject(parsed, stagingProjectRef)
  ) {
    throw new Error(failureMessage);
  }
  return Object.freeze({
    directUrl,
    environment: "staging",
    projectRef: stagingProjectRef,
  });
}

function normalizedUuid(value: string | undefined): string | undefined {
  return value !== undefined && uuidPattern.test(value)
    ? value.toLowerCase()
    : undefined;
}

export function parseStagingReadyPoolArguments(
  arguments_: readonly string[],
): StagingReadyPoolArguments | undefined {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  if (normalized.length !== 14) return undefined;

  let environment: string | undefined;
  let confirmedProjectRef: string | undefined;
  let roleId: string | undefined;
  let actorMemberId: string | undefined;
  const candidacyIds: string[] = [];
  for (let index = 0; index < normalized.length; index += 2) {
    const name = normalized[index];
    const value = normalized[index + 1];
    if (value === undefined) return undefined;
    if (name === "--candidacy-id") {
      candidacyIds.push(value);
    } else if (
      name === "--confirm-staging-project-ref" &&
      confirmedProjectRef === undefined
    ) {
      confirmedProjectRef = value;
    } else if (name === "--environment" && environment === undefined) {
      environment = value;
    } else if (name === "--role-id" && roleId === undefined) {
      roleId = value;
    } else if (name === "--actor-member-id" && actorMemberId === undefined) {
      actorMemberId = value;
    } else {
      return undefined;
    }
  }

  const parsedRoleId = normalizedUuid(roleId);
  const parsedActorMemberId = normalizedUuid(actorMemberId);
  const parsedCandidacyIds = candidacyIds.map((value) => normalizedUuid(value));
  if (
    environment !== "staging" ||
    confirmedProjectRef === undefined ||
    !projectRefPattern.test(confirmedProjectRef) ||
    parsedRoleId === undefined ||
    parsedActorMemberId === undefined ||
    parsedCandidacyIds.length !== 3 ||
    parsedCandidacyIds.some((value) => value === undefined) ||
    new Set(parsedCandidacyIds).size !== 3
  ) {
    return undefined;
  }

  return Object.freeze({
    actorMemberId: parsedActorMemberId,
    candidacyIds: Object.freeze(parsedCandidacyIds) as readonly [
      string,
      string,
      string,
    ],
    confirmedProjectRef,
    environment: "staging",
    roleId: parsedRoleId,
  });
}

export function stagingReadyPoolClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_staging_ready_pool_admission",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

export function deriveReadyPoolReplaySourceId(
  roleId: string,
  candidacyId: string,
): string {
  const hex = createHash("sha256")
    .update(`${replayNamespace}:${roleId}:${candidacyId}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20)}`;
}

export async function admitStagingReadyPool(
  config: StagingReadyPoolConfig,
  arguments_: StagingReadyPoolArguments,
  createClient: (connectionString: string) => DatabaseClient = (
    connectionString,
  ) => {
    const client = new Client(stagingReadyPoolClientConfig(connectionString));
    return {
      connect: async () => {
        await client.connect();
      },
      end: async () => client.end(),
      query: async (statement, parameters) => {
        const result =
          parameters === undefined
            ? await client.query<Record<string, unknown>>(statement)
            : await client.query<Record<string, unknown>>(statement, [
                ...parameters,
              ]);
        return { rows: result.rows };
      },
    };
  },
): Promise<StagingReadyPoolResult> {
  if (
    config.environment !== "staging" ||
    config.projectRef !== arguments_.confirmedProjectRef ||
    normalizedUuid(arguments_.roleId) !== arguments_.roleId ||
    normalizedUuid(arguments_.actorMemberId) !== arguments_.actorMemberId ||
    arguments_.candidacyIds.length !== 3 ||
    arguments_.candidacyIds.some(
      (candidacyId) => normalizedUuid(candidacyId) !== candidacyId,
    ) ||
    new Set(arguments_.candidacyIds).size !== 3
  ) {
    throw new Error(failureMessage);
  }
  const client = createClient(config.directUrl);
  let connected = false;
  let transactionStarted = false;
  try {
    await client.connect();
    connected = true;
    await client.query("begin");
    transactionStarted = true;
    await client.query("set local role provena_migrator");
    await client.query("set local search_path = ''");
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local statement_timeout = '10s'");
    await client.query(
      "lock table app.candidacies in share row exclusive mode",
    );

    const scope = await client.query(
      `select role.company_id::text as company_id
       from app.roles as role
       join app.companies as company
         on company.id = role.company_id and company.status = 'active'
       cross join app.members as member
       where role.id = $1::pg_catalog.uuid
         and role.status = 'active'::app.role_status
         and member.id = $2::pg_catalog.uuid
         and member.status = 'active'
       for share of role, company, member`,
      [arguments_.roleId, arguments_.actorMemberId],
    );
    if (
      scope.rows.length !== 1 ||
      typeof scope.rows[0]?.company_id !== "string"
    ) {
      throw new Error(failureMessage);
    }

    const candidates = await client.query(
      `select candidacy.id::text as candidacy_id,
              candidacy.role_id::text as role_id,
              candidacy.current_pipeline_state::text as pipeline_state,
              candidacy.lock_version::text as lock_version
       from app.candidacies as candidacy
       where candidacy.id = any($1::pg_catalog.uuid[])
       order by candidacy.id
       for update`,
      [arguments_.candidacyIds],
    );
    if (
      candidates.rows.length !== 3 ||
      candidates.rows.some(
        (row) =>
          typeof row.candidacy_id !== "string" ||
          !arguments_.candidacyIds.includes(row.candidacy_id) ||
          row.role_id !== arguments_.roleId ||
          (row.pipeline_state !== "surfaced" &&
            row.pipeline_state !== "cpl_approved") ||
          typeof row.lock_version !== "string" ||
          !/^\d+$/u.test(row.lock_version),
      )
    ) {
      throw new Error(failureMessage);
    }

    let transitionedCount = 0;
    for (const candidate of candidates.rows) {
      if (candidate.pipeline_state === "cpl_approved") continue;
      const candidacyId = String(candidate.candidacy_id);
      const transition = await client.query(
        `select result.outcome
         from private.transition_candidate(
           $1::pg_catalog.uuid,
           'cpl_approved'::app.candidate_pipeline_state,
           'member'::app.actor_kind,
           $2::pg_catalog.uuid,
           null::pg_catalog.uuid,
           null::pg_catalog.uuid,
           null::pg_catalog.uuid,
           'staging_ready_pool_operator_v1'::pg_catalog.text,
           $3::pg_catalog.uuid,
           null::pg_catalog.text,
           $4::pg_catalog.int8,
           null::pg_catalog.timestamptz,
           null::pg_catalog.uuid,
           null::pg_catalog.uuid,
           null::pg_catalog.jsonb
         ) as result`,
        [
          candidacyId,
          arguments_.actorMemberId,
          deriveReadyPoolReplaySourceId(arguments_.roleId, candidacyId),
          candidate.lock_version,
        ],
      );
      if (
        transition.rows.length !== 1 ||
        (transition.rows[0]?.outcome !== "transitioned" &&
          transition.rows[0]?.outcome !== "already_applied")
      ) {
        throw new Error(failureMessage);
      }
      transitionedCount +=
        transition.rows[0]?.outcome === "transitioned" ? 1 : 0;
    }

    const postcondition = await client.query(
      `select
         pg_catalog.count(*)::integer as total_approved_count,
         pg_catalog.count(*) filter (
           where candidacy.id = any($1::pg_catalog.uuid[])
         )::integer as selected_approved_count
       from app.candidacies as candidacy
       where candidacy.role_id = $2::pg_catalog.uuid
         and candidacy.current_pipeline_state = 'cpl_approved'::app.candidate_pipeline_state`,
      [arguments_.candidacyIds, arguments_.roleId],
    );
    if (
      postcondition.rows.length !== 1 ||
      postcondition.rows[0]?.selected_approved_count !== 3 ||
      postcondition.rows[0]?.total_approved_count !== 3
    ) {
      throw new Error(failureMessage);
    }

    await client.query("commit");
    transactionStarted = false;
    return Object.freeze({
      alreadyApprovedCount: 3 - transitionedCount,
      approvedCount: 3,
      transitionedCount,
    });
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

export async function runStagingReadyPoolCli(
  arguments_: readonly string[],
  dependencies: CliDependencies,
): Promise<number> {
  const parsed = parseStagingReadyPoolArguments(arguments_);
  if (parsed === undefined) {
    dependencies.stderr(usageMessage);
    return 2;
  }
  try {
    const result = await dependencies.admit(dependencies.loadConfig(), parsed);
    dependencies.stdout(
      `Staging ready-pool admission completed: ${result.approvedCount} approved (${result.transitionedCount} transitioned, ${result.alreadyApprovedCount} already approved).`,
    );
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
  void runStagingReadyPoolCli(process.argv.slice(2), {
    admit: admitStagingReadyPool,
    loadConfig: () => loadStagingReadyPoolConfig(readEnvironment()),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
