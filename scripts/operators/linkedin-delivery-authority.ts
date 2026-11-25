import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import { verifiedPostgresConnection } from "@provena/database/transport-security";

import {
  authorizeDeliveryDoor,
  loadAuthorityDoor,
  loadStatusDoor,
  linkCompanyWorkspaceDoor,
  recordCapabilityEvidenceDoor,
  revokeAuthorizationDoor,
  type LinkedInDeliveryAuthorityDoorCall,
} from "./linkedin-delivery-authority-doors.js";
import {
  loadSendingReleaseAuthorityConfig,
  readEnvironment,
  type SendingReleaseAuthorityConfig,
} from "./sending-release-authority.js";

/**
 * Operator path for positive LinkedIn delivery authority: record PRO-609
 * capability evidence bound to a HeyReach credential digest, grant a scoped
 * time-boxed authorization with the hiring manager's consent digest, revoke
 * it, read the current grant, or read stage, budget and dispatch status. Every
 * call runs as
 * `provena_release_operator` in one transaction. The target is the local
 * stack unless a hosted environment is named AND separately approved with
 * `--approved-hosted-target <same environment>`; hosted targets then pass the
 * same owner-URL, project and production-dispatch checks as email release
 * authority. Never takes, reads or prints a credential: only its digest.
 *
 * Run with `pnpm exec tsx scripts/operators/linkedin-delivery-authority.ts`.
 */

const failureMessage = "LinkedIn delivery authority operation failed.";
const usageMessage = [
  "Usage: pnpm exec tsx scripts/operators/linkedin-delivery-authority.ts <command> (local stack unless a hosted target is separately approved)",
  "  linkedin-delivery-authority link-workspace --company-id <uuid> --workspace-id <id> --actor-member-id <uuid> --correlation-id <uuid>",
  "  linkedin-delivery-authority record-capability --provider-connection-id <uuid> --workspace-id <id> --credential-sha256 <hex64> --evidence-sha256 <hex64> --capabilities <name,...|none> --valid-until <timestamp> --actor-member-id <uuid> --idempotency-key <uuid> --correlation-id <uuid>",
  "  linkedin-delivery-authority authorize --workspace-id <id> --physical-sender-id <uuid> --company-id <uuid> --role-ids <uuid,...|all> --effect-kinds <kind,...> --member-ids <uuid,...|none> --valid-from <timestamp> --valid-until <timestamp> --consent-sha256 <hex64> --actor-member-id <uuid> --idempotency-key <uuid> --correlation-id <uuid>",
  "  linkedin-delivery-authority revoke --authorization-id <uuid> --reason-code <code> --actor-member-id <uuid> --idempotency-key <uuid> --correlation-id <uuid>",
  "  linkedin-delivery-authority show --company-id <uuid> --physical-sender-id <uuid>",
  "  linkedin-delivery-authority status --company-id <uuid> --physical-sender-id <uuid>",
  "Optional on every command: --environment <local|staging|production> (default local); a hosted environment also needs --approved-hosted-target <the same environment>.",
].join("\n");

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const workspaceIdPattern = /^[1-9][0-9]{0,18}$/u;
const reasonCodePattern = /^[a-z][a-z0-9_]{0,59}$/u;
const refusalCodePattern = /^[a-z][a-z0-9_]{0,59}$/u;
const timestampPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;
const maximumAuthorizationMilliseconds = 90 * 24 * 60 * 60 * 1000;

/** Mirrors `linkedInDeliveryCapabilities` in `@provena/application`. */
export const linkedInDeliveryCapabilityNames = Object.freeze([
  "calendar_readback",
  "dispatch_point_of_no_return",
  "already_connected_readback",
  "acceptance_timestamp",
  "sequence_end_behaviour",
  "restart_after_resume",
  "rate_limits",
  "p10",
] as const);
/** Mirrors `linkedInDeliveryEffectKinds` in `@provena/application`. */
export const linkedInDeliveryEffectKindNames = Object.freeze([
  "invite_import",
  "invite_start",
  "message_import",
  "message_start",
  "campaign_restart",
  "manual_reply",
] as const);

