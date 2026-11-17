import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import { verifiedPostgresConnection } from "@provena/database/transport-security";

import {
  loadMemberBootstrapConfig,
  readEnvironment,
  type MemberBootstrapConfig,
  type MemberBootstrapEnvironment,
} from "./bootstrap.js";

const failureMessage = "Chat rollout change failed.";
const usageMessage =
  "Usage: pnpm members:chat-rollout --environment <local|staging|production> <--everyone|--pilot-only>";

export type ChatRolloutEnvironment = MemberBootstrapEnvironment;

export type ChatRolloutAction = "everyone" | "pilot_only";

export interface ChatRolloutArguments {
  readonly action: ChatRolloutAction;
  readonly environment: ChatRolloutEnvironment;
}

const appliedOutcomes = [
  "everyone_enabled",
  "already_everyone",
  "pilot_only",
  "already_pilot_only",
] as const;
const refusedOutcomes = ["invalid_request"] as const;
export type ChatRolloutOutcome =
  (typeof appliedOutcomes)[number] | (typeof refusedOutcomes)[number];

interface ChatRolloutDatabaseClient {
  readonly connect: () => Promise<void>;
  readonly end: () => Promise<void>;
  readonly query: (
    statement: string,
    parameters?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

interface ChatRolloutDependencies {
  readonly loadConfig: (
    environment: ChatRolloutEnvironment,
  ) => MemberBootstrapConfig;
  readonly setRollout: (
    config: MemberBootstrapConfig,
    everyone: boolean,
  ) => Promise<ChatRolloutOutcome>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export function parseChatRolloutArguments(
  arguments_: readonly string[],
): ChatRolloutArguments | undefined {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  let environment: string | undefined;
  let action: ChatRolloutAction | undefined;
  for (let index = 0; index < normalized.length; index += 1) {
    const name = normalized[index];
    if (name === "--everyone" || name === "--pilot-only") {
      if (action !== undefined) return undefined;
      action = name === "--everyone" ? "everyone" : "pilot_only";
    } else if (name === "--environment") {
      const value = normalized[index + 1];
      if (value === undefined || environment !== undefined) return undefined;
      environment = value;
      index += 1;
    } else {
      return undefined;
    }
  }
  if (
    action === undefined ||
    (environment !== "local" &&
      environment !== "staging" &&
      environment !== "production")
  )
    return undefined;
  return { action, environment };
}

export function chatRolloutClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_chat_rollout",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

function isOutcome(value: unknown): value is ChatRolloutOutcome {
  return (
    typeof value === "string" &&
    [...appliedOutcomes, ...refusedOutcomes].some(
      (outcome) => outcome === value,
    )
  );
}

export async function setChatRollout(
  config: MemberBootstrapConfig,
  everyone: boolean,
  createClient: (connectionString: string) => ChatRolloutDatabaseClient = (
    connectionString,
  ) => {
    const client = new Client(chatRolloutClientConfig(connectionString));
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
): Promise<ChatRolloutOutcome> {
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
      `select rollout.outcome
       from private.set_chat_rollout($1::boolean) as rollout(outcome)`,
      [everyone],
    );
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      row === undefined ||
      !isOutcome(row.outcome)
    ) {
      throw new Error(failureMessage);
    }
    await client.query("commit");
    transactionStarted = false;
    return row.outcome;
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

export async function runChatRolloutCli(
  arguments_: readonly string[],
  dependencies: ChatRolloutDependencies,
): Promise<number> {
  const parsed = parseChatRolloutArguments(arguments_);
  if (parsed === undefined) {
    dependencies.stderr(usageMessage);
    return 2;
  }
  try {
    const config = dependencies.loadConfig(parsed.environment);
    const outcome = await dependencies.setRollout(
      config,
      parsed.action === "everyone",
    );
    const summary = `Chat rollout: ${outcome}`;
    if (refusedOutcomes.some((refused) => refused === outcome)) {
      dependencies.stderr(summary);
      return 1;
    }
    dependencies.stdout(summary);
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
  void runChatRolloutCli(process.argv.slice(2), {
    loadConfig: (environment) =>
      loadMemberBootstrapConfig(environment, readEnvironment()),
    setRollout: setChatRollout,
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
