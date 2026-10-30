import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import { verifiedPostgresConnection } from "@provena/database/transport-security";

const failureMessage = "Sending release authority operation failed.";
const usageMessage = [
  "Usage:",
  "  pnpm sending-release:authority record-capability --environment <local|staging|production> --provider-connection-id <uuid> --provider-workspace-key <key> --provider-credential-digest <sha256:hex> --evidence-digest <sha256:hex> --observed-at <timestamp> --valid-until <timestamp|never> --actor-member-id <uuid> --correlation-id <uuid>",
  "  pnpm sending-release:authority authorize --environment <local|staging|production> --capability-evidence-id <uuid> --actor-member-id <uuid> --reason <reason> --valid-from <timestamp> --valid-until <timestamp|never> --idempotency-key <uuid> --correlation-id <uuid>",
  "  pnpm sending-release:authority revoke --environment <local|staging|production> --authorization-id <uuid> --actor-member-id <uuid> --reason <reason> --idempotency-key <uuid> --correlation-id <uuid>",
].join("\n");
const repository = "provena-eng/provena-os";
const projectRefPattern = /^[a-z0-9]{20}$/u;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const digestPattern = /^sha256:[a-f0-9]{64}$/u;
const timestampPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;

const requiredCapabilities = Object.freeze([
  "all_step_and_carry_over_counting",
  "counter_reset_time_zone",
  "reopen_unfinished_positions",
  "same_day_counter_preservation",
  "seven_zero_day_restart",
  "stale_control_fencing",
  "unattended_window_expiry",
]);

export type SendingReleaseAuthorityEnvironment =
  "local" | "production" | "staging";

export interface SendingReleaseAuthorityConfig {
  readonly directUrl: string;
  readonly environment: SendingReleaseAuthorityEnvironment;
}

export type SendingReleaseAuthorityArguments =
  | Readonly<{
      actorMemberId: string;
      correlationId: string;
      environment: SendingReleaseAuthorityEnvironment;
      evidenceDigest: string;
      observedAt: string;
      operation: "record-capability";
      providerConnectionId: string;
      providerCredentialDigest: string;
      providerWorkspaceKey: string;
      validUntil: string | null;
    }>
  | Readonly<{
      actorMemberId: string;
      capabilityEvidenceId: string;
      correlationId: string;
      environment: SendingReleaseAuthorityEnvironment;
      idempotencyKey: string;
      operation: "authorize";
      reason: string;
      validFrom: string;
      validUntil: string | null;
    }>
  | Readonly<{
      actorMemberId: string;
      authorizationId: string;
      correlationId: string;
      environment: SendingReleaseAuthorityEnvironment;
      idempotencyKey: string;
      operation: "revoke";
      reason: string;
    }>;

