import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { describeCaughtDiagnostic } from "./cleanup-diagnostics.js";

const confirmation = "--confirm-disposable-local";
const failurePrefix = "SND-20A authority concurrency verification failed";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const credentialDigest = `sha256:${"b".repeat(64)}`;
const capabilityDigest = `sha256:${"a".repeat(64)}`;
const capabilities = [
  "all_step_and_carry_over_counting",
  "counter_reset_time_zone",
  "reopen_unfinished_positions",
  "same_day_counter_preservation",
  "seven_zero_day_restart",
  "stale_control_fencing",
  "unattended_window_expiry",
] as const;

export const authorityConcurrencyStages = [
  "arguments",
  "connect",
  "topology",
  "fixture",
  "evidence",
  "authorization-first",
  "authorization-blocking",
  "authorization-verify",
  "revocation-first",
  "revocation-blocking",
  "revocation-verify",
  "cleanup",
] as const;

export type AuthorityConcurrencyStage =
  (typeof authorityConcurrencyStages)[number];

type CommandOutcome =
  "authorized" | "conflict" | "recorded" | "replayed" | "revoked";

interface CommandResult {
  readonly id: string;
  readonly outcome: CommandOutcome;
}

interface FixtureIds {
  readonly authorizationCorrelationA: string;
  readonly authorizationCorrelationB: string;
  readonly authorizationKeyA: string;
  readonly authorizationKeyB: string;
  readonly capabilityCorrelation: string;
  readonly connectionId: string;
  readonly memberId: string;
  readonly revocationCorrelationA: string;
  readonly revocationCorrelationB: string;
  readonly revocationCorrelationConflict: string;
  readonly revocationKeyA: string;
  readonly revocationKeyB: string;
  readonly revocationKeyConflict: string;
}

function ids(): FixtureIds {
  return {
    authorizationCorrelationA: randomUUID(),
    authorizationCorrelationB: randomUUID(),
    authorizationKeyA: randomUUID(),
    authorizationKeyB: randomUUID(),
    capabilityCorrelation: randomUUID(),
    connectionId: randomUUID(),
    memberId: randomUUID(),
    revocationCorrelationA: randomUUID(),
    revocationCorrelationB: randomUUID(),
    revocationCorrelationConflict: randomUUID(),
    revocationKeyA: randomUUID(),
    revocationKeyB: randomUUID(),
    revocationKeyConflict: randomUUID(),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseAuthorityConcurrencyArguments(
  arguments_: readonly string[],
): boolean {
  return arguments_.length === 1 && arguments_[0] === confirmation;
}

export function parseAuthorityCommandResult(
  value: unknown,
  idField: "authorizationId" | "evidenceId" | "revocationId",
  allowedOutcomes: readonly CommandOutcome[],
): CommandResult | null {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    typeof value.outcome !== "string" ||
    !allowedOutcomes.includes(value.outcome as CommandOutcome) ||
    typeof value[idField] !== "string" ||
    !uuidPattern.test(value[idField])
  ) {
    return null;
  }
  return { id: value[idField], outcome: value.outcome as CommandOutcome };
}

export function formatAuthorityConcurrencyFailure(
  stage: AuthorityConcurrencyStage,
  diagnostic: string | null,
): string {
  const safeStage = authorityConcurrencyStages.includes(stage)
    ? stage
    : "arguments";
  const safeDiagnostic =
    diagnostic !== null &&
    /^[A-Za-z0-9][A-Za-z0-9 .,:/_-]{0,79}$/u.test(diagnostic)
      ? diagnostic
      : diagnostic === null
        ? null
        : "withheld";
  return `${failurePrefix}: stage=${safeStage}${safeDiagnostic === null ? "" : ` cause=${safeDiagnostic}`}.`;
}

function databaseClient(applicationName: string): Client {
  const connectionString = resolveLocalDatabaseConnectionUrl();
  const target = new URL(connectionString);
  if (
    target.protocol !== "postgresql:" ||
    target.hostname !== "127.0.0.1" ||
    target.port !== "54322" ||
    target.pathname !== "/postgres"
  ) {
    throw new Error();
  }
  return new Client({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
  });
}

async function backendPid(client: Client): Promise<number> {
  const result = await client.query<{ readonly pid: number }>(
    "select pg_catalog.pg_backend_pid() as pid",
  );
  const pid = result.rows[0]?.pid;
  if (!Number.isSafeInteger(pid) || pid === undefined) throw new Error();
  return pid;
}

async function requireBlockedBy(
  observer: Client,
  blockedPid: number,
  blockerPid: number,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await observer.query<{ readonly blocked: boolean }>(
      `select $2::integer = any(
         pg_catalog.pg_blocking_pids($1::integer)
       ) as blocked`,
      [blockedPid, blockerPid],
    );
    if (result.rows[0]?.blocked === true) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  throw new Error();
}

async function requireDisposableTopology(owner: Client): Promise<void> {
  const result = await owner.query<{
    readonly database_name: string;
    readonly revision_present: boolean;
    readonly server_version: number;
  }>(
    `select
       pg_catalog.current_database() as database_name,
       pg_catalog.current_setting('server_version_num')::integer as server_version,
       pg_catalog.to_regprocedure(
         'private.authorize_sending_release(uuid,uuid,text,timestamp with time zone,timestamp with time zone,uuid,uuid)'
       ) is not null
       and exists (
         select 1 from app.schema_revisions
         where revision = '20260913160000'
       ) as revision_present`,
  );
  const row = result.rows[0];
  if (
    result.rows.length !== 1 ||
    row?.database_name !== "postgres" ||
    row.server_version < 170_000 ||
    !row.revision_present
  ) {
    throw new Error();
  }
}

async function createFixture(
  owner: Client,
  fixture: FixtureIds,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const existing = await owner.query<{ readonly connection_count: string }>(
      `select pg_catalog.count(*)::text as connection_count
       from app.provider_connections
       where provider = 'instantly' and scope_type = 'global'
         and scope_key = 'global'`,
    );
    if (existing.rows[0]?.connection_count !== "0") throw new Error();
    await owner.query(
      `insert into app.members(id,email,display_name)
       values($1::uuid,$2::extensions.citext,'SND-20A Concurrency Operator')`,
      [fixture.memberId, `snd20a-${fixture.memberId}@example.invalid`],
    );
    await owner.query(
      `insert into app.provider_connections(
         id,provider,scope_type,scope_key,display_name,status,config_json,
         capabilities_json,connected_at,last_health_check_at,created_by_member_id
       ) values(
         $1::uuid,'instantly','global','global','Synthetic SND-20A Instantly',
         'connected','{"workspace_id":"synthetic-workspace"}'::jsonb,'{}'::jsonb,
         pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp(),$2::uuid
       )`,
      [fixture.connectionId, fixture.memberId],
    );
    await owner.query("commit");
  } catch (caught) {
    await owner.query("rollback").catch(() => undefined);
    throw caught;
  }
}

