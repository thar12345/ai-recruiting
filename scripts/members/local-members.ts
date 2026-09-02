import { randomUUID } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, open, rename, unlink, type FileHandle } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import { normalizeMemberEmail } from "@provena/domain";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";

const configurationFileName = ".provena-local-members.json";
const configurationMaximumBytes = 4_096;
const configurationMode = 0o600;
const configuredMemberCount = 3;
const invalidConfigurationMessage = "Local Member configuration is invalid.";
const configureFailureMessage = "Local Member configuration failed.";
const configureSynchronizationFailureMessage =
  "Local Member configuration was saved, but synchronization failed. Run pnpm local:members:sync or pnpm dev to retry.";
const synchronizeFailureMessage = "Local Member synchronization failed.";
const configureSuccessMessage =
  "Local Member configuration was saved and synchronized.";
const synchronizeSuccessMessage = "Local Member synchronization completed.";
const requireEmptyFailureMessage =
  "Local tests require zero active Members. Run pnpm local:setup, then retry.";
const requireEmptySuccessMessage =
  "Local Member empty-allowlist preflight passed.";
const missingConfigurationMessage =
  "Local Member configuration is not present; existing Member access was left unchanged.";
const usageMessage =
  "Usage: pnpm local:members:configure | pnpm local:members:sync | pnpm local:members:require-empty";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

export const localMemberConfigurationPath = fileURLToPath(
  new URL(`../../${configurationFileName}`, import.meta.url),
);

type LocalMemberEmails = readonly [string, string, string];

export interface LocalMemberConfiguration {
  readonly emails: LocalMemberEmails;
  readonly version: 1;
}

export type LocalMemberConfigurationRead =
  | {
      readonly configuration: LocalMemberConfiguration;
      readonly status: "configured";
    }
  | { readonly status: "missing" };

