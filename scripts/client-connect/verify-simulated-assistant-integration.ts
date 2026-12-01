import { createHash, randomBytes, randomUUID } from "node:crypto";

import { contextAskCodesFor, findPersonalDataMatches } from "@provena/domain";
import {
  assertNoPersonalData,
  clientContextSyncCorpus,
  type ClientContextSyncProfile,
  type ClientContextSyncRoleKey,
} from "@provena/testkit";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.ts";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.ts";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.ts";
import { localWebDatabaseUrl } from "../local/environment.ts";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../local/workflow-runtime-diagnostics.ts";
import { seedClientContextSync } from "./seed-client-context-sync.ts";
import { runSimulatedAssistantCli } from "./simulate-assistant.ts";
import { openVerifiedLocalConsentPort } from "./simulated-consent.ts";
import { splitIntoParts } from "./simulated-sync.ts";

/**
 * Runs the simulated client assistant against the local stack for two connections of one Company, as
 * the connector serves it with its gate on, and checks the database against the corpus: the stored
 * items, the refusal, the ask results, the request state, the sign-in rows and the outbox. It then
 * seeds a second Company through the doors alone and requires the same state. The fixture is one
 * synthetic Member and two synthetic Companies, and every row it or the simulator wrote is removed.
 *
 * Failure output is a closed stage and step, never a row, a title or any text.
 */

const failureMessage = "The simulated assistant integration check failed.";
const connectorUrl = "http://127.0.0.1:3001/mcp";
const partCharacters = 1500;
const simulatedClientName = "Provena simulated assistant (synthetic)";
const extractionEventName = "provena/context-item.extraction.requested.v1";
const corpus = clientContextSyncCorpus;
const profiles: readonly ClientContextSyncProfile[] = ["primary", "second"];

const sha256Hex = (value: string): string =>
  createHash("sha256").update(value, "utf8").digest("hex");

class StepFailed extends Error {}

function fail(): never {
  throw new Error(failureMessage);
}

function expect(condition: boolean): asserts condition {
  if (!condition) fail();
}

function sameList(actual: readonly string[], expected: readonly string[]) {
  expect(
    JSON.stringify([...actual].sort()) === JSON.stringify([...expected].sort()),
  );
}

type CompanyFixture = Readonly<{
  companyId: string;
  name: string;
  roleIds: Readonly<Record<ClientContextSyncRoleKey, string>>;
}>;

type Fixture = Readonly<{
  authUserId: string;
  memberId: string;
  suffix: string;
  simulator: CompanyFixture;
  seeded: CompanyFixture;
}>;

function company(name: string): CompanyFixture {
  return {
    companyId: randomUUID(),
    name,
    roleIds: {
      platform_engineer: randomUUID(),
      graduate_account_executive: randomUUID(),
    },
  };
}

function newFixture(): Fixture {
  return {
    authUserId: randomUUID(),
    memberId: randomUUID(),
    suffix: randomUUID().replaceAll("-", "").slice(0, 12),
    simulator: company("Northwind (synthetic simulator)"),
    seeded: company("Northwind (synthetic seed)"),
  };
}