async function recordEvidence(
  operator: Client,
  fixture: FixtureIds,
): Promise<string> {
  await operator.query("begin");
  try {
    await operator.query("set local role provena_release_operator");
    const result = await operator.query<{ readonly result: unknown }>(
      `select private.record_sending_release_capability_evidence(
         $1::uuid,'synthetic-workspace',$2::text,$3::text[],
         pg_catalog.clock_timestamp(),pg_catalog.clock_timestamp() + interval '7 days',
         $4::text,$5::uuid,$6::uuid
       ) as result`,
      [
        fixture.connectionId,
        credentialDigest,
        capabilities,
        capabilityDigest,
        fixture.memberId,
        fixture.capabilityCorrelation,
      ],
    );
    const parsed = parseAuthorityCommandResult(
      result.rows[0]?.result,
      "evidenceId",
      ["recorded"],
    );
    if (parsed === null) throw new Error();
    await operator.query("commit");
    return parsed.id;
  } catch (caught) {
    await operator.query("rollback").catch(() => undefined);
    throw caught;
  }
}

async function beginAuthorization(
  client: Client,
  evidenceId: string,
  fixture: FixtureIds,
  side: "A" | "B",
): Promise<CommandResult> {
  await client.query("begin");
  await client.query("set local role provena_release_operator");
  const result = await client.query<{ readonly result: unknown }>(
    `select private.authorize_sending_release(
       $1::uuid,$2::uuid,'Synthetic concurrency verification',
       pg_catalog.clock_timestamp() - interval '1 second',
       pg_catalog.clock_timestamp() + interval '1 day',$3::uuid,$4::uuid
     ) as result`,
    [
      evidenceId,
      fixture.memberId,
      side === "A" ? fixture.authorizationKeyA : fixture.authorizationKeyB,
      side === "A"
        ? fixture.authorizationCorrelationA
        : fixture.authorizationCorrelationB,
    ],
  );
  const parsed = parseAuthorityCommandResult(
    result.rows[0]?.result,
    "authorizationId",
    ["authorized"],
  );
  if (parsed === null) throw new Error();
  return parsed;
}