export type LinkedInDeliveryAuthorityEnvironment =
  SendingReleaseAuthorityConfig["environment"];

type Target = Readonly<{ environment: LinkedInDeliveryAuthorityEnvironment }>;

export type LinkedInDeliveryAuthorityArguments = Target &
  (
    | Readonly<{
        operation: "link-workspace";
        companyId: string;
        workspaceId: string;
        actorMemberId: string;
        correlationId: string;
      }>
    | Readonly<{
        operation: "record-capability";
        providerConnectionId: string;
        workspaceId: string;
        credentialSha256: string;
        evidenceSha256: string;
        capabilities: readonly string[];
        validUntil: string;
        actorMemberId: string;
        idempotencyKey: string;
        correlationId: string;
      }>
    | Readonly<{
        operation: "authorize";
        workspaceId: string;
        physicalSenderId: string;
        companyId: string;
        roleIds: readonly string[] | null;
        effectKinds: readonly string[];
        memberIds: readonly string[];
        validFrom: string;
        validUntil: string;
        consentSha256: string;
        actorMemberId: string;
        idempotencyKey: string;
        correlationId: string;
      }>
    | Readonly<{
        operation: "revoke";
        authorizationId: string;
        reasonCode: string;
        actorMemberId: string;
        idempotencyKey: string;
        correlationId: string;
      }>
    | Readonly<{
        operation: "show" | "status";
        companyId: string;
        physicalSenderId: string;
      }>
  );

export type LinkedInDeliveryAuthorityResult =
  | Readonly<{ outcome: "succeeded"; summary: Record<string, unknown> }>
  | Readonly<{ outcome: "refused"; code: string }>;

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
    arguments_: LinkedInDeliveryAuthorityArguments,
  ) => Promise<LinkedInDeliveryAuthorityResult>;
  readonly loadConfig: (
    environment: LinkedInDeliveryAuthorityEnvironment,
  ) => SendingReleaseAuthorityConfig;
  readonly now: () => Date;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

const validUuid = (value: string | undefined): value is string =>
  value !== undefined && uuidPattern.test(value);
const validSha256 = (value: string | undefined): value is string =>
  value !== undefined && sha256Pattern.test(value);
const validTimestamp = (value: string | undefined): value is string =>
  value !== undefined &&
  timestampPattern.test(value) &&
  Number.isFinite(Date.parse(value));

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
    )
      return undefined;
    parsed.set(name, value);
  }
  return parsed;
}

/** A comma list of distinct members of `allowed`, or `empty` for none. */
function parseList(
  value: string | undefined,
  valid: (item: string) => boolean,
  empty: string,
): readonly string[] | undefined {
  if (value === undefined) return undefined;
  if (value === empty) return [];
  const items = value.split(",");
  return items.length > 0 &&
    items.every(valid) &&
    new Set(items).size === items.length
    ? items
    : undefined;
}

function parseTarget(
  flags: ReadonlyMap<string, string>,
): LinkedInDeliveryAuthorityEnvironment | undefined {
  const environment = flags.get("--environment") ?? "local";
  const approved = flags.get("--approved-hosted-target");
  if (environment === "local")
    return approved === undefined ? "local" : undefined;
  if (environment !== "staging" && environment !== "production")
    return undefined;
  // A hosted target needs a second, matching flag: one typo cannot reach it.
  return approved === environment ? environment : undefined;
}

const targetFlags = ["--environment", "--approved-hosted-target"] as const;
const commandFlags = Object.freeze({
  "link-workspace": [
    "--company-id",
    "--workspace-id",
    "--actor-member-id",
    "--correlation-id",
  ],
  "record-capability": [
    "--provider-connection-id",
    "--workspace-id",
    "--credential-sha256",
    "--evidence-sha256",
    "--capabilities",
    "--valid-until",
    "--actor-member-id",
    "--idempotency-key",
    "--correlation-id",
  ],
  authorize: [
    "--workspace-id",
    "--physical-sender-id",
    "--company-id",
    "--role-ids",
    "--effect-kinds",
    "--member-ids",
    "--valid-from",
    "--valid-until",
    "--consent-sha256",
    "--actor-member-id",
    "--idempotency-key",
    "--correlation-id",
  ],
  revoke: [
    "--authorization-id",
    "--reason-code",
    "--actor-member-id",
    "--idempotency-key",
    "--correlation-id",
  ],
  show: ["--company-id", "--physical-sender-id"],
  status: ["--company-id", "--physical-sender-id"],
} as const);