async function insertFixture(owner: Client, input: Fixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (id, auth_user_id, email, display_name, status)
       values ($1::uuid, $2::uuid, $3::text, 'Synthetic Simulator Operator', 'active')`,
      [
        input.memberId,
        input.authUserId,
        `simulated-assistant-${input.suffix}@example.invalid`,
      ],
    );
    for (const [index, entry] of [input.simulator, input.seeded].entries()) {
      await owner.query(
        `insert into app.companies (id, name, slug, status, time_zone, created_by_member_id)
         values ($1::uuid, $2::text, $3::text, 'active', 'UTC', $4::uuid)`,
        [
          entry.companyId,
          entry.name,
          `simulated-assistant-${String(index)}-${input.suffix}`,
          input.memberId,
        ],
      );
      for (const role of corpus.roles)
        await owner.query(
          `insert into app.roles (id, company_id, title, status, time_zone, created_by_member_id)
           values ($1::uuid, $2::uuid, $3::text, 'active', 'UTC', $4::uuid)`,
          [
            entry.roleIds[role.key],
            entry.companyId,
            role.title,
            input.memberId,
          ],
        );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/** One invitation per profile for the Company, from the real web door, with its raw token kept here. */
async function createInvitations(
  input: Fixture,
): Promise<Readonly<Record<ClientContextSyncProfile, string>>> {
  const web = new Client({
    application_name: "provena_simulated_assistant_integration_web",
    connectionString: localWebDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  await web.connect();
  try {
    const tokens: Partial<Record<ClientContextSyncProfile, string>> = {};
    for (const profile of profiles) {
      const token = randomBytes(32).toString("base64url");
      const result = await web.query<{ value: { outcome?: string } }>(
        `select private.create_client_connect_invitation(
           $1::uuid, $2::uuid, $3::uuid, null::text, null::text, $4::text, null::text, $5::text,
           $6::uuid, $7::uuid) as value`,
        [
          input.memberId,
          input.authUserId,
          input.simulator.companyId,
          `simulated-${profile}-${input.suffix}@example.invalid`,
          sha256Hex(token),
          randomUUID(),
          randomUUID(),
        ],
      );
      expect(result.rows[0]?.value.outcome === "accepted");
      tokens[profile] = token;
    }
    const { primary, second } = tokens;
    expect(primary !== undefined && second !== undefined);
    return { primary, second };
  } finally {
    await web.end().catch(() => undefined);
  }
}

async function readOnly<T>(
  owner: Client,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  await owner.query("begin read only");
  try {
    await owner.query("set local role provena_migrator");
    return await operation(owner);
  } finally {
    await owner.query("rollback");
  }
}

function profileOf(contactName: string): ClientContextSyncProfile {
  const profile = profiles.find(
    (candidate) => corpus.connections[candidate].contactName === contactName,
  );
  expect(profile !== undefined);
  return profile;
}

type Row = Record<string, unknown>;

async function rows(client: Client, sql: string, values: unknown[]) {
  return (await client.query<Row>(sql, values)).rows;
}

/**
 * What the database holds for one Company, reduced to what the corpus predicts: no id, no time and
 * no text. The simulator's Company and the seeded one must reduce to the same lists.
 */
async function projectSyncState(owner: Client, companyId: string) {
  return readOnly(owner, async (client) => {
    const values = [companyId];
    const connections = await rows(
      client,
      `select connection_row.contact_name, connection_row.status,
         coalesce(pg_catalog.array_to_string(array_agg(grant_row.source_group
           order by grant_row.source_group collate "C") filter (where grant_row.granted), ','), '') as granted
       from app.client_connections as connection_row
       join app.client_connection_source_grants as grant_row on grant_row.connection_id = connection_row.id
       where connection_row.company_id = $1::uuid
       group by connection_row.id`,
      values,
    );
    const items = await rows(
      client,
      `select connection_row.contact_name, item_row.title, item_row.kind, item_row.source_group,
         item_row.status, coalesce(item_row.refusal_reason, '-') as refusal,
         item_row.part_count, coalesce(item_row.segment_count::text, '-') as segments,
         coalesce(ask_row.ask_code, '-') as ask_code, coalesce(role_row.title, '-') as role_title
       from app.context_items as item_row
       join app.client_connections as connection_row on connection_row.id = item_row.connection_id
       left join app.context_request_asks as ask_row on ask_row.id = item_row.ask_id
       left join app.roles as role_row on role_row.id = item_row.role_id
       where item_row.company_id = $1::uuid`,
      values,
    );
    const refusals = await rows(
      client,
      `select connection_row.contact_name, refusal_row.reason, refusal_row.source_group
       from app.context_item_refusals as refusal_row
       join app.client_connections as connection_row on connection_row.id = refusal_row.connection_id
       where refusal_row.company_id = $1::uuid`,
      values,
    );
    const results = await rows(
      client,
      `select connection_row.contact_name, ask_row.ask_code,
         coalesce(role_row.title, '-') as role_title, result_row.outcome
       from app.context_ask_results as result_row
       join app.context_request_asks as ask_row on ask_row.id = result_row.ask_id
       join app.context_requests as request_row on request_row.id = ask_row.request_id
       left join app.roles as role_row on role_row.id = request_row.role_id
       join app.client_connections as connection_row on connection_row.id = result_row.connection_id
       where result_row.company_id = $1::uuid`,
      values,
    );
    const requests = await rows(
      client,
      `select request_row.kind, coalesce(role_row.title, '-') as role_title, request_row.status
       from app.context_requests as request_row
       left join app.roles as role_row on role_row.id = request_row.role_id
       where request_row.company_id = $1::uuid`,
      values,
    );
    const line = (...parts: unknown[]) => parts.map(String).join("|");
    return {
      connections: connections
        .map((row) =>
          line(profileOf(String(row.contact_name)), row.granted, row.status),
        )
        .sort(),
      items: items
        .map((row) =>
          line(
            profileOf(String(row.contact_name)),
            row.title,
            row.kind,
            row.source_group,
            row.status,
            row.refusal,
            row.part_count,
            row.segments,
            row.ask_code,
            row.role_title,
          ),
        )
        .sort(),
      refusals: refusals
        .map((row) =>
          line(
            profileOf(String(row.contact_name)),
            row.reason,
            row.source_group,
          ),
        )
        .sort(),
      askResults: results
        .map((row) =>
          line(
            profileOf(String(row.contact_name)),
            row.ask_code,
            row.role_title,
            row.outcome,
          ),
        )
        .sort(),
      requests: requests
        .map((row) => line(row.kind, row.role_title, row.status))
        .sort(),
    };
  });
}

function expectedSubmitCalls(profile: ClientContextSyncProfile): number {
  let calls = 0;
  for (const fixture of corpus.items) {
    const intake = fixture.expected[profile];
    if (intake === undefined) continue;
    const parts = splitIntoParts(fixture.content, partCharacters).length;
    calls += intake === "source_not_allowed" ? 1 : parts;
  }
  return calls;
}

async function simulate(
  profile: ClientContextSyncProfile,
  token: string,
): Promise<string[]> {
  const printed: string[] = [];
  const code = await runSimulatedAssistantCli(
    [
      "--invite",
      `http://127.0.0.1:3000/connect/mcp/${token}`,
      "--profile",
      profile,
      "--mode",
      "once",
      "--part-characters",
      String(partCharacters),
      "--connector",
      connectorUrl,
    ],
    {
      out: (line) => printed.push(line),
      err: (line) => printed.push(line),
    },
    { openConsent: () => Promise.resolve(openVerifiedLocalConsentPort()) },
  );
  expect(code === 0);
  expect(printed.length === 1);
  return printed;
}