async function beginRevocation(
  client: Client,
  authorizationId: string,
  fixture: FixtureIds,
  side: "A" | "B",
): Promise<CommandResult> {
  await client.query("begin");
  await client.query("set local role provena_release_operator");
  const result = await client.query<{ readonly result: unknown }>(
    `select private.revoke_sending_release_authorization(
       $1::uuid,$2::uuid,'Synthetic concurrent revocation',$3::uuid,$4::uuid
     ) as result`,
    [
      authorizationId,
      fixture.memberId,
      side === "A" ? fixture.revocationKeyA : fixture.revocationKeyB,
      side === "A"
        ? fixture.revocationCorrelationA
        : fixture.revocationCorrelationB,
    ],
  );
  const parsed = parseAuthorityCommandResult(
    result.rows[0]?.result,
    "revocationId",
    side === "A" ? ["revoked"] : ["replayed"],
  );
  if (parsed === null) throw new Error();
  return parsed;
}

async function requireAuthorizationState(
  owner: Client,
  fixture: FixtureIds,
  authorizationA: CommandResult,
  authorizationB: CommandResult,
): Promise<void> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<{
      readonly generation: string;
      readonly id: string;
    }>(
      `select id::text,generation::text
       from app.sending_release_authorizations
       where provider_connection_id = $1::uuid
       order by generation`,
      [fixture.connectionId],
    );
    if (
      result.rows.length !== 2 ||
      result.rows[0]?.id !== authorizationA.id ||
      result.rows[0].generation !== "1" ||
      result.rows[1]?.id !== authorizationB.id ||
      result.rows[1].generation !== "2" ||
      authorizationA.id === authorizationB.id
    ) {
      throw new Error();
    }
    await owner.query("commit");
  } catch (caught) {
    await owner.query("rollback").catch(() => undefined);
    throw caught;
  }
}

async function requireRevocationState(
  owner: Client,
  operator: Client,
  fixture: FixtureIds,
  authorizationId: string,
  winner: CommandResult,
  replay: CommandResult,
): Promise<void> {
  if (winner.id !== replay.id) throw new Error();
  await operator.query("begin");
  try {
    await operator.query("set local role provena_release_operator");
    const conflictResult = await operator.query<{ readonly result: unknown }>(
      `select private.revoke_sending_release_authorization(
         $1::uuid,$2::uuid,'Synthetic conflicting revocation',$3::uuid,$4::uuid
       ) as result`,
      [
        authorizationId,
        fixture.memberId,
        fixture.revocationKeyConflict,
        fixture.revocationCorrelationConflict,
      ],
    );
    const conflict = parseAuthorityCommandResult(
      conflictResult.rows[0]?.result,
      "revocationId",
      ["conflict"],
    );
    if (conflict === null || conflict.id !== winner.id) throw new Error();
    await operator.query("commit");
  } catch (caught) {
    await operator.query("rollback").catch(() => undefined);
    throw caught;
  }

  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<{ readonly count: string }>(
      `select pg_catalog.count(*)::text as count
       from app.sending_release_authorization_revocations
       where authorization_id = $1::uuid`,
      [authorizationId],
    );
    if (result.rows[0]?.count !== "1") throw new Error();
    await owner.query("commit");
  } catch (caught) {
    await owner.query("rollback").catch(() => undefined);
    throw caught;
  }
}

