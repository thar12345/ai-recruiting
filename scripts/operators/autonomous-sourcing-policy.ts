import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import {
  autonomousSourcingPolicyRequestProblemCodes,
  parseAutonomousSourcingPolicyChangeRequest,
} from "@provena/contracts";
import { verifiedPostgresConnection } from "@provena/database/transport-security";
import {
  autonomousSourcingPolicyProblemCodes,
  autonomousSourcingPolicySettingKeys,
  autonomousSourcingPolicySettings,
  isAutonomousSourcingPolicyDate,
  type AutonomousSourcingPolicySetting,
} from "@provena/domain";

import {
  loadMemberBootstrapConfig,
  readEnvironment,
  type MemberBootstrapConfig,
  type MemberBootstrapEnvironment,
} from "../members/bootstrap.js";

const failureMessage = "Autonomous sourcing policy command failed.";
export const autonomousSourcingPolicyUsageMessage = [
  "Usage:",
  "  pnpm --silent autonomous-sourcing:policy show --environment <local|staging|production> [--history <1-200>] [--json]",
  "  pnpm --silent autonomous-sourcing:policy set --environment <local|staging|production> --expected-version <n> --actor-member-id <uuid> --reason-file <path> (--changes '<json object>' | --changes-file <path>)",
  "The reason is read from a file so that it never travels in a command line, which pnpm prints unless it is run with --silent.",
].join("\n");
const changesFileBytes = 65_536;
const defaultHistory = 20;
const maximumHistory = 200;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type AutonomousSourcingPolicyEnvironment = MemberBootstrapEnvironment;

export type AutonomousSourcingPolicyArguments =
  | Readonly<{
      action: "show";
      environment: AutonomousSourcingPolicyEnvironment;
      history: number;
      json: boolean;
    }>
  | Readonly<{
      action: "set";
      actorMemberId: string;
      changes: Readonly<{ file: string } | { inline: string }>;
      environment: AutonomousSourcingPolicyEnvironment;
      expectedVersion: number;
      reasonFile: string;
    }>;

const outcomes = [
  "changed",
  "unchanged",
  "version_conflict",
  "invalid_request",
] as const;
export type AutonomousSourcingPolicyOutcome = (typeof outcomes)[number];

export interface AutonomousSourcingPolicyProblemLine {
  readonly code: string;
  readonly maximum: number | null;
  readonly minimum: number | null;
  readonly setting: string;
}

export interface AutonomousSourcingPolicySetResult {
  readonly changedKeys: readonly string[];
  readonly outcome: AutonomousSourcingPolicyOutcome;
  readonly problems: readonly AutonomousSourcingPolicyProblemLine[];
  readonly rolesOverMonthlyCap: number | null;
  readonly version: number | null;
}

export interface AutonomousSourcingPolicyHistoryEntry {
  readonly actorMemberId: string;
  readonly changedAt: string;
  readonly changedKeys: readonly string[];
  readonly policyVersionId: string;
  readonly version: number;
}

export interface AutonomousSourcingPolicyDescription {
  readonly changedAt: string;
  readonly history: readonly AutonomousSourcingPolicyHistoryEntry[];
  readonly historyTruncated: boolean;
  readonly origin: "migration" | "operator";
  readonly policyVersionId: string;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly version: number;
}