async function assertConnections(owner: Client, input: Fixture) {
  const state = await projectSyncState(owner, input.simulator.companyId);
  sameList(
    state.connections,
    profiles.map(
      (profile) =>
        `${profile}|${[...corpus.connections[profile].sourceGroups].sort().join(",")}|active`,
    ),
  );
}

async function assertSignIn(owner: Client, input: Fixture) {
  await readOnly(owner, async (client) => {
    const grants = await rows(
      client,
      `select connection_row.contact_name,
         pg_catalog.count(distinct grant_row.oauth_client_id)::integer as clients,
         pg_catalog.count(token_row.id)::integer as tokens,
         pg_catalog.bool_and(grant_row.code_consumed_at is not null) as consumed,
         pg_catalog.bool_and(grant_row.revoked_at is null) as live,
         pg_catalog.array_agg(distinct grant_row.oauth_client_id) as client_ids
       from app.mcp_oauth_grants as grant_row
       join app.client_connections as connection_row on connection_row.id = grant_row.connection_id
       left join app.mcp_oauth_tokens as token_row on token_row.grant_id = grant_row.id
       where grant_row.company_id = $1::uuid
       group by connection_row.contact_name`,
      [input.simulator.companyId],
    );
    expect(grants.length === profiles.length);
    const clientIds = new Set<string>();
    for (const row of grants) {
      profileOf(String(row.contact_name));
      expect(row.clients === 1 && row.tokens === 1);
      expect(row.consumed === true && row.live === true);
      for (const id of row.client_ids as string[]) clientIds.add(id);
    }
    expect(clientIds.size === profiles.length);
    const consumed = await rows(
      client,
      `select pg_catalog.count(*)::integer as consumed
       from app.mcp_oauth_authorization_requests
       where oauth_client_id = any($1::uuid[]) and consumed_at is not null`,
      [[...clientIds]],
    );
    expect(consumed[0]?.consumed === profiles.length);
  });
}