export function parseLinkedInDeliveryAuthorityArguments(
  arguments_: readonly string[],
  now: Date,
): LinkedInDeliveryAuthorityArguments | undefined {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  const operation = normalized[0];
  if (
    operation !== "link-workspace" &&
    operation !== "record-capability" &&
    operation !== "authorize" &&
    operation !== "revoke" &&
    operation !== "show" &&
    operation !== "status"
  )
    return undefined;
  const required: readonly string[] = commandFlags[operation];
  const flags = parseFlags(
    normalized.slice(1),
    new Set([...required, ...targetFlags]),
  );
  if (flags === undefined || !required.every((name) => flags.has(name)))
    return undefined;
  const environment = parseTarget(flags);
  if (environment === undefined) return undefined;
  const flag = (name: string) => flags.get(name);

  if (operation === "show" || operation === "status") {
    const companyId = flag("--company-id");
    const physicalSenderId = flag("--physical-sender-id");
    return validUuid(companyId) && validUuid(physicalSenderId)
      ? { environment, operation, companyId, physicalSenderId }
      : undefined;
  }

  if (operation === "link-workspace") {
    const companyId = flag("--company-id");
    const workspaceId = flag("--workspace-id");
    const actorMemberId = flag("--actor-member-id");
    const correlationId = flag("--correlation-id");
    return validUuid(companyId) &&
      workspaceId !== undefined &&
      workspaceIdPattern.test(workspaceId) &&
      validUuid(actorMemberId) &&
      validUuid(correlationId)
      ? {
          environment,
          operation,
          companyId,
          workspaceId,
          actorMemberId,
          correlationId,
        }
      : undefined;
  }

  const actorMemberId = flag("--actor-member-id");
  const idempotencyKey = flag("--idempotency-key");
  const correlationId = flag("--correlation-id");
  if (
    !validUuid(actorMemberId) ||
    !validUuid(idempotencyKey) ||
    !validUuid(correlationId)
  )
    return undefined;
  const common = { environment, actorMemberId, idempotencyKey, correlationId };

  if (operation === "revoke") {
    const authorizationId = flag("--authorization-id");
    const reasonCode = flag("--reason-code");
    return validUuid(authorizationId) &&
      reasonCode !== undefined &&
      reasonCodePattern.test(reasonCode)
      ? { ...common, operation, authorizationId, reasonCode }
      : undefined;
  }

  const workspaceId = flag("--workspace-id");
  const validUntil = flag("--valid-until");
  if (
    workspaceId === undefined ||
    !workspaceIdPattern.test(workspaceId) ||
    !validTimestamp(validUntil)
  )
    return undefined;

  if (operation === "record-capability") {
    const providerConnectionId = flag("--provider-connection-id");
    const credentialSha256 = flag("--credential-sha256");
    const evidenceSha256 = flag("--evidence-sha256");
    const capabilities = parseList(
      flag("--capabilities"),
      (item) =>
        (linkedInDeliveryCapabilityNames as readonly string[]).includes(item),
      "none",
    );
    const until = Date.parse(validUntil);
    return validUuid(providerConnectionId) &&
      validSha256(credentialSha256) &&
      validSha256(evidenceSha256) &&
      capabilities !== undefined &&
      until > now.getTime() &&
      until <= now.getTime() + maximumAuthorizationMilliseconds
      ? {
          ...common,
          operation,
          providerConnectionId,
          workspaceId,
          credentialSha256,
          evidenceSha256,
          capabilities,
          validUntil,
        }
      : undefined;
  }

  const physicalSenderId = flag("--physical-sender-id");
  const companyId = flag("--company-id");
  const consentSha256 = flag("--consent-sha256");
  const validFrom = flag("--valid-from");
  const roleIds =
    flag("--role-ids") === "all"
      ? null
      : parseList(flag("--role-ids"), validUuid, "");
  const effectKinds = parseList(
    flag("--effect-kinds"),
    (item) =>
      (linkedInDeliveryEffectKindNames as readonly string[]).includes(item),
    "",
  );
  const memberIds = parseList(flag("--member-ids"), validUuid, "none");
  if (
    !validUuid(physicalSenderId) ||
    !validUuid(companyId) ||
    !validSha256(consentSha256) ||
    !validTimestamp(validFrom) ||
    roleIds === undefined ||
    (roleIds !== null && roleIds.length === 0) ||
    effectKinds === undefined ||
    effectKinds.length === 0 ||
    memberIds === undefined ||
    // Named members exactly when manual replies are granted.
    effectKinds.includes("manual_reply") !== memberIds.length > 0
  )
    return undefined;
  const from = Date.parse(validFrom);
  const until = Date.parse(validUntil);
  if (until <= from || until - from > maximumAuthorizationMilliseconds)
    return undefined;
  return {
    ...common,
    operation,
    workspaceId,
    physicalSenderId,
    companyId,
    roleIds,
    effectKinds,
    memberIds,
    validFrom,
    validUntil,
    consentSha256,
  };
}