interface PolicyDatabaseClient {
  readonly connect: () => Promise<void>;
  readonly end: () => Promise<void>;
  readonly query: (
    statement: string,
    parameters?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

interface PolicyDependencies {
  readonly describe: (
    config: MemberBootstrapConfig,
    historyLimit: number,
  ) => Promise<AutonomousSourcingPolicyDescription>;
  readonly loadConfig: (
    environment: AutonomousSourcingPolicyEnvironment,
  ) => MemberBootstrapConfig;
  readonly readTextFile: (path: string) => Promise<string>;
  readonly set: (
    config: MemberBootstrapConfig,
    request: {
      readonly actorMemberId: string;
      readonly changes: Readonly<Record<string, unknown>>;
      readonly expectedVersion: number;
      readonly reason: string;
    },
  ) => Promise<AutonomousSourcingPolicySetResult>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

function flagMap(
  words: readonly string[],
  valued: ReadonlySet<string>,
  bare: ReadonlySet<string>,
): ReadonlyMap<string, string | true> | undefined {
  const flags = new Map<string, string | true>();
  for (let index = 0; index < words.length; index += 1) {
    const name = words[index];
    if (name === undefined || flags.has(name)) return undefined;
    if (bare.has(name)) {
      flags.set(name, true);
    } else if (valued.has(name)) {
      const value = words[index + 1];
      if (value === undefined) return undefined;
      flags.set(name, value);
      index += 1;
    } else {
      return undefined;
    }
  }
  return flags;
}

function integerText(
  value: string | true | undefined,
  minimum: number,
  maximum: number,
): number | undefined {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/u.test(value))
    return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : undefined;
}

function environmentOf(
  value: string | true | undefined,
): AutonomousSourcingPolicyEnvironment | undefined {
  return value === "local" || value === "staging" || value === "production"
    ? value
    : undefined;
}

export function parseAutonomousSourcingPolicyArguments(
  arguments_: readonly string[],
): AutonomousSourcingPolicyArguments | undefined {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  const [action, ...words] = normalized;
  if (action === "show") {
    const flags = flagMap(
      words,
      new Set(["--environment", "--history"]),
      new Set(["--json"]),
    );
    const environment = environmentOf(flags?.get("--environment"));
    const history = flags?.has("--history")
      ? integerText(flags.get("--history"), 1, maximumHistory)
      : defaultHistory;
    if (
      flags === undefined ||
      environment === undefined ||
      history === undefined
    )
      return undefined;
    return { action, environment, history, json: flags.has("--json") };
  }
  if (action === "set") {
    const flags = flagMap(
      words,
      new Set([
        "--actor-member-id",
        "--changes",
        "--changes-file",
        "--environment",
        "--expected-version",
        "--reason-file",
      ]),
      new Set(),
    );
    const environment = environmentOf(flags?.get("--environment"));
    const actorMemberId = flags?.get("--actor-member-id");
    const reasonFile = flags?.get("--reason-file");
    const inline = flags?.get("--changes");
    const file = flags?.get("--changes-file");
    const expectedVersion = integerText(
      flags?.get("--expected-version"),
      1,
      2_147_483_647,
    );
    if (
      flags === undefined ||
      environment === undefined ||
      typeof actorMemberId !== "string" ||
      !uuidPattern.test(actorMemberId) ||
      typeof reasonFile !== "string" ||
      expectedVersion === undefined ||
      flags.size !== 5 ||
      (typeof inline === "string") === (typeof file === "string")
    ) {
      return undefined;
    }
    return {
      action,
      actorMemberId,
      changes:
        typeof inline === "string" ? { inline } : { file: file as string },
      environment,
      expectedVersion,
      reasonFile,
    };
  }
  return undefined;
}

export function autonomousSourcingPolicyClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_autonomous_sourcing_policy",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

function realClient(connectionString: string): PolicyDatabaseClient {
  const client = new Client(
    autonomousSourcingPolicyClientConfig(connectionString),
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
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function knownKeys(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (key) =>
        typeof key === "string" &&
        autonomousSourcingPolicySettingKeys.includes(key),
    )
  );
}

const knownProblemCodes: readonly string[] = [
  ...autonomousSourcingPolicyProblemCodes,
  ...autonomousSourcingPolicyRequestProblemCodes,
];

function numberOrNull(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : undefined;
}

function readProblems(
  value: unknown,
): readonly AutonomousSourcingPolicyProblemLine[] {
  if (!Array.isArray(value)) throw new Error(failureMessage);
  return value.map((entry) => {
    if (
      !isRecord(entry) ||
      !hasExactKeys(entry, ["code", "maximum", "minimum", "setting"]) ||
      typeof entry.code !== "string" ||
      !knownProblemCodes.includes(entry.code) ||
      typeof entry.setting !== "string" ||
      !/^[A-Za-z0-9_]{1,80}$/u.test(entry.setting)
    ) {
      throw new Error(failureMessage);
    }
    const minimum = numberOrNull(entry.minimum);
    const maximum = numberOrNull(entry.maximum);
    if (minimum === undefined || maximum === undefined)
      throw new Error(failureMessage);
    return {
      code: entry.code,
      maximum,
      minimum,
      setting: entry.setting,
    };
  });
}

function readSetResult(
  row: Record<string, unknown> | undefined,
): AutonomousSourcingPolicySetResult {
  if (
    row === undefined ||
    !hasExactKeys(row, [
      "changed_keys",
      "outcome",
      "policy_version_id",
      "problems",
      "roles_over_monthly_cap",
      "version_number",
    ]) ||
    typeof row.outcome !== "string" ||
    !outcomes.some((outcome) => outcome === row.outcome)
  ) {
    throw new Error(failureMessage);
  }
  const outcome = row.outcome as AutonomousSourcingPolicyOutcome;
  const version = numberOrNull(row.version_number);
  const rolesOverMonthlyCap = numberOrNull(row.roles_over_monthly_cap);
  if (version === undefined || rolesOverMonthlyCap === undefined)
    throw new Error(failureMessage);
  if (
    row.policy_version_id !== null &&
    !(
      typeof row.policy_version_id === "string" &&
      uuidPattern.test(row.policy_version_id)
    )
  ) {
    throw new Error(failureMessage);
  }
  if (
    row.changed_keys !== null &&
    !(Array.isArray(row.changed_keys) && knownKeys(row.changed_keys))
  ) {
    throw new Error(failureMessage);
  }
  const problems =
    outcome === "invalid_request" ? readProblems(row.problems) : [];
  if (outcome !== "invalid_request" && row.problems !== null)
    throw new Error(failureMessage);
  if (outcome !== "invalid_request" && version === null)
    throw new Error(failureMessage);
  if (
    (outcome === "changed" || outcome === "unchanged") &&
    rolesOverMonthlyCap === null
  )
    throw new Error(failureMessage);
  return {
    changedKeys: row.changed_keys === null ? [] : row.changed_keys,
    outcome,
    problems,
    rolesOverMonthlyCap,
    version,
  };
}

export async function setAutonomousSourcingPolicy(
  config: MemberBootstrapConfig,
  request: {
    readonly actorMemberId: string;
    readonly changes: Readonly<Record<string, unknown>>;
    readonly expectedVersion: number;
    readonly reason: string;
  },
  createClient: (connectionString: string) => PolicyDatabaseClient = realClient,
): Promise<AutonomousSourcingPolicySetResult> {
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
      `select set_door.outcome, set_door.version_number, set_door.policy_version_id,
         set_door.changed_keys, set_door.problems, set_door.roles_over_monthly_cap
       from private.set_autonomous_sourcing_policy(
         $1::uuid, $2::integer, $3::jsonb, $4::text) as set_door`,
      [
        request.actorMemberId,
        request.expectedVersion,
        JSON.stringify(request.changes),
        request.reason,
      ],
    );
    if (result.rows.length !== 1) throw new Error(failureMessage);
    const answer = readSetResult(result.rows[0]);
    await client.query("commit");
    transactionStarted = false;
    return answer;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

function settingValueIsValid(
  setting: AutonomousSourcingPolicySetting,
  value: unknown,
): boolean {
  switch (setting.kind) {
    case "integer":
      return typeof value === "number" && Number.isSafeInteger(value);
    case "switch":
      return typeof value === "boolean";
    case "date":
      return value === null || isAutonomousSourcingPolicyDate(value);
    case "rules":
      return isRecord(value);
  }
}

function readDescription(
  row: Record<string, unknown> | undefined,
): AutonomousSourcingPolicyDescription {
  if (
    row === undefined ||
    !hasExactKeys(row, ["current_json", "history_json", "history_truncated"]) ||
    !isRecord(row.current_json) ||
    !Array.isArray(row.history_json) ||
    typeof row.history_truncated !== "boolean"
  ) {
    throw new Error(failureMessage);
  }
  const current = row.current_json;
  if (
    !hasExactKeys(current, [
      "createdAt",
      "origin",
      "policyVersionId",
      "reason",
      "settings",
      "versionNumber",
    ]) ||
    (current.origin !== "migration" && current.origin !== "operator") ||
    typeof current.policyVersionId !== "string" ||
    !uuidPattern.test(current.policyVersionId) ||
    typeof current.createdAt !== "string" ||
    typeof current.versionNumber !== "number" ||
    !Number.isSafeInteger(current.versionNumber) ||
    current.versionNumber < 1 ||
    (current.reason !== null && typeof current.reason !== "string") ||
    !isRecord(current.settings) ||
    !hasExactKeys(current.settings, autonomousSourcingPolicySettingKeys)
  ) {
    throw new Error(failureMessage);
  }
  const settings = current.settings;
  for (const setting of autonomousSourcingPolicySettings) {
    if (!settingValueIsValid(setting, settings[setting.key])) {
      throw new Error(failureMessage);
    }
  }
  const history = row.history_json.map(
    (entry): AutonomousSourcingPolicyHistoryEntry => {
      if (
        !isRecord(entry) ||
        !hasExactKeys(entry, [
          "actorMemberId",
          "after",
          "before",
          "changedKeys",
          "createdAt",
          "policyVersionId",
          "reason",
          "versionNumber",
        ]) ||
        typeof entry.actorMemberId !== "string" ||
        !uuidPattern.test(entry.actorMemberId) ||
        typeof entry.policyVersionId !== "string" ||
        !uuidPattern.test(entry.policyVersionId) ||
        typeof entry.createdAt !== "string" ||
        typeof entry.reason !== "string" ||
        typeof entry.versionNumber !== "number" ||
        !Number.isSafeInteger(entry.versionNumber) ||
        !knownKeys(entry.changedKeys) ||
        !isRecord(entry.before) ||
        !isRecord(entry.after)
      ) {
        throw new Error(failureMessage);
      }
      return {
        actorMemberId: entry.actorMemberId,
        changedAt: entry.createdAt,
        changedKeys: entry.changedKeys,
        policyVersionId: entry.policyVersionId,
        version: entry.versionNumber,
      };
    },
  );
  return {
    changedAt: current.createdAt,
    history,
    historyTruncated: row.history_truncated,
    origin: current.origin,
    policyVersionId: current.policyVersionId,
    settings,
    version: current.versionNumber,
  };
}

export async function describeAutonomousSourcingPolicy(
  config: MemberBootstrapConfig,
  historyLimit: number,
  createClient: (connectionString: string) => PolicyDatabaseClient = realClient,
): Promise<AutonomousSourcingPolicyDescription> {
  const client = createClient(config.directUrl);
  let connected = false;
  let transactionStarted = false;
  try {
    await client.connect();
    connected = true;
    await client.query("begin read only");
    transactionStarted = true;
    await client.query("set local role provena_migrator");
    await client.query("set local search_path = ''");
    await client.query("set local lock_timeout = '2s'");
    await client.query("set local statement_timeout = '10s'");
    const result = await client.query(
      `select describe_door.current_json, describe_door.history_json,
         describe_door.history_truncated
       from private.describe_autonomous_sourcing_policy($1::integer) as describe_door`,
      [historyLimit],
    );
    if (result.rows.length !== 1) throw new Error(failureMessage);
    const description = readDescription(result.rows[0]);
    await client.query("commit");
    transactionStarted = false;
    return description;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

function listOf(keys: readonly string[]): string {
  return keys.length === 0 ? "-" : keys.join(",");
}

function limitText(value: number | null): string {
  return value === null ? "-" : String(value);
}

function printSet(
  result: AutonomousSourcingPolicySetResult,
  dependencies: PolicyDependencies,
): number {
  const parts = [`Autonomous sourcing policy: ${result.outcome}`];
  if (result.version !== null) parts.push(`version=${result.version}`);
  if (result.outcome === "changed" || result.outcome === "unchanged") {
    parts.push(`changed=${listOf(result.changedKeys)}`);
    parts.push(`roles_over_monthly_cap=${result.rolesOverMonthlyCap}`);
  }
  const summary = parts.join(" ");
  if (
    result.outcome === "version_conflict" ||
    result.outcome === "invalid_request"
  ) {
    dependencies.stderr(summary);
    for (const problem of result.problems) {
      dependencies.stderr(
        `problem setting=${problem.setting} code=${problem.code} minimum=${limitText(problem.minimum)} maximum=${limitText(problem.maximum)}`,
      );
    }
    return 1;
  }
  dependencies.stdout(summary);
  return 0;
}

function valueText(
  setting: AutonomousSourcingPolicySetting,
  value: unknown,
): string {
  if (setting.kind === "switch") return value === true ? "on" : "off";
  if (setting.kind === "date")
    return typeof value === "string" ? value : "unset";
  return typeof value === "number" ? String(value) : JSON.stringify(value);
}

function printShow(
  description: AutonomousSourcingPolicyDescription,
  json: boolean,
  dependencies: PolicyDependencies,
): void {
  if (json) {
    dependencies.stdout(
      JSON.stringify({
        changedAt: description.changedAt,
        history: description.history,
        historyTruncated: description.historyTruncated,
        origin: description.origin,
        policyVersionId: description.policyVersionId,
        settings: description.settings,
        version: description.version,
      }),
    );
    return;
  }
  dependencies.stdout(
    `Autonomous sourcing policy: version=${description.version} origin=${description.origin} policy_version_id=${description.policyVersionId} changed_at=${description.changedAt}`,
  );
  for (const setting of autonomousSourcingPolicySettings) {
    dependencies.stdout(
      `setting=${setting.key} value=${valueText(setting, description.settings[setting.key])} applies=${setting.appliesAt}`,
    );
  }
  for (const entry of description.history) {
    dependencies.stdout(
      `history version=${entry.version} policy_version_id=${entry.policyVersionId} changed_at=${entry.changedAt} actor_member_id=${entry.actorMemberId} changed=${listOf(entry.changedKeys)}`,
    );
  }
  if (description.historyTruncated)
    dependencies.stdout("history_truncated=true");
}

async function readChanges(
  source: Readonly<{ file: string } | { inline: string }>,
  dependencies: PolicyDependencies,
): Promise<unknown> {
  const text =
    "inline" in source
      ? source.inline
      : await dependencies.readTextFile(source.file);
  return JSON.parse(text);
}

export async function runAutonomousSourcingPolicyCli(
  arguments_: readonly string[],
  dependencies: PolicyDependencies,
): Promise<number> {
  const parsed = parseAutonomousSourcingPolicyArguments(arguments_);
  if (parsed === undefined) {
    dependencies.stderr(autonomousSourcingPolicyUsageMessage);
    return 2;
  }
  try {
    if (parsed.action === "show") {
      const config = dependencies.loadConfig(parsed.environment);
      const description = await dependencies.describe(config, parsed.history);
      printShow(description, parsed.json, dependencies);
      return 0;
    }
    let changes: unknown;
    try {
      changes = await readChanges(parsed.changes, dependencies);
    } catch {
      dependencies.stderr(autonomousSourcingPolicyUsageMessage);
      return 2;
    }
    let reason: string;
    try {
      reason = await dependencies.readTextFile(parsed.reasonFile);
    } catch {
      dependencies.stderr(autonomousSourcingPolicyUsageMessage);
      return 2;
    }
    const request = parseAutonomousSourcingPolicyChangeRequest({
      actorMemberId: parsed.actorMemberId,
      changes,
      expectedVersion: parsed.expectedVersion,
      reason,
    });
    if (!request.ok) {
      return printSet(
        {
          changedKeys: [],
          outcome: "invalid_request",
          problems: request.problems.map((problem) => ({
            ...problem,
            maximum: null,
            minimum: null,
          })),
          rolesOverMonthlyCap: null,
          version: null,
        },
        dependencies,
      );
    }
    const config = dependencies.loadConfig(parsed.environment);
    return printSet(
      await dependencies.set(config, {
        actorMemberId: request.request.actorMemberId,
        changes: request.request.changes,
        expectedVersion: request.request.expectedVersion,
        reason: request.request.reason,
      }),
      dependencies,
    );
  } catch {
    dependencies.stderr(failureMessage);
    return 1;
  }
}

async function readBoundedFile(path: string): Promise<string> {
  const text = await readFile(path, "utf8");
  if (Buffer.byteLength(text, "utf8") > changesFileBytes)
    throw new Error(failureMessage);
  return text;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runAutonomousSourcingPolicyCli(process.argv.slice(2), {
    describe: describeAutonomousSourcingPolicy,
    loadConfig: (environment) =>
      loadMemberBootstrapConfig(environment, readEnvironment()),
    readTextFile: readBoundedFile,
    set: setAutonomousSourcingPolicy,
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