async function assertCalls(owner: Client, input: Fixture) {
  await readOnly(owner, async (client) => {
    const calls = await rows(
      client,
      `select connection_row.contact_name, call_row.tool, call_row.outcome,
         pg_catalog.count(*)::integer as calls
       from app.client_connection_calls as call_row
       join app.client_connections as connection_row on connection_row.id = call_row.connection_id
       where call_row.company_id = $1::uuid
       group by connection_row.contact_name, call_row.tool, call_row.outcome`,
      [input.simulator.companyId],
    );
    expect(calls.every((row) => row.outcome === "ok"));
    for (const profile of profiles) {
      const counts = Object.fromEntries(
        calls
          .filter((row) => profileOf(String(row.contact_name)) === profile)
          .map((row) => [String(row.tool), row.calls]),
      );
      const expected = {
        provena_connection_status: 1,
        provena_finish_request: 3,
        provena_start_sync: 2,
        provena_submit_context: expectedSubmitCalls(profile),
      };
      expect(
        JSON.stringify(Object.entries(counts).sort()) ===
          JSON.stringify(Object.entries(expected).sort()),
      );
    }
  });
}

async function assertItems(owner: Client, input: Fixture) {
  const stored = await readOnly(owner, (client) =>
    rows(
      client,
      `select item_row.id::text as id, connection_row.contact_name, item_row.provenance, item_row.kind,
         item_row.source_group, item_row.origin_label, item_row.title, item_row.status,
         item_row.refusal_reason, item_row.duplicate_of_item_id::text as duplicate_of,
         item_row.part_count, item_row.content, item_row.ask_linked,
         item_row.source_dated_on::text as dated_on, ask_row.ask_code, role_row.title as role_title
       from app.context_items as item_row
       join app.client_connections as connection_row on connection_row.id = item_row.connection_id
       left join app.context_request_asks as ask_row on ask_row.id = item_row.ask_id
       left join app.roles as role_row on role_row.id = item_row.role_id
       where item_row.company_id = $1::uuid`,
      [input.simulator.companyId],
    ),
  );
  const find = (profile: ClientContextSyncProfile, title: string) =>
    stored.filter(
      (row) =>
        profileOf(String(row.contact_name)) === profile && row.title === title,
    );
  let accepted = 0;
  let duplicates = 0;
  for (const fixture of corpus.items)
    for (const profile of profiles) {
      const intake = fixture.expected[profile];
      if (intake === undefined) continue;
      const matches = find(profile, fixture.title);
      if (intake === "source_not_allowed") {
        expect(matches.length === 0);
        continue;
      }
      expect(matches.length === 1);
      const row = matches[0];
      expect(row !== undefined);
      const parts = splitIntoParts(fixture.content, partCharacters).length;
      expect(row.provenance === "assistant_reported");
      expect(
        row.kind === fixture.kind && row.source_group === fixture.sourceGroup,
      );
      expect(row.origin_label === fixture.originLabel);
      expect(row.part_count === parts);
      expect(row.ask_code === fixture.answers && row.ask_linked === true);
      const scope = fixture.scope;
      expect(
        row.role_title ===
          (scope === "company"
            ? null
            : corpus.roles.find((role) => role.key === scope.role)?.title),
      );
      if (intake === "accepted") {
        accepted += 1;
        expect(row.status === "complete" && row.refusal_reason === null);
        expect(row.content === fixture.content.replaceAll("\r\n", "\n"));
        expect(row.dated_on === fixture.sourceDatedOn);
      } else {
        duplicates += 1;
        const original = find("primary", fixture.title)[0];
        expect(original !== undefined && original.status === "complete");
        expect(row.status === "refused" && row.refusal_reason === "duplicate");
        expect(row.duplicate_of === original.id && row.content === null);
      }
    }
  expect(accepted === 13 && duplicates === 1);
  expect(stored.length === accepted + duplicates);
  for (const key of ["board_update", "platform_kickoff"]) {
    const fixture = corpus.items.find((entry) => entry.key === key);
    expect(fixture !== undefined);
    expect(
      stored.some(
        (row) => row.title === fixture.title && Number(row.part_count) > 1,
      ),
    );
  }
  // The near-duplicate is a second complete item of the Company, because duplicates are exact text.
  const chart = corpus.items.find((entry) => entry.key === "org_chart_revised");
  const original = corpus.items.find((entry) => entry.key === "org_chart");
  expect(chart !== undefined && original !== undefined);
  expect(
    find("primary", chart.title)[0]?.status === "complete" &&
      find("primary", original.title)[0]?.status === "complete",
  );
}

