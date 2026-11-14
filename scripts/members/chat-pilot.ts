import { pathToFileURL } from "node:url";

import { Client, type ClientConfig } from "pg";

import { verifiedPostgresConnection } from "@provena/database/transport-security";

import {
  loadMemberBootstrapConfig,
  normalizeBootstrapEmail,
  readEnvironment,
  type MemberBootstrapConfig,
} from "./bootstrap.js";

const failureMessage = "Chat pilot enrollment failed.";
const usageMessage =
  "Usage: pnpm members:chat-pilot --email <google-email> --environment <local|staging|production> <--enroll|--withdraw>";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * Production is reachable only through `loadMemberBootstrapConfig`'s guard: a
 * workflow dispatch from `production-release` in the production environment
 * (`chat-rollout-production.yml`). Anywhere else the config loader refuses it.
 */
export type ChatPilotEnvironment = "local" | "staging" | "production";

export type ChatPilotAction = "enroll" | "withdraw";

export interface ChatPilotArguments {
  readonly action: ChatPilotAction;
  readonly email: string;
  readonly environment: ChatPilotEnvironment;
}

const appliedOutcomes = [
  "enrolled",
  "already_enrolled",
  "withdrawn",
  "not_enrolled",
] as const;
const refusedOutcomes = [
  "member_not_found",
  "member_inactive",
  "invalid_request",
] as const;
export type ChatPilotOutcome =
  (typeof appliedOutcomes)[number] | (typeof refusedOutcomes)[number];

export interface ChatPilotResult {
  readonly memberId: string | null;
  readonly outcome: ChatPilotOutcome;
}

interface ChatPilotDatabaseClient {
  readonly connect: () => Promise<void>;
  readonly end: () => Promise<void>;
  readonly query: (
    statement: string,
    parameters?: readonly unknown[],
  ) => Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

interface ChatPilotDependencies {
  readonly loadConfig: (
    environment: ChatPilotEnvironment,
  ) => MemberBootstrapConfig;
  readonly setEnrollment: (
    config: MemberBootstrapConfig,
    email: string,
    enrolled: boolean,
  ) => Promise<ChatPilotResult>;
  readonly stderr: (message: string) => void;
  readonly stdout: (message: string) => void;
}

export function parseChatPilotArguments(
  arguments_: readonly string[],
): ChatPilotArguments | undefined {
  const normalized = arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  let email: string | undefined;
  let environment: string | undefined;
  let action: ChatPilotAction | undefined;
  for (let index = 0; index < normalized.length; index += 1) {
    const name = normalized[index];
    if (name === "--enroll" || name === "--withdraw") {
      if (action !== undefined) return undefined;
      action = name === "--enroll" ? "enroll" : "withdraw";
    } else if (name === "--email" || name === "--environment") {
      const value = normalized[index + 1];
      if (value === undefined) return undefined;
      index += 1;
      if (name === "--email") {
        if (email !== undefined) return undefined;
        email = value;
      } else {
        if (environment !== undefined) return undefined;
        environment = value;
      }
    } else {
      return undefined;
    }
  }
  if (
    email === undefined ||
    action === undefined ||
    (environment !== "local" &&
      environment !== "staging" &&
      environment !== "production")
  )
    return undefined;
  try {
    return { action, email: normalizeBootstrapEmail(email), environment };
  } catch {
    return undefined;
  }
}

export function chatPilotClientConfig(
  connectionString: string,
): Readonly<ClientConfig> {
  return Object.freeze({
    application_name: "provena_chat_pilot",
    ...verifiedPostgresConnection(connectionString),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
}

function isOutcome(value: unknown): value is ChatPilotOutcome {
  return (
    typeof value === "string" &&
    [...appliedOutcomes, ...refusedOutcomes].some(
      (outcome) => outcome === value,
    )
  );
}

export async function setChatPilotEnrollment(
  config: MemberBootstrapConfig,
  email: string,
  enrolled: boolean,
  createClient: (connectionString: string) => ChatPilotDatabaseClient = (
    connectionString,
  ) => {
    const client = new Client(chatPilotClientConfig(connectionString));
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
): Promise<ChatPilotResult> {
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
      `select pilot.outcome, pilot.member_id::text as member_id
       from private.set_chat_pilot_enrollment(
         $1::extensions.citext, $2::boolean) as pilot(outcome, member_id)`,
      [normalizedEmail, enrolled],
    );
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      row === undefined ||
      !isOutcome(row.outcome) ||
      (row.member_id !== null &&
        (typeof row.member_id !== "string" || !uuidPattern.test(row.member_id)))
    ) {
      throw new Error(failureMessage);
    }
    await client.query("commit");
    transactionStarted = false;
    return Object.freeze({
      memberId: row.member_id as string | null,
      outcome: row.outcome,
    });
  } catch (error) {
    if (transactionStarted) await client.query("rollback");
    throw error;
  } finally {
    if (connected) await client.end();
  }
}

export async function runChatPilotCli(
  arguments_: readonly string[],
  dependencies: ChatPilotDependencies,
): Promise<number> {
  const parsed = parseChatPilotArguments(arguments_);
  if (parsed === undefined) {
    dependencies.stderr(usageMessage);
    return 2;
  }
  try {
    const config = dependencies.loadConfig(parsed.environment);
    const result = await dependencies.setEnrollment(
      config,
      parsed.email,
      parsed.action === "enroll",
    );
    const summary = `Chat pilot enrollment: ${result.outcome}${
      result.memberId === null ? "" : ` member=${result.memberId}`
    }`;
    if (refusedOutcomes.some((outcome) => outcome === result.outcome)) {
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
  void runChatPilotCli(process.argv.slice(2), {
    loadConfig: (environment) =>
      loadMemberBootstrapConfig(environment, readEnvironment()),
    setEnrollment: setChatPilotEnrollment,
    stderr: (message) => console.error(message),
    stdout: (message) => console.log(message),
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