/** Local stack by default; a hosted target only after `parseTarget` saw the
 * separate approval flag, and then only through the email release checks. */
export function loadLinkedInDeliveryAuthorityConfig(
  environment: LinkedInDeliveryAuthorityEnvironment,
  variables: ReturnType<typeof readEnvironment>,
): SendingReleaseAuthorityConfig {
  try {
    return loadSendingReleaseAuthorityConfig(environment, variables);
  } catch {
    throw new Error(failureMessage);
  }
}

export function linkedInDeliveryAuthorityClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_linkedin_delivery_authority",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

function doorFor(arguments_: LinkedInDeliveryAuthorityArguments): Readonly<{
  call: LinkedInDeliveryAuthorityDoorCall;
  succeeded: ReadonlySet<string>;
}> {
  switch (arguments_.operation) {
    case "link-workspace":
      return {
        call: linkCompanyWorkspaceDoor(arguments_),
        succeeded: new Set(["linked", "unchanged"]),
      };
    case "record-capability":
      return {
        call: recordCapabilityEvidenceDoor(arguments_),
        succeeded: new Set(["recorded", "replayed"]),
      };
    case "authorize":
      return {
        call: authorizeDeliveryDoor(arguments_),
        succeeded: new Set(["authorized", "replayed"]),
      };
    case "revoke":
      return {
        call: revokeAuthorizationDoor(arguments_),
        succeeded: new Set(["revoked", "replayed"]),
      };
    case "show":
      return {
        call: loadAuthorityDoor(arguments_),
        succeeded: new Set(["loaded"]),
      };
    case "status":
      return {
        call: loadStatusDoor(arguments_),
        succeeded: new Set(["loaded"]),
      };
  }
}

const idKeys = Object.freeze({
  "link-workspace": ["providerConnectionId"],
  "record-capability": ["evidenceId"],
  authorize: ["authorizationId", "generation"],
  revoke: ["revocationId"],
  show: [],
  status: [],
} as const);

function stringList(value: unknown): readonly string[] | null | undefined {
  if (value === null) return null;
  return Array.isArray(value) && value.every((item) => typeof item === "string")
    ? value
    : undefined;
}

const statusCodePattern = /^[a-z][a-z0-9_]{0,79}$/u;
const budgetDayPattern = /^\d{4}-\d{2}-\d{2}$/u;

function records(
  value: unknown,
): readonly Readonly<Record<string, unknown>>[] | undefined {
  return Array.isArray(value) &&
    value.every(
      (item) =>
        typeof item === "object" && item !== null && !Array.isArray(item),
    )
    ? (value as Readonly<Record<string, unknown>>[])
    : undefined;
}
const statusCode = (value: unknown): value is string =>
  typeof value === "string" && statusCodePattern.test(value);
const statusCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** Stage, budget and dispatch status: identifiers, codes and counts only. */
function sanitizeStatus(
  result: object,
  summary: Record<string, unknown>,
): LinkedInDeliveryAuthorityResult | undefined {
  const budgetDay = Reflect.get(result, "budgetDay");
  const stages = records(Reflect.get(result, "stages"));
  const budgets = records(Reflect.get(result, "budgets"));
  const dispatches = records(Reflect.get(result, "dispatches"));
  if (
    typeof budgetDay !== "string" ||
    !budgetDayPattern.test(budgetDay) ||
    stages === undefined ||
    budgets === undefined ||
    dispatches === undefined
  )
    return undefined;
  const stageRows = stages.map((row) => ({
    stageId: row.stageId,
    roleId: row.roleId,
    stage: row.stage,
    status: row.status,
    reasonCode: row.reasonCode,
    startBlockedReason: row.startBlockedReason,
  }));
  const budgetRows = budgets.map((row) => ({
    actionKind: row.actionKind,
    cap: row.cap,
    manualReserve: row.manualReserve,
    consumed: row.consumed,
    refunded: row.refunded,
  }));
  const dispatchRows = dispatches.map((row) => ({
    effectKind: row.effectKind,
    state: row.state,
    count: row.count,
  }));
  if (
    !stageRows.every(
      (row) =>
        validUuid(String(row.stageId)) &&
        validUuid(String(row.roleId)) &&
        (row.stage === "invite" || row.stage === "message") &&
        statusCode(row.status) &&
        (row.reasonCode === null || statusCode(row.reasonCode)) &&
        (row.startBlockedReason === null || statusCode(row.startBlockedReason)),
    ) ||
    !budgetRows.every(
      (row) =>
        (row.actionKind === "invite" || row.actionKind === "message") &&
        statusCount(row.cap) &&
        statusCount(row.manualReserve) &&
        statusCount(row.consumed) &&
        statusCount(row.refunded),
    ) ||
    !dispatchRows.every(
      (row) =>
        (linkedInDeliveryEffectKindNames as readonly string[]).includes(
          String(row.effectKind),
        ) &&
        statusCode(row.state) &&
        statusCount(row.count),
    )
  )
    return undefined;
  return {
    outcome: "succeeded",
    summary: {
      ...summary,
      budgetDay,
      stages: stageRows,
      budgets: budgetRows,
      dispatches: dispatchRows,
    },
  };
}

/** Only allow-listed identifiers, codes, booleans and timestamps leave the
 * database result; anything unexpected fails the whole operation. */