async function assertRefusals(owner: Client, input: Fixture) {
  const refusals = (await projectSyncState(owner, input.simulator.companyId))
    .refusals;
  sameList(refusals, ["primary|source_not_allowed|gmail"]);
}

function expectedAskResults(): readonly string[] {
  const lines: string[] = [];
  for (const profile of profiles) {
    const found = corpus.connections[profile].foundAsks;
    const requests = [
      { role: "-", codes: contextAskCodesFor("company"), found: found.company },
      ...corpus.roles.map((role) => ({
        role: role.title,
        codes: contextAskCodesFor("role"),
        found: found[role.key],
      })),
    ];
    for (const request of requests)
      for (const code of request.codes)
        lines.push(
          `${profile}|${code}|${request.role}|${request.found.includes(code) ? "found" : "nothing_found"}`,
        );
  }
  return lines;
}

async function assertAskResults(owner: Client, input: Fixture) {
  const state = await projectSyncState(owner, input.simulator.companyId);
  sameList(state.askResults, expectedAskResults());
  sameList(state.requests, [
    "company_initial|-|fulfilled",
    ...corpus.roles.map((role) => `role_initial|${role.title}|fulfilled`),
  ]);
}

async function assertOutbox(
  owner: Client,
  input: Fixture,
  printed: readonly string[],
  tokens: readonly string[],
) {
  await readOnly(owner, async (client) => {
    const events = await rows(
      client,
      `select aggregate_id::text as aggregate_id, event_type, payload_json
       from app.outbox_events where payload_json ->> 'companyId' = $1::text`,
      [input.simulator.companyId],
    );
    const complete = await rows(
      client,
      `select id::text as id from app.context_items
       where company_id = $1::uuid and status = 'complete'`,
      [input.simulator.companyId],
    );
    const extraction = events.filter(
      (row) => row.event_type === extractionEventName,
    );
    sameList(
      extraction.map((row) => String(row.aggregate_id)),
      complete.map((row) => String(row.id)),
    );
    const text = JSON.stringify(events);
    for (const event of events)
      assertNoPersonalData("outbox payload", event.payload_json);
    for (const fixture of corpus.items) {
      expect(!text.includes(fixture.title));
      for (const line of fixture.content.split("\n").filter(Boolean))
        expect(!text.includes(line));
    }
    const output = printed.join("\n");
    expect(findPersonalDataMatches(output).length === 0);
    for (const token of tokens) expect(!output.includes(token));
    for (const fixture of corpus.items) {
      expect(!output.includes(fixture.title));
      for (const line of fixture.content.split("\n").filter(Boolean))
        expect(!output.includes(line));
    }
  });
}

