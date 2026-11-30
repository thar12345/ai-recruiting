import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  contextAskCatalogue,
  contextAskMemberQuestionCode,
} from "@provena/domain";
import {
  clientContextSyncCorpus,
  type ClientContextSyncProfile,
  type ClientContextSyncRoleKey,
} from "@provena/testkit";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.ts";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../local/environment.ts";
import {
  runSync,
  type SyncReport,
  type SyncToolPort,
  type ToolAnswer,
} from "./simulated-assistant-session.ts";

/**
 * The same state as a simulated sync, made without HTTP: the integration check seeds one Company with
 * it and requires the same state as the Company the simulator synced. Every step goes through a real
 * database door: the invitation and the consent through the web login, and the OAuth client, the sign-in handle, the open asks, the item
 * parts and the ask results through the worker login. The sync itself is the simulator's own, run
 * over a port that calls the doors where the connector's tools would.
 *
 * It issues no access token, records no tool call and records no reported source list, so those
 * rows are the only ones a seeded Company lacks. It does not check which Supabase stack it talks to:
 * the caller holds that proof.
 */

const redirectUri = "http://127.0.0.1:59999/callback";
const resource = "http://127.0.0.1:3001/mcp";

const sha256Hex = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");

export type SeedInput = Readonly<{
  /** An active Member, who stays active until both connections are made. */
  inviter: Readonly<{ memberId: string; authUserId: string }>;
  companyId: string;
  /** The Company's Role for each Role of the corpus, which must exist before the first connection. */
  roleIds: Readonly<Record<ClientContextSyncRoleKey, string>>;
  partCharacters: number;
  /** Makes the contact addresses of this Company's invitations unique. */
  emailSuffix: string;
}>;

export type SeedResult = Readonly<{
  connectionIds: Readonly<Record<ClientContextSyncProfile, string>>;
  reports: Readonly<Record<ClientContextSyncProfile, SyncReport>>;
}>;

type Json = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): Json {
  if (!isRecord(value))
    throw new Error("A door answered with an unexpected shape.");
  return value;
}

async function door(
  client: Client,
  sql: string,
  values: unknown[],
): Promise<Json> {
  const result = await client.query<{ value: unknown }>(sql, values);
  return record(result.rows[0]?.value);
}

function expectOutcome(answer: Json, outcome: string): Json {
  if (answer.outcome !== outcome)
    throw new Error("A door refused a seeded step.");
  return answer;
}