export function sanitizeLinkedInDeliveryAuthorityResult(
  arguments_: LinkedInDeliveryAuthorityArguments,
  rows: readonly Record<string, unknown>[],
  succeeded: ReadonlySet<string>,
): LinkedInDeliveryAuthorityResult | undefined {
  const result = rows[0]?.result;
  if (
    rows.length !== 1 ||
    typeof result !== "object" ||
    result === null ||
    Array.isArray(result)
  )
    return undefined;
  const outcome = Reflect.get(result, "outcome");
  if (outcome === "refused" || outcome === "conflict") {
    const code = Reflect.get(result, "code");
    return {
      outcome: "refused",
      code:
        typeof code === "string" && refusalCodePattern.test(code)
          ? code
          : outcome,
    };
  }
  if (outcome === "invalid_input") return { outcome: "refused", code: outcome };
  if (typeof outcome !== "string" || !succeeded.has(outcome)) return undefined;
  const summary: Record<string, unknown> = {
    operation: arguments_.operation,
    outcome,
  };
  for (const key of idKeys[arguments_.operation]) {
    const value = Reflect.get(result, key);
    if (
      !(key === "generation"
        ? Number.isSafeInteger(value)
        : typeof value === "string" && uuidPattern.test(value))
    )
      return undefined;
    summary[key] = value;
  }
  if (arguments_.operation === "status") return sanitizeStatus(result, summary);
  if (arguments_.operation !== "show") return { outcome: "succeeded", summary };

  const authorization = Reflect.get(result, "authorization");
  if (authorization === null)
    return {
      outcome: "succeeded",
      summary: { ...summary, authorization: null },
    };
  if (typeof authorization !== "object" || Array.isArray(authorization))
    return undefined;
  const read = (key: string) => Reflect.get(authorization, key);
  const capabilities = read("capabilities");
  const effectKinds = stringList(read("effectKinds"));
  const roleIds = stringList(read("roleIds"));
  const memberIds = stringList(read("memberIds"));
  const validFrom = read("validFrom");
  const validUntil = read("validUntil");
  if (
    !validUuid(String(read("authorizationId"))) ||
    !validUuid(String(read("evidenceId"))) ||
    !Number.isSafeInteger(read("generation")) ||
    typeof read("revoked") !== "boolean" ||
    effectKinds == null ||
    !effectKinds.every((kind) =>
      (linkedInDeliveryEffectKindNames as readonly string[]).includes(kind),
    ) ||
    roleIds === undefined ||
    (roleIds !== null && !roleIds.every(validUuid)) ||
    memberIds == null ||
    !memberIds.every(validUuid) ||
    typeof validFrom !== "string" ||
    typeof validUntil !== "string" ||
    !Number.isFinite(Date.parse(validFrom)) ||
    !Number.isFinite(Date.parse(validUntil)) ||
    typeof capabilities !== "object" ||
    capabilities === null
  )
    return undefined;
  const capabilitySummary: Record<string, boolean> = {};
  for (const name of linkedInDeliveryCapabilityNames)
    capabilitySummary[name] = Reflect.get(capabilities, name) === true;
  return {
    outcome: "succeeded",
    summary: {
      ...summary,
      authorization: {
        authorizationId: read("authorizationId"),
        evidenceId: read("evidenceId"),
        generation: read("generation"),
        revoked: read("revoked"),
        effectKinds,
        roleIds,
        memberIds,
        validFrom,
        validUntil,
        capabilities: capabilitySummary,
      },
    },
  };
}

export async function executeLinkedInDeliveryAuthorityOperation(
  config: SendingReleaseAuthorityConfig,
  arguments_: LinkedInDeliveryAuthorityArguments,
  createClient: (connectionString: string) => DatabaseClient = (
    connectionString,
  ) => {
    const client = new Client(
      linkedInDeliveryAuthorityClientConfig(connectionString),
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
): Promise<LinkedInDeliveryAuthorityResult> {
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
    const door = doorFor(arguments_);
    const result = await client.query(
      door.call.statement,
      door.call.parameters,
    );
    const sanitized = sanitizeLinkedInDeliveryAuthorityResult(
      arguments_,
      result.rows,
      door.succeeded,
    );
    if (sanitized === undefined) throw new Error(failureMessage);
    // A refusal recorded nothing worth keeping; roll back to be certain.
    await client.query(
      sanitized.outcome === "succeeded" ? "commit" : "rollback",
    );
    transactionStarted = false;
    return sanitized;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

export async function runLinkedInDeliveryAuthorityCli(
  arguments_: readonly string[],
  dependencies: CliDependencies,
): Promise<number> {
  const parsed = parseLinkedInDeliveryAuthorityArguments(
    arguments_,
    dependencies.now(),
  );
  if (parsed === undefined) {
    dependencies.stderr(usageMessage);
    return 2;
  }
  try {
    const config = dependencies.loadConfig(parsed.environment);
    const result = await dependencies.execute(config, parsed);
    if (result.outcome === "refused") {
      dependencies.stderr(
        `LinkedIn delivery authority operation refused: ${result.code}`,
      );
      return 3;
    }
    dependencies.stdout(JSON.stringify(result.summary));
    return 0;
  } catch {
    // Never echo the error: it can carry the connection string.
    dependencies.stderr(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLinkedInDeliveryAuthorityCli(process.argv.slice(2), {
    execute: executeLinkedInDeliveryAuthorityOperation,
    loadConfig: (environment) =>
      loadLinkedInDeliveryAuthorityConfig(environment, readEnvironment()),
    now: () => new Date(),
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