async function assertSeedMatches(owner: Client, input: Fixture) {
  await seedClientContextSync({
    inviter: { memberId: input.memberId, authUserId: input.authUserId },
    companyId: input.seeded.companyId,
    roleIds: input.seeded.roleIds,
    partCharacters,
    emailSuffix: `${input.suffix}b`,
  });
  const simulated = await projectSyncState(owner, input.simulator.companyId);
  const seeded = await projectSyncState(owner, input.seeded.companyId);
  expect(simulated.items.length === 14);
  expect(JSON.stringify(simulated) === JSON.stringify(seeded));
}

async function exerciseStep(name: string, operation: () => Promise<void>) {
  try {
    await operation();
  } catch (caught) {
    reportWorkflowRuntimeChildFailure("exercise", caught, undefined, name);
    throw new StepFailed();
  }
}

const companyTables = [
  "client_connect_invitations",
  "client_connections",
  "client_connection_calls",
  "mcp_oauth_grants",
  "context_items",
  "context_item_refusals",
  "context_requests",
  "context_request_asks",
  "context_ask_results",
] as const;

/** Removes everything the check and the simulator wrote, and proves nothing was left behind. */
async function removeFixture(
  owner: Client,
  input: Fixture,
  startedAt: string,
): Promise<void> {
  const companies = [input.simulator.companyId, input.seeded.companyId];
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    const ids = async (sql: string) =>
      (await owner.query<{ id: string }>(sql, [companies])).rows.map(
        (row) => row.id,
      );
    const connections = await ids(
      "select id::text from app.client_connections where company_id = any($1::uuid[])",
    );
    const invitations = await ids(
      "select id::text from app.client_connect_invitations where company_id = any($1::uuid[])",
    );
    const grants = await ids(
      "select id::text from app.mcp_oauth_grants where company_id = any($1::uuid[])",
    );
    const requests = await ids(
      "select id::text from app.context_requests where company_id = any($1::uuid[])",
    );
    // A sign-in that stopped before a connection existed still left its registered client behind.
    const clients = (
      await owner.query<{ id: string }>(
        `select oauth_client_id::text as id from app.client_connections where company_id = any($1::uuid[])
         union select oauth_client_id::text from app.mcp_oauth_grants where company_id = any($1::uuid[])
         union select id::text from app.mcp_oauth_clients
           where client_name = $2::text and created_at >= $3::timestamptz`,
        [companies, simulatedClientName, startedAt],
      )
    ).rows.map((row) => row.id);
    const resources = [...connections, ...invitations, ...grants, ...requests];
    const statements: readonly (readonly [string, unknown[]])[] = [
      [
        "delete from app.outbox_events where payload_json ->> 'companyId' = any($1::text[])",
        [companies],
      ],
      [
        "delete from app.context_ask_results where company_id = any($1::uuid[])",
        [companies],
      ],
      [
        "delete from app.context_item_refusals where company_id = any($1::uuid[])",
        [companies],
      ],
      [
        `delete from app.context_item_segments where item_id in
           (select id from app.context_items where company_id = any($1::uuid[]))`,
        [companies],
      ],
      [
        `delete from app.context_item_parts where item_id in
           (select id from app.context_items where company_id = any($1::uuid[]))`,
        [companies],
      ],
      [
        "delete from app.context_items where company_id = any($1::uuid[])",
        [companies],
      ],
      [
        "delete from app.context_item_daily_counters where connection_id = any($1::uuid[])",
        [connections],
      ],
      [
        "delete from app.context_request_asks where company_id = any($1::uuid[])",
        [companies],
      ],
      [
        "delete from app.context_requests where company_id = any($1::uuid[])",
        [companies],
      ],
      [
        `delete from app.idempotency_records
         where (scope = 'context_item.submit' and pg_catalog.split_part(idempotency_key, ':', 1) = any($1::text[]))
            or scope = 'client-connect-invitation:' || $2::text`,
        [connections, input.memberId],
      ],
      [
        "delete from app.mcp_oauth_tokens where grant_id = any($1::uuid[])",
        [grants],
      ],
      [
        "delete from app.mcp_oauth_grants where company_id = any($1::uuid[])",
        [companies],
      ],
      [
        "delete from app.mcp_oauth_authorization_requests where oauth_client_id = any($1::uuid[])",
        [clients],
      ],
      [
        "delete from app.mcp_oauth_clients where id = any($1::uuid[])",
        [clients],
      ],
      [
        "delete from app.client_connection_call_counters where connection_id = any($1::uuid[])",
        [connections],
      ],
      [
        "delete from app.client_connection_calls where company_id = any($1::uuid[])",
        [companies],
      ],
      [
        "delete from app.client_connection_source_grants where connection_id = any($1::uuid[])",
        [connections],
      ],
      [
        "delete from app.client_connections where company_id = any($1::uuid[])",
        [companies],
      ],
      [
        "delete from app.client_connect_invitations where company_id = any($1::uuid[])",
        [companies],
      ],
      [
        "delete from app.audit_events where member_id = $1::uuid or resource_id = any($2::uuid[])",
        [input.memberId, resources],
      ],
      ["delete from app.roles where company_id = any($1::uuid[])", [companies]],
      ["delete from app.companies where id = any($1::uuid[])", [companies]],
      ["delete from app.members where id = $1::uuid", [input.memberId]],
    ];
    for (const [statement, values] of statements)
      await owner.query(statement, values);
    for (const table of companyTables) {
      const left = await owner.query<{ left: number }>(
        `select pg_catalog.count(*)::integer as left from app.${table} where company_id = any($1::uuid[])`,
        [companies],
      );
      if (left.rows[0]?.left !== 0) fail();
    }
    const left = await owner.query<{ left: number }>(
      `select pg_catalog.count(*)::integer as left from app.mcp_oauth_clients where id = any($1::uuid[])`,
      [clients],
    );
    if (left.rows[0]?.left !== 0) fail();
    await owner.query("reset role");
    await owner.query("delete from auth.users where id = $1::uuid", [
      input.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
  const active = await readOnly(owner, (client) =>
    rows(
      client,
      "select pg_catalog.count(*)::integer as active from app.members where status = 'active'::app.member_status",
      [],
    ),
  );
  if (active[0]?.active !== 0) fail();
}

export async function verifySimulatedAssistantIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const input = newFixture();
  const owner = new Client({
    application_name: "provena_simulated_assistant_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 60_000,
  });
  let connected = false;
  let inserted = false;
  let startedAt: string | undefined;
  let failed = false;
  let stage: WorkflowRuntimeChildStage = "topology";
  const cleanupFailed = (caught?: unknown): void => {
    reportWorkflowRuntimeChildFailure("cleanup", caught);
    failed = true;
  };
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    stage = "fixture";
    await owner.connect();
    connected = true;
    startedAt = (
      await owner.query<{ now: string }>(
        "select pg_catalog.clock_timestamp()::text as now",
      )
    ).rows[0]?.now;
    await insertFixture(owner, input);
    inserted = true;
    const tokens = await createInvitations(input);
    stage = "exercise";
    const printed: string[] = [];
    await exerciseStep("simulate", async () => {
      for (const profile of profiles)
        printed.push(...(await simulate(profile, tokens[profile])));
    });
    await exerciseStep("connections", () => assertConnections(owner, input));
    await exerciseStep("sign-in", () => assertSignIn(owner, input));
    await exerciseStep("calls", () => assertCalls(owner, input));
    await exerciseStep("items", () => assertItems(owner, input));
    await exerciseStep("refusals", () => assertRefusals(owner, input));
    await exerciseStep("ask-results", () => assertAskResults(owner, input));
    await exerciseStep("outbox", () =>
      assertOutbox(owner, input, printed, Object.values(tokens)),
    );
    await exerciseStep("seed", () => assertSeedMatches(owner, input));
  } catch (caught) {
    if (!(caught instanceof StepFailed))
      reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (connected && inserted && startedAt !== undefined)
      await removeFixture(owner, input, startedAt).catch(cleanupFailed);
    if (connected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) fail();
}