async function openClient(
  connectionString: string,
  applicationName: string,
): Promise<Client> {
  const client = new Client({
    application_name: applicationName,
    connectionString,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  await client.connect();
  return client;
}

/** The connector's tools, answered by the worker doors the connector's tools call. */
function doorToolPort(
  worker: Client,
  scope: Readonly<{ connectionId: string; companyId: string }>,
  roleIds: SeedInput["roleIds"],
): SyncToolPort {
  const roleKeyById = new Map(
    Object.entries(roleIds).map(([key, id]) => [id, key] as const),
  );
  const corpusTitle = (roleId: string | null, title: string | null) => {
    const key = roleId === null ? undefined : roleKeyById.get(roleId);
    return (
      clientContextSyncCorpus.roles.find((role) => role.key === key)?.title ??
      title
    );
  };
  const ok = (data: Json): ToolAnswer => ({ ok: true, data });

  const startSync = async (): Promise<ToolAnswer> => {
    const loaded = expectOutcome(
      await door(
        worker,
        "select private.load_open_context_asks($1::uuid, $2::uuid) as value",
        [scope.connectionId, scope.companyId],
      ),
      "loaded",
    );
    const requests: Record<string, unknown>[] = [];
    const byId = new Map<string, Record<string, unknown>>();
    const asks = Array.isArray(loaded.asks) ? loaded.asks : [];
    for (const raw of asks) {
      const entry = record(raw);
      const requestId = String(entry.requestId);
      const code = String(entry.askCode);
      const text =
        code === contextAskMemberQuestionCode
          ? entry.questionText
          : contextAskCatalogue.find((ask) => ask.code === code)?.text;
      if (typeof text !== "string")
        throw new Error("A door named an unknown ask.");
      let request = byId.get(requestId);
      if (request === undefined) {
        const roleId = entry.roleId === null ? null : String(entry.roleId);
        request = {
          requestId,
          scope: roleId === null ? "company" : "role",
          roleTitle: corpusTitle(
            roleId,
            entry.roleTitle === null ? null : String(entry.roleTitle),
          ),
          roleReference:
            entry.roleReference === null ? null : String(entry.roleReference),
          asks: [],
        };
        byId.set(requestId, request);
        requests.push(request);
      }
      (request.asks as unknown[]).push({
        askId: String(entry.askId),
        author:
          code === contextAskMemberQuestionCode ? "provena_member" : "provena",
        ask: text,
      });
    }
    return ok({ requests });
  };

  const submit = async (args: Json): Promise<ToolAnswer> => {
    const answer = await door(
      worker,
      `select private.accept_context_item_part(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::text, $6::text, $7::text, $8::text, $9::text,
         $10::date, $11::text, $12::integer, $13::integer, $14::text, $15::text, $16::uuid)::jsonb as value`,
      [
        scope.connectionId,
        scope.companyId,
        args.askId ?? null,
        args.roleReference ?? null,
        args.kind,
        args.sourceGroup,
        args.originLabel,
        args.title,
        args.sourceUrl ?? null,
        args.sourceDate ?? null,
        args.itemKey ?? null,
        args.partIndex,
        args.partCount,
        args.content,
        args.idempotencyKey,
        randomUUID(),
      ],
    );
    const outcome =
      answer.outcome === "accepted" && answer.askStatus === "closed"
        ? "ask_closed"
        : answer.outcome;
    return ok({ outcome });
  };

  const finish = async (args: Json): Promise<ToolAnswer> => {
    const answer = await door(
      worker,
      `select private.record_context_ask_results(
         $1::uuid, $2::uuid, $3::uuid, $4::jsonb, $5::uuid) as value`,
      [
        scope.connectionId,
        scope.companyId,
        args.requestId,
        JSON.stringify(args.results),
        randomUUID(),
      ],
    );
    return ok({ outcome: answer.outcome });
  };

  return {
    call: (name, args) => {
      switch (name) {
        case "provena_start_sync":
          return startSync();
        case "provena_submit_context":
          return submit(args);
        case "provena_finish_request":
          return finish(args);
        case "provena_connection_status":
          return Promise.resolve(ok({}));
      }
    },
  };
}

type ConnectionSteps = Readonly<{
  web: Client;
  worker: Client;
  owner: Client;
}>;

async function connectProfile(
  clients: ConnectionSteps,
  input: SeedInput,
  profile: ClientContextSyncProfile,
): Promise<string> {
  const connection = clientContextSyncCorpus.connections[profile];
  const inviteToken = randomBytes(32).toString("base64url");
  const handle = randomBytes(32).toString("base64url");
  const code = randomBytes(32).toString("base64url");

  expectOutcome(
    await door(
      clients.web,
      `select private.create_client_connect_invitation(
         $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::text, $7::text, $8::text, $9::uuid,
         $10::uuid) as value`,
      [
        input.inviter.memberId,
        input.inviter.authUserId,
        input.companyId,
        null,
        null,
        `simulated-${profile}-${input.emailSuffix}@example.invalid`,
        null,
        sha256Hex(inviteToken),
        randomUUID(),
        randomUUID(),
      ],
    ),
    "accepted",
  );
  const registered = expectOutcome(
    await door(
      clients.worker,
      "select private.register_mcp_oauth_client('dynamic', null, $1::text, $2::jsonb, $3::text) as value",
      [
        "Provena simulated assistant (synthetic)",
        JSON.stringify([redirectUri]),
        sha256Hex(`client-${randomUUID()}`),
      ],
    ),
    "registered",
  );
  expectOutcome(
    await door(
      clients.worker,
      "select private.begin_mcp_authorization($1::text, $2::text, $3::text, $4::text, $5::text[], $6::text, $7::text) as value",
      [
        String(registered.clientId),
        redirectUri,
        createHash("sha256")
          .update(`verifier-${randomUUID()}`)
          .digest("base64url"),
        resource,
        ["context:write"],
        `state-${randomUUID()}`,
        sha256Hex(handle),
      ],
    ),
    "accepted",
  );
  expectOutcome(
    await door(
      clients.web,
      `select private.accept_client_connection(
         $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text[], $8::text,
         $9::uuid) as value`,
      [
        sha256Hex(handle),
        sha256Hex(inviteToken),
        connection.contactName,
        connection.contactTitle,
        null,
        null,
        [...connection.sourceGroups],
        sha256Hex(code),
        randomUUID(),
      ],
    ),
    "connected",
  );
  await clients.owner.query("begin");
  let found;
  try {
    await clients.owner.query("set local role provena_migrator");
    found = await clients.owner.query<{ id: string }>(
      `select connection_row.id from app.client_connections as connection_row
       join app.client_connect_invitations as invitation_row on invitation_row.id = connection_row.invitation_id
       where invitation_row.token_hash = $1::text and connection_row.company_id = $2::uuid`,
      [sha256Hex(inviteToken), input.companyId],
    );
  } finally {
    await clients.owner.query("rollback");
  }
  const connectionId = found.rows[0]?.id;
  if (found.rowCount !== 1 || connectionId === undefined)
    throw new Error("A seeded connection is missing.");
  return connectionId;
}

/**
 * Connect the primary and then the second profile to a Company and sync the corpus for each through
 * the doors, in the order the simulator is run in.
 */
export async function seedClientContextSync(
  input: SeedInput,
): Promise<SeedResult> {
  const clients: ConnectionSteps = {
    web: await openClient(localWebDatabaseUrl, "provena_context_sync_seed_web"),
    worker: await openClient(
      localWorkerDatabaseUrl,
      "provena_context_sync_seed_worker",
    ),
    owner: await openClient(
      resolveLocalDatabaseConnectionUrl(),
      "provena_context_sync_seed_owner",
    ),
  };
  try {
    const connectionIds: Partial<Record<ClientContextSyncProfile, string>> = {};
    const reports: Partial<Record<ClientContextSyncProfile, SyncReport>> = {};
    for (const profile of ["primary", "second"] as const) {
      const connectionId = await connectProfile(clients, input, profile);
      connectionIds[profile] = connectionId;
      reports[profile] = await runSync(
        doorToolPort(
          clients.worker,
          { connectionId, companyId: input.companyId },
          input.roleIds,
        ),
        {
          corpus: clientContextSyncCorpus,
          profile,
          availableSourceGroups:
            clientContextSyncCorpus.connections[profile].sourceGroups,
          partCharacters: input.partCharacters,
          runId: randomBytes(4).toString("hex"),
          sleep: () => Promise.resolve(),
        },
      );
    }
    const { primary, second } = connectionIds;
    const { primary: primaryReport, second: secondReport } = reports;
    if (
      primary === undefined ||
      second === undefined ||
      primaryReport === undefined ||
      secondReport === undefined
    )
      throw new Error("A seeded profile is missing.");
    return {
      connectionIds: { primary, second },
      reports: { primary: primaryReport, second: secondReport },
    };
  } finally {
    await Promise.all(
      [clients.web, clients.worker, clients.owner].map((client) =>
        client.end().catch(() => undefined),
      ),
    );
  }
}