interface DatabaseClient {
  readonly connect: () => Promise<void>;
  readonly end: () => Promise<void>;
  readonly query: (
    statement: string,
    parameters?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

interface CliDependencies {
  readonly execute: (
    config: SendingReleaseAuthorityConfig,
    arguments_: SendingReleaseAuthorityArguments,
  ) => Promise<SendingReleaseAuthoritySuccess>;
  readonly loadConfig: (
    environment: SendingReleaseAuthorityEnvironment,
  ) => SendingReleaseAuthorityConfig;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export type SendingReleaseAuthoritySuccess =
  | Readonly<{
      evidenceId: string;
      operation: "record-capability";
      outcome: "recorded" | "replayed";
    }>
  | Readonly<{
      authorizationId: string;
      operation: "authorize";
      outcome: "authorized" | "replayed";
    }>
  | Readonly<{
      operation: "revoke";
      outcome: "replayed" | "revoked";
      revocationId: string;
    }>;

interface EnvironmentVariables {
  readonly DIRECT_URL?: string | undefined;
  readonly GITHUB_ACTIONS?: string | undefined;
  readonly GITHUB_EVENT_NAME?: string | undefined;
  readonly GITHUB_REF?: string | undefined;
  readonly GITHUB_REPOSITORY?: string | undefined;
  readonly GITHUB_SHA?: string | undefined;
  readonly PRODUCTION_SUPABASE_PROJECT_REF?: string | undefined;
  readonly PROVENA_GITHUB_ENVIRONMENT?: string | undefined;
  readonly STAGING_SUPABASE_PROJECT_REF?: string | undefined;
  readonly SUPABASE_PROJECT_REF?: string | undefined;
  readonly SUPABASE_REGION?: string | undefined;
}

export function readEnvironment(): EnvironmentVariables {
  return {
    DIRECT_URL: process.env.DIRECT_URL,
    GITHUB_ACTIONS: process.env.GITHUB_ACTIONS,
    GITHUB_EVENT_NAME: process.env.GITHUB_EVENT_NAME,
    GITHUB_REF: process.env.GITHUB_REF,
    GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
    GITHUB_SHA: process.env.GITHUB_SHA,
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

export function parseDatabaseUrl(value: string): URL | undefined {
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

export function validHostedOwnerUrl(parsed: URL): boolean {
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

export function hostedUrlMatchesProject(
  parsed: URL,
  projectRef: string,
): boolean {
  const username = decoded(parsed.username);
  return (
    (username === "postgres" &&
      parsed.hostname === `db.${projectRef}.supabase.co`) ||
    username === `postgres.${projectRef}`
  );
}

function validHostedProjectTarget(
  environmentName: Exclude<SendingReleaseAuthorityEnvironment, "local">,
  environment: EnvironmentVariables,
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

function approvedProductionInvocation(environment: EnvironmentVariables) {
  return (
    environment.GITHUB_ACTIONS === "true" &&
    environment.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    environment.GITHUB_SHA !== undefined &&
    /^[a-f0-9]{40}$/u.test(environment.GITHUB_SHA) &&
    environment.GITHUB_REF ===
      `refs/heads/release-candidate/${environment.GITHUB_SHA}` &&
    environment.GITHUB_REPOSITORY === repository &&
    environment.PROVENA_GITHUB_ENVIRONMENT === "production"
  );
}

/** Shared literal-key bootstrap for protected operator commands. */
export function loadSendingReleaseAuthorityRuntimeConfig(
  environment: SendingReleaseAuthorityEnvironment,
): SendingReleaseAuthorityConfig {
  return loadSendingReleaseAuthorityConfig(environment, readEnvironment());
}

export function loadSendingReleaseAuthorityConfig(
  environmentName: SendingReleaseAuthorityEnvironment,
  environment: EnvironmentVariables,
): SendingReleaseAuthorityConfig {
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
      !approvedProductionInvocation(environment))
  ) {
    throw new Error(failureMessage);
  }
  return Object.freeze({ directUrl, environment: environmentName });
}

function validUuid(value: string | undefined): value is string {
  return value !== undefined && uuidPattern.test(value);
}

function validTimestamp(value: string | undefined): value is string {
  return (
    value !== undefined &&
    timestampPattern.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function validReason(value: string | undefined): value is string {
  return (
    value !== undefined &&
    value === value.trim() &&
    value.length >= 1 &&
    value.length <= 500
  );
}

function parseFlags(
  values: readonly string[],
  allowed: ReadonlySet<string>,
): ReadonlyMap<string, string> | undefined {
  if (values.length % 2 !== 0) return undefined;
  const parsed = new Map<string, string>();
  for (let index = 0; index < values.length; index += 2) {
    const name = values[index];
    const value = values[index + 1];
    if (
      name === undefined ||
      value === undefined ||
      !allowed.has(name) ||
      parsed.has(name)
    ) {
      return undefined;
    }
    parsed.set(name, value);
  }
  return parsed;
}

function parseEnvironment(
  value: string | undefined,
): SendingReleaseAuthorityEnvironment | undefined {
  return value === "local" || value === "staging" || value === "production"
    ? value
    : undefined;
}

export function parseSendingReleaseAuthorityArguments(
  arguments_: readonly string[],
): SendingReleaseAuthorityArguments | undefined {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  const operation = normalized[0];
  const common = new Set([
    "--actor-member-id",
    "--correlation-id",
    "--environment",
  ]);
  if (operation === "record-capability") {
    const flags = parseFlags(
      normalized.slice(1),
      new Set([
        ...common,
        "--evidence-digest",
        "--observed-at",
        "--provider-connection-id",
        "--provider-credential-digest",
        "--provider-workspace-key",
        "--valid-until",
      ]),
    );
    const environment = parseEnvironment(flags?.get("--environment"));
    const actorMemberId = flags?.get("--actor-member-id");
    const correlationId = flags?.get("--correlation-id");
    const providerConnectionId = flags?.get("--provider-connection-id");
    const providerCredentialDigest = flags?.get("--provider-credential-digest");
    const providerWorkspaceKey = flags?.get("--provider-workspace-key");
    const evidenceDigest = flags?.get("--evidence-digest");
    const observedAt = flags?.get("--observed-at");
    const validUntil = flags?.get("--valid-until");
    if (
      flags?.size !== 9 ||
      environment === undefined ||
      !validUuid(actorMemberId) ||
      !validUuid(correlationId) ||
      !validUuid(providerConnectionId) ||
      providerCredentialDigest === undefined ||
      !digestPattern.test(providerCredentialDigest) ||
      providerWorkspaceKey === undefined ||
      providerWorkspaceKey !== providerWorkspaceKey.trim() ||
      providerWorkspaceKey.length < 1 ||
      providerWorkspaceKey.length > 200 ||
      evidenceDigest === undefined ||
      !digestPattern.test(evidenceDigest) ||
      !validTimestamp(observedAt) ||
      (validUntil !== "never" && !validTimestamp(validUntil))
    ) {
      return undefined;
    }
    return {
      actorMemberId,
      correlationId,
      environment,
      evidenceDigest,
      observedAt,
      operation,
      providerConnectionId,
      providerCredentialDigest,
      providerWorkspaceKey,
      validUntil: validUntil === "never" ? null : validUntil,
    };
  }
  if (operation === "authorize") {
    const flags = parseFlags(
      normalized.slice(1),
      new Set([
        ...common,
        "--capability-evidence-id",
        "--idempotency-key",
        "--reason",
        "--valid-from",
        "--valid-until",
      ]),
    );
    const environment = parseEnvironment(flags?.get("--environment"));
    const actorMemberId = flags?.get("--actor-member-id");
    const capabilityEvidenceId = flags?.get("--capability-evidence-id");
    const correlationId = flags?.get("--correlation-id");
    const idempotencyKey = flags?.get("--idempotency-key");
    const reason = flags?.get("--reason");
    const validFrom = flags?.get("--valid-from");
    const validUntil = flags?.get("--valid-until");
    if (
      flags?.size !== 8 ||
      environment === undefined ||
      !validUuid(actorMemberId) ||
      !validUuid(capabilityEvidenceId) ||
      !validUuid(correlationId) ||
      !validUuid(idempotencyKey) ||
      !validReason(reason) ||
      !validTimestamp(validFrom) ||
      (validUntil !== "never" && !validTimestamp(validUntil))
    ) {
      return undefined;
    }
    return {
      actorMemberId,
      capabilityEvidenceId,
      correlationId,
      environment,
      idempotencyKey,
      operation,
      reason,
      validFrom,
      validUntil: validUntil === "never" ? null : validUntil,
    };
  }
  if (operation === "revoke") {
    const flags = parseFlags(
      normalized.slice(1),
      new Set([
        ...common,
        "--authorization-id",
        "--idempotency-key",
        "--reason",
      ]),
    );
    const environment = parseEnvironment(flags?.get("--environment"));
    const actorMemberId = flags?.get("--actor-member-id");
    const authorizationId = flags?.get("--authorization-id");
    const correlationId = flags?.get("--correlation-id");
    const idempotencyKey = flags?.get("--idempotency-key");
    const reason = flags?.get("--reason");
    if (
      flags?.size !== 6 ||
      environment === undefined ||
      !validUuid(actorMemberId) ||
      !validUuid(authorizationId) ||
      !validUuid(correlationId) ||
      !validUuid(idempotencyKey) ||
      !validReason(reason)
    ) {
      return undefined;
    }
    return {
      actorMemberId,
      authorizationId,
      correlationId,
      environment,
      idempotencyKey,
      operation,
      reason,
    };
  }
  return undefined;
}

export function sendingReleaseAuthorityClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_sending_release_authority",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

function command(arguments_: SendingReleaseAuthorityArguments): Readonly<{
  parameters: readonly unknown[];
  statement: string;
  successfulOutcomes: ReadonlySet<string>;
}> {
  if (arguments_.operation === "record-capability") {
    return {
      parameters: [
        arguments_.providerConnectionId,
        arguments_.providerWorkspaceKey,
        arguments_.providerCredentialDigest,
        requiredCapabilities,
        arguments_.observedAt,
        arguments_.validUntil,
        arguments_.evidenceDigest,
        arguments_.actorMemberId,
        arguments_.correlationId,
      ],
      statement: `select private.record_sending_release_capability_evidence(
        $1::uuid,$2::text,$3::text,$4::text[],$5::timestamptz,$6::timestamptz,
        $7::text,$8::uuid,$9::uuid
      ) as result`,
      successfulOutcomes: new Set(["recorded", "replayed"]),
    };
  }
  if (arguments_.operation === "authorize") {
    return {
      parameters: [
        arguments_.capabilityEvidenceId,
        arguments_.actorMemberId,
        arguments_.reason,
        arguments_.validFrom,
        arguments_.validUntil,
        arguments_.idempotencyKey,
        arguments_.correlationId,
      ],
      statement: `select private.authorize_sending_release(
        $1::uuid,$2::uuid,$3::text,$4::timestamptz,$5::timestamptz,
        $6::uuid,$7::uuid
      ) as result`,
      successfulOutcomes: new Set(["authorized", "replayed"]),
    };
  }
  return {
    parameters: [
      arguments_.authorizationId,
      arguments_.actorMemberId,
      arguments_.reason,
      arguments_.idempotencyKey,
      arguments_.correlationId,
    ],
    statement: `select private.revoke_sending_release_authorization(
      $1::uuid,$2::uuid,$3::text,$4::uuid,$5::uuid
    ) as result`,
    successfulOutcomes: new Set(["revoked", "replayed"]),
  };
}

function sanitizedResult(
  arguments_: SendingReleaseAuthorityArguments,
  rows: readonly Record<string, unknown>[],
  successfulOutcomes: ReadonlySet<string>,
): SendingReleaseAuthoritySuccess | undefined {
  const result = rows[0]?.result;
  if (
    rows.length !== 1 ||
    typeof result !== "object" ||
    result === null ||
    Array.isArray(result) ||
    Reflect.get(result, "schemaVersion") !== 1
  ) {
    return undefined;
  }
  const outcome = String(Reflect.get(result, "outcome"));
  if (!successfulOutcomes.has(outcome)) return undefined;

  if (arguments_.operation === "record-capability") {
    const evidenceId = Reflect.get(result, "evidenceId");
    return typeof evidenceId === "string" && validUuid(evidenceId)
      ? {
          operation: arguments_.operation,
          outcome: outcome as "recorded" | "replayed",
          evidenceId,
        }
      : undefined;
  }
  if (arguments_.operation === "authorize") {
    const authorizationId = Reflect.get(result, "authorizationId");
    return typeof authorizationId === "string" && validUuid(authorizationId)
      ? {
          operation: arguments_.operation,
          outcome: outcome as "authorized" | "replayed",
          authorizationId,
        }
      : undefined;
  }
  const revocationId = Reflect.get(result, "revocationId");
  return typeof revocationId === "string" && validUuid(revocationId)
    ? {
        operation: arguments_.operation,
        outcome: outcome as "replayed" | "revoked",
        revocationId,
      }
    : undefined;
}

export async function executeSendingReleaseAuthorityOperation(
  config: SendingReleaseAuthorityConfig,
  arguments_: SendingReleaseAuthorityArguments,
  createClient: (connectionString: string) => DatabaseClient = (
    connectionString,
  ) => {
    const client = new Client(
      sendingReleaseAuthorityClientConfig(connectionString),
    );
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
): Promise<SendingReleaseAuthoritySuccess> {
  if (config.environment !== arguments_.environment)
    throw new Error(failureMessage);
  const client = createClient(config.directUrl);
  let connected = false;
  let transactionStarted = false;
  try {
    await client.connect();
    connected = true;
    await client.query("begin");
    transactionStarted = true;
    await client.query("set local role provena_release_operator");
    await client.query("set local search_path = ''");
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local statement_timeout = '10s'");
    const operation = command(arguments_);
    const result = await client.query(
      operation.statement,
      operation.parameters,
    );
    const success = sanitizedResult(
      arguments_,
      result.rows,
      operation.successfulOutcomes,
    );
    if (success === undefined) {
      throw new Error(failureMessage);
    }
    await client.query("commit");
    transactionStarted = false;
    return success;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

export async function runSendingReleaseAuthorityCli(
  arguments_: readonly string[],
  dependencies: CliDependencies,
): Promise<number> {
  const parsed = parseSendingReleaseAuthorityArguments(arguments_);
  if (parsed === undefined) {
    dependencies.stderr(usageMessage);
    return 2;
  }
  try {
    const config = dependencies.loadConfig(parsed.environment);
    const success = await dependencies.execute(config, parsed);
    dependencies.stdout(JSON.stringify(success));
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
  void runSendingReleaseAuthorityCli(process.argv.slice(2), {
    execute: executeSendingReleaseAuthorityOperation,
    loadConfig: (environment) =>
      loadSendingReleaseAuthorityConfig(environment, readEnvironment()),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
