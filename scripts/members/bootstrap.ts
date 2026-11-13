import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import { verifiedPostgresConnection } from "@provena/database/transport-security";
import { normalizeMemberEmail } from "@provena/domain";

const failureMessage = "Member allowlist bootstrap failed.";
const usageMessage =
  "Usage: pnpm members:bootstrap --email <google-email> --environment <local|staging|production>";
const repository = "provena-eng/provena-os";
const projectRefPattern = /^[a-z0-9]{20}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export type MemberBootstrapEnvironment = "local" | "production" | "staging";

export interface MemberBootstrapConfig {
  readonly directUrl: string;
  readonly environment: MemberBootstrapEnvironment;
}

interface MemberBootstrapArguments {
  readonly email: string;
  readonly environment: MemberBootstrapEnvironment;
}

interface MemberBootstrapDatabaseClient {
  readonly connect: () => Promise<void>;
  readonly end: () => Promise<void>;
  readonly query: (
    statement: string,
    parameters?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

interface MemberBootstrapDependencies {
  readonly bootstrap: (
    config: MemberBootstrapConfig,
    email: string,
  ) => Promise<void>;
  readonly loadConfig: (
    environment: MemberBootstrapEnvironment,
  ) => MemberBootstrapConfig;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

interface MemberBootstrapEnvironmentVariables {
  readonly DIRECT_URL?: string | undefined;
  readonly GITHUB_ACTIONS?: string | undefined;
  readonly GITHUB_EVENT_NAME?: string | undefined;
  readonly GITHUB_REF?: string | undefined;
  readonly GITHUB_REPOSITORY?: string | undefined;
  readonly PRODUCTION_SUPABASE_PROJECT_REF?: string | undefined;
  readonly PROVENA_GITHUB_ENVIRONMENT?: string | undefined;
  readonly STAGING_SUPABASE_PROJECT_REF?: string | undefined;
  readonly SUPABASE_PROJECT_REF?: string | undefined;
  readonly SUPABASE_REGION?: string | undefined;
}

export function readEnvironment(): MemberBootstrapEnvironmentVariables {
  return {
    DIRECT_URL: process.env.DIRECT_URL,
    GITHUB_ACTIONS: process.env.GITHUB_ACTIONS,
    GITHUB_EVENT_NAME: process.env.GITHUB_EVENT_NAME,
    GITHUB_REF: process.env.GITHUB_REF,
    GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
    PRODUCTION_SUPABASE_PROJECT_REF:
      process.env.PRODUCTION_SUPABASE_PROJECT_REF,
    PROVENA_GITHUB_ENVIRONMENT: process.env.PROVENA_GITHUB_ENVIRONMENT,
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

function validLocalOwnerUrl(parsed: URL): boolean {
  const sslModes = parsed.searchParams.getAll("sslmode");
  return (
    parsed.username === "postgres" &&
    decoded(parsed.password) !== undefined &&
    decoded(parsed.password) !== "" &&
    parsed.hostname === "127.0.0.1" &&
    parsed.port === "54322" &&
    decoded(parsed.pathname.slice(1)) === "postgres" &&
    parsed.hash === "" &&
    (parsed.searchParams.size === 0 ||
      (parsed.searchParams.size === 1 && sslModes[0] === "disable"))
  );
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

function isApprovedProductionInvocation(
  environment: MemberBootstrapEnvironmentVariables,
): boolean {
  return (
    environment.GITHUB_ACTIONS === "true" &&
    environment.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    environment.GITHUB_REF === "refs/heads/production-release" &&
    environment.GITHUB_REPOSITORY === repository &&
    environment.PROVENA_GITHUB_ENVIRONMENT === "production"
  );
}

function validHostedProjectTarget(
  environmentName: Exclude<MemberBootstrapEnvironment, "local">,
  environment: MemberBootstrapEnvironmentVariables,
  parsed: URL,
): boolean {
  const stagingProjectRef = environment.STAGING_SUPABASE_PROJECT_REF;
  const productionProjectRef = environment.PRODUCTION_SUPABASE_PROJECT_REF;
  if (
    environment.SUPABASE_REGION !== "us-east-1" ||
    stagingProjectRef === undefined ||
    productionProjectRef === undefined ||
    !projectRefPattern.test(stagingProjectRef) ||
    !projectRefPattern.test(productionProjectRef) ||
    stagingProjectRef === productionProjectRef
  ) {
    return false;
  }

  const expectedProjectRef =
    environmentName === "staging" ? stagingProjectRef : productionProjectRef;
  return (
    environment.SUPABASE_PROJECT_REF === expectedProjectRef &&
    hostedUrlMatchesProject(parsed, expectedProjectRef)
  );
}

export function loadMemberBootstrapConfig(
  environmentName: MemberBootstrapEnvironment,
  environment: MemberBootstrapEnvironmentVariables,
): MemberBootstrapConfig {
  const directUrl = environment.DIRECT_URL;
  const parsed =
    directUrl === undefined ? undefined : parseDatabaseUrl(directUrl);
  const validTarget =
    parsed !== undefined &&
    (environmentName === "local"
      ? validLocalOwnerUrl(parsed)
      : validHostedOwnerUrl(parsed) &&
        validHostedProjectTarget(environmentName, environment, parsed));
  if (
    directUrl === undefined ||
    !validTarget ||
    (environmentName === "production" &&
      !isApprovedProductionInvocation(environment))
  ) {
    throw new Error(failureMessage);
  }
  return Object.freeze({ directUrl, environment: environmentName });
}

export function normalizeBootstrapEmail(value: string): string {
  const parsed = normalizeMemberEmail(value);
  if (!parsed.ok) throw new Error(failureMessage);
  return parsed.value;
}

export function parseMemberBootstrapArguments(
  arguments_: readonly string[],
): MemberBootstrapArguments | undefined {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  if (normalized.length !== 4) return undefined;
  const values = new Map<string, string>();
  for (let index = 0; index < normalized.length; index += 2) {
    const name = normalized[index];
    const value = normalized[index + 1];
    if (
      name === undefined ||
      value === undefined ||
      values.has(name) ||
      (name !== "--email" && name !== "--environment")
    ) {
      return undefined;
    }
    values.set(name, value);
  }
  const email = values.get("--email");
  const environment = values.get("--environment");
  if (
    email === undefined ||
    (environment !== "local" &&
      environment !== "staging" &&
      environment !== "production")
  ) {
    return undefined;
  }
  try {
    return { email: normalizeBootstrapEmail(email), environment };
  } catch {
    return undefined;
  }
}

export function memberBootstrapClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_member_bootstrap",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

export async function bootstrapMember(
  config: MemberBootstrapConfig,
  email: string,
  createClient: (connectionString: string) => MemberBootstrapDatabaseClient = (
    connectionString,
  ) => {
    const client = new Client(memberBootstrapClientConfig(connectionString));
    return {
      connect: async () => {
        await client.connect();
      },
      end: async () => {
        await client.end();
      },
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
): Promise<void> {
  const normalizedEmail = normalizeBootstrapEmail(email);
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
    const result = await client.query(
      `select member.member_id::text as member_id
       from private.bootstrap_member($1::extensions.citext)
         as member(member_id)`,
      [normalizedEmail],
    );
    if (
      result.rows.length !== 1 ||
      typeof result.rows[0]?.member_id !== "string" ||
      !uuidPattern.test(result.rows[0].member_id)
    ) {
      throw new Error(failureMessage);
    }
    await client.query("commit");
    transactionStarted = false;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

export async function runMemberBootstrapCli(
  arguments_: readonly string[],
  dependencies: MemberBootstrapDependencies,
): Promise<number> {
  const parsed = parseMemberBootstrapArguments(arguments_);
  if (parsed === undefined) {
    dependencies.stderr(usageMessage);
    return 2;
  }
  try {
    const config = dependencies.loadConfig(parsed.environment);
    await dependencies.bootstrap(config, parsed.email);
    dependencies.stdout("Member allowlist bootstrap completed.");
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
  void runMemberBootstrapCli(process.argv.slice(2), {
    bootstrap: bootstrapMember,
    loadConfig: (environment) =>
      loadMemberBootstrapConfig(environment, readEnvironment()),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