export interface LocalMemberQueryClient {
  readonly query: (
    statement: string,
    parameters?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

interface LocalMemberDatabaseClient extends LocalMemberQueryClient {
  readonly connect: () => Promise<void>;
  readonly end: () => Promise<void>;
}

interface LocalMemberPreparedSession {
  readonly dispose: () => boolean;
  readonly verifyTopology: () => Promise<unknown>;
}

export interface LocalMemberSyncDependencies {
  readonly createClient: (
    configuration: Readonly<ClientConfig>,
  ) => LocalMemberDatabaseClient;
  readonly prepareSession: () => LocalMemberPreparedSession | null;
}

export interface LocalMembersCliDependencies {
  readonly prompt: (position: 1 | 2 | 3) => Promise<string>;
  readonly readConfiguration: () => Promise<LocalMemberConfigurationRead>;
  readonly requireEmpty: () => Promise<void>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
  readonly synchronize: (
    configuration: LocalMemberConfiguration,
  ) => Promise<void>;
  readonly writeConfiguration: (
    configuration: LocalMemberConfiguration,
  ) => Promise<void>;
}

function failInvalidConfiguration(): never {
  throw new Error(invalidConfigurationMessage);
}

function failSynchronization(): never {
  throw new Error(synchronizeFailureMessage);
}

function failRequireEmpty(): never {
  throw new Error(requireEmptyFailureMessage);
}

function compareCanonicalStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function exactObjectKeys(value: object, expected: readonly string[]): boolean {
  try {
    const keys = Object.keys(value).sort(compareCanonicalStrings);
    return (
      keys.length === expected.length &&
      expected.every((key, index) => keys[index] === key)
    );
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeLocalMemberEmails(
  values: readonly unknown[],
): LocalMemberEmails {
  if (values.length !== configuredMemberCount) failInvalidConfiguration();

  const normalized: string[] = [];
  for (const value of values) {
    const result = normalizeMemberEmail(value);
    if (!result.ok) failInvalidConfiguration();
    normalized.push(result.value);
  }
  normalized.sort(compareCanonicalStrings);
  if (new Set(normalized).size !== configuredMemberCount) {
    failInvalidConfiguration();
  }
  const first = normalized[0];
  const second = normalized[1];
  const third = normalized[2];
  if (first === undefined || second === undefined || third === undefined) {
    failInvalidConfiguration();
  }
  return Object.freeze([first, second, third]);
}

function configurationFromUnknown(value: unknown): LocalMemberConfiguration {
  if (
    !isRecord(value) ||
    !exactObjectKeys(value, ["emails", "version"]) ||
    value.version !== 1 ||
    !Array.isArray(value.emails)
  ) {
    failInvalidConfiguration();
  }

  const normalized = normalizeLocalMemberEmails(value.emails);
  if (
    value.emails.some(
      (email, index) =>
        typeof email !== "string" || email !== normalized[index],
    )
  ) {
    failInvalidConfiguration();
  }
  return Object.freeze({ emails: normalized, version: 1 as const });
}

export function createLocalMemberConfiguration(
  emails: readonly unknown[],
): LocalMemberConfiguration {
  return Object.freeze({
    emails: normalizeLocalMemberEmails(emails),
    version: 1 as const,
  });
}

export function parseLocalMemberConfiguration(
  contents: string,
): LocalMemberConfiguration {
  if (Buffer.byteLength(contents, "utf8") > configurationMaximumBytes) {
    failInvalidConfiguration();
  }
  try {
    return configurationFromUnknown(JSON.parse(contents) as unknown);
  } catch {
    failInvalidConfiguration();
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function safeConfigurationStats(stats: Stats): boolean {
  const getuid = process.getuid;
  return (
    stats.isFile() &&
    stats.nlink === 1 &&
    (stats.mode & 0o7777) === configurationMode &&
    stats.size >= 0 &&
    stats.size <= configurationMaximumBytes &&
    (getuid === undefined || stats.uid === getuid())
  );
}

function sameFile(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

async function inspectConfigurationPath(
  configurationPath: string,
): Promise<Stats | null> {
  try {
    return await lstat(configurationPath);
  } catch (error) {
    if (isNotFound(error)) return null;
    failInvalidConfiguration();
  }
}

async function closeHandle(handle: FileHandle | undefined): Promise<boolean> {
  if (handle === undefined) return true;
  try {
    await handle.close();
    return true;
  } catch {
    return false;
  }
}

export async function readLocalMemberConfiguration(
  configurationPath = localMemberConfigurationPath,
): Promise<LocalMemberConfigurationRead> {
  const inspected = await inspectConfigurationPath(configurationPath);
  if (inspected === null) return Object.freeze({ status: "missing" as const });
  if (!safeConfigurationStats(inspected)) failInvalidConfiguration();

  let handle: FileHandle | undefined;
  let configuration: LocalMemberConfiguration | undefined;
  let failed = false;
  try {
    handle = await open(
      configurationPath,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const opened = await handle.stat();
    if (!safeConfigurationStats(opened) || !sameFile(inspected, opened)) {
      failInvalidConfiguration();
    }
    const contents = await handle.readFile({ encoding: "utf8" });
    configuration = parseLocalMemberConfiguration(contents);
  } catch {
    failed = true;
  }
  if (!(await closeHandle(handle))) failed = true;
  if (failed || configuration === undefined) failInvalidConfiguration();
  return Object.freeze({
    configuration,
    status: "configured" as const,
  });
}

function serializedConfiguration(
  configuration: LocalMemberConfiguration,
): string {
  const canonical = configurationFromUnknown(configuration);
  return `${JSON.stringify(canonical, null, 2)}\n`;
}

async function safelyUnlink(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch {
    // A failed temporary-file cleanup is surfaced through the fixed caller error.
  }
}

export async function writeLocalMemberConfiguration(
  configuration: LocalMemberConfiguration,
  configurationPath = localMemberConfigurationPath,
): Promise<void> {
  const initial = await inspectConfigurationPath(configurationPath);
  if (initial !== null && !safeConfigurationStats(initial)) {
    failInvalidConfiguration();
  }

  const contents = serializedConfiguration(configuration);
  if (Buffer.byteLength(contents, "utf8") > configurationMaximumBytes) {
    failInvalidConfiguration();
  }
  const temporaryPath = `${configurationPath}.${process.pid}.${randomUUID()}.tmp`;
  let handle: FileHandle | undefined;
  let moved = false;
  try {
    handle = await open(
      temporaryPath,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      configurationMode,
    );
    await handle.writeFile(contents, { encoding: "utf8" });
    await handle.chmod(configurationMode);
    await handle.sync();
    const temporaryStats = await handle.stat();
    if (!safeConfigurationStats(temporaryStats)) failInvalidConfiguration();
    if (!(await closeHandle(handle))) failInvalidConfiguration();
    handle = undefined;

    const current = await inspectConfigurationPath(configurationPath);
    if (
      (initial === null && current !== null) ||
      (initial !== null &&
        (current === null ||
          !safeConfigurationStats(current) ||
          !sameFile(initial, current)))
    ) {
      failInvalidConfiguration();
    }
    await rename(temporaryPath, configurationPath);
    moved = true;
    const written = await inspectConfigurationPath(configurationPath);
    if (written === null || !safeConfigurationStats(written)) {
      failInvalidConfiguration();
    }
  } catch {
    failInvalidConfiguration();
  } finally {
    await closeHandle(handle);
    if (!moved) await safelyUnlink(temporaryPath);
  }
}

export function localMemberDatabaseClientConfig(): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_local_member_sync",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

const systemSyncDependencies = Object.freeze({
  createClient: (configuration: Readonly<ClientConfig>) => {
    const client = new Client(configuration);
    return {
      connect: async (): Promise<void> => {
        await client.connect();
      },
      end: async (): Promise<void> => {
        await client.end();
      },
      query: async (statement: string, parameters?: readonly unknown[]) => {
        const result =
          parameters === undefined
            ? await client.query<Record<string, unknown>>(statement)
            : await client.query<Record<string, unknown>>(statement, [
                ...parameters,
              ]);
        return Object.freeze({ rows: result.rows });
      },
    };
  },
  prepareSession: (): LocalMemberPreparedSession | null => {
    const prepared = prepareLocalSupabaseSession();
    if (!("session" in prepared)) return null;
    return Object.freeze({
      dispose: prepared.session.dispose,
      verifyTopology: () =>
        verifyLocalSupabaseTopology(prepared.session.runtime),
    });
  },
} satisfies LocalMemberSyncDependencies);

function exactReadyTopology(value: unknown): boolean {
  return (
    isRecord(value) &&
    exactObjectKeys(value, ["state"]) &&
    value.state === "ready"
  );
}

type ExistingMember = Readonly<{
  email: string;
  memberId: string;
  status: "active" | "revoked";
}>;

function existingMembers(
  rows: readonly Record<string, unknown>[],
  configuration: LocalMemberConfiguration,
): ReadonlyMap<string, ExistingMember> {
  const members = new Map<string, ExistingMember>();
  for (const row of rows) {
    const email = row.email;
    const memberId = row.member_id;
    const status = row.status;
    if (
      typeof email !== "string" ||
      !configuration.emails.includes(email) ||
      typeof memberId !== "string" ||
      !uuidPattern.test(memberId) ||
      (status !== "active" && status !== "revoked") ||
      members.has(email)
    ) {
      failSynchronization();
    }
    members.set(email, Object.freeze({ email, memberId, status }));
  }
  return members;
}

function returnedMemberId(rows: readonly Record<string, unknown>[]): string {
  const memberId = rows[0]?.member_id;
  if (
    rows.length !== 1 ||
    typeof memberId !== "string" ||
    !uuidPattern.test(memberId)
  ) {
    failSynchronization();
  }
  return memberId;
}

async function appendStatusAudit(
  client: LocalMemberDatabaseClient,
  action:
    "member.local_allowlist_created" | "member.local_allowlist_reactivated",
  memberId: string,
): Promise<void> {
  const beforeStatus =
    action === "member.local_allowlist_reactivated" ? "revoked" : null;
  await client.query(
    `insert into app.audit_events (
       action,
       resource_type,
       resource_id,
       actor_kind,
       before_json,
       after_json,
       occurred_at
     )
     values (
       $1::text,
       'member',
       $2::uuid,
       'system'::app.actor_kind,
       case
         when $3::text is null then null
         else pg_catalog.jsonb_build_object('status', $3::text)
       end,
       pg_catalog.jsonb_build_object('status', 'active'),
       pg_catalog.transaction_timestamp()
     )`,
    [action, memberId, beforeStatus],
  );
}

async function activateConfiguredMembers(
  client: LocalMemberDatabaseClient,
  configuration: LocalMemberConfiguration,
): Promise<void> {
  const selected = await client.query(
    `select
       member_row.id::text as member_id,
       member_row.email::text as email,
       member_row.status::text as status
     from app.members as member_row
     where member_row.email = any($1::extensions.citext[])
     order by member_row.email
     for update`,
    [configuration.emails],
  );
  const current = existingMembers(selected.rows, configuration);

  for (const email of configuration.emails) {
    const member = current.get(email);
    if (member?.status === "active") continue;

    if (member === undefined) {
      const inserted = await client.query(
        `insert into app.members as member_row (email)
         values ($1::extensions.citext)
         returning member_row.id::text as member_id`,
        [email],
      );
      await appendStatusAudit(
        client,
        "member.local_allowlist_created",
        returnedMemberId(inserted.rows),
      );
      continue;
    }

    const reactivated = await client.query(
      `update app.members as member_row
       set
         auth_user_id = null,
         display_name = null,
         avatar_url = null,
         status = 'active'::app.member_status,
         added_by_member_id = null,
         revoked_by_member_id = null,
         added_at = pg_catalog.transaction_timestamp(),
         revoked_at = null,
         last_authenticated_at = null,
         lock_version = member_row.lock_version + 1,
         updated_at = pg_catalog.transaction_timestamp()
       where member_row.id = $1::uuid
         and member_row.status = 'revoked'::app.member_status
       returning member_row.id::text as member_id`,
      [member.memberId],
    );
    await appendStatusAudit(
      client,
      "member.local_allowlist_reactivated",
      returnedMemberId(reactivated.rows),
    );
  }

  const verified = await client.query(
    `select member_row.email::text as email
     from app.members as member_row
     where member_row.status = 'active'::app.member_status
       and member_row.email = any($1::extensions.citext[])
     order by member_row.email::text collate pg_catalog."C"`,
    [configuration.emails],
  );
  const activeEmails = verified.rows.map((row) => row.email);
  if (
    activeEmails.length !== configuredMemberCount ||
    activeEmails.some(
      (email, index) =>
        typeof email !== "string" || email !== configuration.emails[index],
    )
  ) {
    failSynchronization();
  }
}

export async function synchronizeLocalMembers(
  suppliedConfiguration: LocalMemberConfiguration,
  dependencies: LocalMemberSyncDependencies = systemSyncDependencies,
): Promise<void> {
  let configuration: LocalMemberConfiguration;
  try {
    configuration = configurationFromUnknown(suppliedConfiguration);
  } catch {
    failSynchronization();
  }

  let failed = false;
  let connected = false;
  let transactionStarted = false;
  let client: LocalMemberDatabaseClient | undefined;
  let session: LocalMemberPreparedSession | null = null;
  try {
    session = dependencies.prepareSession();
    if (session === null) failSynchronization();
    if (!exactReadyTopology(await session.verifyTopology())) {
      failSynchronization();
    }

    client = dependencies.createClient(localMemberDatabaseClientConfig());
    await client.connect();
    connected = true;
    await client.query("begin");
    transactionStarted = true;
    await client.query("set local role provena_migrator");
    await client.query("set local search_path = ''");
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local statement_timeout = '10s'");
    await client.query("lock table app.members in share row exclusive mode");
    await activateConfiguredMembers(client, configuration);
    await client.query("commit");
    transactionStarted = false;
  } catch {
    failed = true;
    if (transactionStarted && client !== undefined) {
      try {
        await client.query("rollback");
      } catch {
        // The fixed failure returned below covers rollback failure without detail.
      }
    }
  } finally {
    if (client !== undefined && (connected || failed)) {
      try {
        await client.end();
      } catch {
        failed = true;
      }
    }
    if (session !== null) {
      try {
        if (session.dispose() !== true) failed = true;
      } catch {
        failed = true;
      }
    }
  }
  if (failed) failSynchronization();
}

export async function requireEmptyLocalMembers(
  dependencies: LocalMemberSyncDependencies = systemSyncDependencies,
): Promise<void> {
  let failed = false;
  let connected = false;
  let transactionStarted = false;
  let client: LocalMemberDatabaseClient | undefined;
  let session: LocalMemberPreparedSession | null = null;
  try {
    session = dependencies.prepareSession();
    if (session === null) failRequireEmpty();
    if (!exactReadyTopology(await session.verifyTopology())) {
      failRequireEmpty();
    }

    client = dependencies.createClient(localMemberDatabaseClientConfig());
    await client.connect();
    connected = true;
    await client.query("begin transaction read only");
    transactionStarted = true;
    await client.query("set local role provena_migrator");
    await client.query("set local search_path = ''");
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local statement_timeout = '10s'");
    await requireNoActiveLocalMembers(client);
    await client.query("commit");
    transactionStarted = false;
  } catch {
    failed = true;
    if (transactionStarted && client !== undefined) {
      try {
        await client.query("rollback");
      } catch {
        // The fixed failure returned below covers rollback failure without detail.
      }
    }
  } finally {
    if (client !== undefined && (connected || failed)) {
      try {
        await client.end();
      } catch {
        failed = true;
      }
    }
    if (session !== null) {
      try {
        if (session.dispose() !== true) failed = true;
      } catch {
        failed = true;
      }
    }
  }
  if (failed) failRequireEmpty();
}

export async function requireNoActiveLocalMembers(
  client: LocalMemberQueryClient,
): Promise<void> {
  const result = await client.query(
    `select pg_catalog.count(*)::text as active_member_count
     from app.members as member_row
     where member_row.status = 'active'::app.member_status`,
  );
  if (result.rows.length !== 1 || result.rows[0]?.active_member_count !== "0") {
    failRequireEmpty();
  }
}

export async function runLocalMembersCli(
  arguments_: readonly string[],
  dependencies: LocalMembersCliDependencies,
): Promise<number> {
  if (
    arguments_.length !== 1 ||
    (arguments_[0] !== "configure" &&
      arguments_[0] !== "sync" &&
      arguments_[0] !== "require-empty")
  ) {
    dependencies.stderr(usageMessage);
    return 2;
  }

  if (arguments_[0] === "configure") {
    let configuration: LocalMemberConfiguration;
    try {
      const supplied = [
        await dependencies.prompt(1),
        await dependencies.prompt(2),
        await dependencies.prompt(3),
      ];
      configuration = createLocalMemberConfiguration(supplied);
      await dependencies.writeConfiguration(configuration);
    } catch {
      dependencies.stderr(configureFailureMessage);
      return 1;
    }

    try {
      await dependencies.synchronize(configuration);
      dependencies.stdout(configureSuccessMessage);
      return 0;
    } catch {
      dependencies.stderr(configureSynchronizationFailureMessage);
      return 1;
    }
  }

  if (arguments_[0] === "require-empty") {
    try {
      await dependencies.requireEmpty();
      dependencies.stdout(requireEmptySuccessMessage);
      return 0;
    } catch {
      dependencies.stderr(requireEmptyFailureMessage);
      return 1;
    }
  }

  try {
    const loaded = await dependencies.readConfiguration();
    if (loaded.status === "missing") {
      dependencies.stdout(missingConfigurationMessage);
      return 0;
    }
    await dependencies.synchronize(loaded.configuration);
    dependencies.stdout(synchronizeSuccessMessage);
    return 0;
  } catch {
    dependencies.stderr(synchronizeFailureMessage);
    return 1;
  }
}

async function runSystemCli(arguments_: readonly string[]): Promise<number> {
  let readline: ReturnType<typeof createInterface> | undefined;
  try {
    return await runLocalMembersCli(arguments_, {
      prompt: (position) => {
        readline ??= createInterface({
          input: process.stdin,
          output: process.stdout,
        });
        return readline.question(`Local Member ${position} email: `);
      },
      readConfiguration: () => readLocalMemberConfiguration(),
      requireEmpty: () => requireEmptyLocalMembers(),
      stderr: (message) => console.error(message),
      stdout: (message) => console.log(message),
      synchronize: (configuration) => synchronizeLocalMembers(configuration),
      writeConfiguration: (configuration) =>
        writeLocalMemberConfiguration(configuration),
    });
  } finally {
    readline?.close();
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runSystemCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