async function removeFixture(
  owner: Client,
  fixture: FixtureIds,
): Promise<void> {
  await owner.query("rollback").catch(() => undefined);
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.audit_events
       where correlation_id = any($1::uuid[])`,
      [
        [
          fixture.capabilityCorrelation,
          fixture.authorizationCorrelationA,
          fixture.authorizationCorrelationB,
          fixture.revocationCorrelationA,
          fixture.revocationCorrelationB,
          fixture.revocationCorrelationConflict,
        ],
      ],
    );
    await owner.query(
      `delete from app.sending_release_authorization_revocations
       where authorization_id in (
         select id from app.sending_release_authorizations
         where provider_connection_id = $1::uuid
       )`,
      [fixture.connectionId],
    );
    await owner.query(
      `delete from app.sending_release_authorizations
       where provider_connection_id = $1::uuid`,
      [fixture.connectionId],
    );
    await owner.query(
      `delete from app.sending_release_capability_evidence
       where provider_connection_id = $1::uuid`,
      [fixture.connectionId],
    );
    await owner.query(
      "delete from app.provider_connections where id = $1::uuid",
      [fixture.connectionId],
    );
    await owner.query("delete from app.members where id = $1::uuid", [
      fixture.memberId,
    ]);
    await owner.query("commit");
  } catch (caught) {
    await owner.query("rollback").catch(() => undefined);
    throw caught;
  }
}

export async function verifySendingReleaseAuthorityConcurrency(): Promise<void> {
  const fixture = ids();
  const owner = databaseClient("snd20a-authority-owner");
  const authorizationA = databaseClient("snd20a-authorization-a");
  const authorizationB = databaseClient("snd20a-authorization-b");
  const revocationA = databaseClient("snd20a-revocation-a");
  const revocationB = databaseClient("snd20a-revocation-b");
  const observer = databaseClient("snd20a-lock-observer");
  const clients = [
    owner,
    authorizationA,
    authorizationB,
    revocationA,
    revocationB,
    observer,
  ];
  let stage: AuthorityConcurrencyStage = "connect";
  let fixtureCreated = false;
  let failureInFlight = false;
  let cleanupFailure: string | null = null;

  try {
    await Promise.all(clients.map((client) => client.connect()));
    stage = "topology";
    await requireDisposableTopology(owner);
    stage = "fixture";
    await createFixture(owner, fixture);
    fixtureCreated = true;
    stage = "evidence";
    const evidenceId = await recordEvidence(owner, fixture);

    const authorizationPidA = await backendPid(authorizationA);
    const authorizationPidB = await backendPid(authorizationB);
    stage = "authorization-first";
    const firstAuthorization = await beginAuthorization(
      authorizationA,
      evidenceId,
      fixture,
      "A",
    );
    stage = "authorization-blocking";
    const secondAuthorizationPromise = beginAuthorization(
      authorizationB,
      evidenceId,
      fixture,
      "B",
    );
    await requireBlockedBy(observer, authorizationPidB, authorizationPidA);
    await authorizationA.query("commit");
    const secondAuthorization = await secondAuthorizationPromise;
    await authorizationB.query("commit");
    stage = "authorization-verify";
    await requireAuthorizationState(
      owner,
      fixture,
      firstAuthorization,
      secondAuthorization,
    );

    const revocationPidA = await backendPid(revocationA);
    const revocationPidB = await backendPid(revocationB);
    stage = "revocation-first";
    const firstRevocation = await beginRevocation(
      revocationA,
      firstAuthorization.id,
      fixture,
      "A",
    );
    stage = "revocation-blocking";
    const secondRevocationPromise = beginRevocation(
      revocationB,
      firstAuthorization.id,
      fixture,
      "B",
    );
    await requireBlockedBy(observer, revocationPidB, revocationPidA);
    await revocationA.query("commit");
    const secondRevocation = await secondRevocationPromise;
    await revocationB.query("commit");
    stage = "revocation-verify";
    await requireRevocationState(
      owner,
      observer,
      fixture,
      firstAuthorization.id,
      firstRevocation,
      secondRevocation,
    );
  } catch (caught) {
    failureInFlight = true;
    throw new Error(
      formatAuthorityConcurrencyFailure(
        stage,
        describeCaughtDiagnostic(caught),
      ),
    );
  } finally {
    await Promise.all(
      clients
        .filter((client) => client !== owner)
        .map((client) => client.query("rollback").catch(() => undefined)),
    );
    if (fixtureCreated) {
      try {
        await removeFixture(owner, fixture);
      } catch (caught) {
        cleanupFailure = formatAuthorityConcurrencyFailure(
          "cleanup",
          describeCaughtDiagnostic(caught),
        );
        if (failureInFlight) console.error(cleanupFailure);
      }
    }
    await Promise.all(
      clients.map((client) => client.end().catch(() => undefined)),
    );
    if (!failureInFlight && cleanupFailure !== null) {
      throw new Error(cleanupFailure);
    }
  }
}

export async function runSendingReleaseAuthorityConcurrencyCli(
  arguments_: readonly string[],
): Promise<number> {
  if (!parseAuthorityConcurrencyArguments(arguments_)) {
    console.error(
      `Usage: pnpm test:sending-release-authority-concurrency ${confirmation}`,
    );
    return 2;
  }
  try {
    await verifySendingReleaseAuthorityConcurrency();
    console.log("SND-20A authority concurrency verification passed.");
    return 0;
  } catch (caught) {
    console.error(
      caught instanceof Error && caught.message.startsWith(failurePrefix)
        ? caught.message
        : formatAuthorityConcurrencyFailure(
            "connect",
            describeCaughtDiagnostic(caught),
          ),
    );
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runSendingReleaseAuthorityConcurrencyCli(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
  );
}
