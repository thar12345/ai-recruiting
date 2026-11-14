import { randomUUID } from "node:crypto";

import {
  loadSourcingWorkspace,
  requestSourcingChatTurn,
  unavailableSourcingCompanyLookup,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  type RequestedSourcingChatTurn,
  type SourcingChatAgentOutcome,
  type SourcingChatAgentPort,
  type SourcingChatAgentRequest,
  type SourcingChatTurnTools,
  type SourcingCompanyLookupPort,
} from "@provena/application";
import type { SourcingChatTurnOutputLenientV6 } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { RecordingEventPublisher } from "@provena/testkit";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../../../scripts/local/workflow-runtime-diagnostics.js";
import { createOutboxDispatcher } from "../src/inngest/outbox-dispatcher.js";
import { createRespondSourcingChat } from "../src/inngest/respond-sourcing-chat.js";

const failureMessage = "The local sourcing chat integration check failed.";

interface ChatFixture {
  readonly authUserId: string;
  readonly companyId: string;
  readonly memberId: string;
  readonly roleBrainId: string;
  readonly roleBrainItemId: string;
  readonly roleBrainVersionId: string;
  readonly roleId: string;
  readonly strategyId: string;
}

function fail(): never {
  throw new Error(failureMessage);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fixture(): ChatFixture {
  return Object.freeze({
    authUserId: randomUUID(),
    companyId: randomUUID(),
    memberId: randomUUID(),
    roleBrainId: randomUUID(),
    roleBrainItemId: randomUUID(),
    roleBrainVersionId: randomUUID(),
    roleId: randomUUID(),
    strategyId: randomUUID(),
  });
}

async function insertFixture(owner: Client, input: ChatFixture): Promise<void> {
  const suffix = input.companyId.replaceAll("-", "");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (
         id, auth_user_id, email, display_name, status
       ) values ($1::uuid, $2::uuid, $3::text, 'Synthetic Sourcing Chat CPL', 'active')`,
      [
        input.memberId,
        input.authUserId,
        `sourcing-chat-${suffix}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Synthetic Sourcing Chat Company', $2::text, 'active', 'UTC', $3::uuid
       )`,
      [input.companyId, `sourcing-chat-${suffix}`, input.memberId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 'Synthetic Founding AE Role', 'active', 'UTC', $3::uuid
       )`,
      [input.roleId, input.companyId, input.memberId],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)`,
      [input.roleBrainId, input.roleId],
    );
    // A thread exists before its first turn (PRO-326): the Role opens with one
    // blank thread, which the first message below fills.
    await owner.query(
      `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
      [input.strategyId, input.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1, 'synthetic-checksum',
         pg_catalog.jsonb_build_object(
           'must_have', 'covered',
           'nice_to_have', 'not_covered',
           'anti_pattern', 'not_covered',
           'target_company', 'not_covered',
           'target_background', 'not_covered',
           'salary_band', 'not_covered',
           'location_rule', 'not_covered',
           'seniority', 'not_covered',
           'selling_point', 'not_covered'
         ), $3::uuid
       )`,
      [input.roleBrainVersionId, input.roleBrainId, input.memberId],
    );
    await owner.query(
      `insert into app.role_brain_items (
         id, role_brain_version_id, stable_key, section, display_text,
         ordinal, origin_kind, created_by_member_id, evidence_exemption_reason
       ) values (
         $1::uuid, $2::uuid, 'must_have:synthetic', 'must_have',
         'Founding sales experience', 0, 'human_authored', $3::uuid,
         'Synthetic local integration evidence.'
       )`,
      [input.roleBrainItemId, input.roleBrainVersionId, input.memberId],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [input.roleBrainVersionId, input.roleBrainId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/** One scheduled scan of the generic dispatcher over the real outbox. */
async function scanGenericDispatcher(
  worker: Database,
  publisher: RecordingEventPublisher,
) {
  const dispatcher = createOutboxDispatcher(
    new Inngest({ id: "local-sourcing-chat-dispatch", isDev: true }),
    worker,
    { claimToken: randomUUID, now: () => new Date(), publisher },
  );
  return new InngestTestEngine({ function: dispatcher }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
}

async function runWorkerOnce(
  worker: Database,
  agent: SourcingChatAgentPort,
  envelope: unknown,
  tools: Partial<SourcingChatTurnTools> = {},
) {
  const workerFunction = createRespondSourcingChat(
    new Inngest({ id: "local-sourcing-chat-worker", isDev: true }),
    worker,
    agent,
    {
      companyFacts: tools.companyFacts ?? null,
      companyLookup: tools.companyLookup ?? unavailableSourcingCompanyLookup,
      explore: tools.explore ?? unavailableSourcingExploreValues,
      findCompanies: tools.findCompanies ?? unavailableSourcingFindCompanies,
      preview: tools.preview ?? unavailableSourcingPeoplePreview,
      resolve: tools.resolve ?? unavailableSourcingResolve,
    },
  );
  return new InngestTestEngine({ function: workerFunction }).execute({
    events: [
      { data: envelope, name: "provena/sourcing-chat.turn.requested.v1" },
    ],
  });
}

const syntheticCompany = Object.freeze({
  description: null,
  foundedYear: 2018,
  fundingTotalUsd: 12_000_000,
  headcount: 120,
  headquarters: null,
  latestRound: null,
  name: "Northwind Synthetic 1",
  providerCompanyId: "synthetic-company-1",
});

/** A company lookup that answers one synthetic company and reports `cost`. */
function lookupPort(
  costMicroUsd: number,
  queries: string[],
): SourcingCompanyLookupPort {
  const port: SourcingCompanyLookupPort = {
    lookup: (request) => {
      queries.push(request.query);
      return Promise.resolve({
        dispatched: true as const,
        metadata: { costMicroUsd, requestId: null, retryAfterMs: null },
        outcome: "accepted" as const,
        value: [syntheticCompany],
      });
    },
    provider: "exa",
  };
  return Object.freeze(port);
}

const queryPlan = Object.freeze({
  schemaVersion: 1,
  variants: Object.freeze([
    Object.freeze({
      numResults: 100,
      query: "sales development representatives in Synthetic City",
    }),
  ]),
});

const nullPredicate = Object.freeze({
  companyIds: null,
  definitionId: null,
  max: null,
  min: null,
  minMonths: null,
  quantifier: null,
  scope: null,
  text: null,
  value: null,
  values: null,
});

const judgementRequirement = Object.freeze({
  allowance: Object.freeze({ max: null, min: null }),
  id: "based-in-synthetic-city",
  label: "Based in Synthetic City",
  origin: "agent",
  rule: Object.freeze({
    ...nullPredicate,
    kind: "judgement",
    text: "Is the person based in Synthetic City?",
  }),
});

function employerRequirement(companyId: string) {
  return Object.freeze({
    allowance: Object.freeze({ max: null, min: null }),
    id: "worked-at-synthetic",
    label: "Worked at Northwind Synthetic",
    origin: "chosen",
    rule: Object.freeze({
      ...nullPredicate,
      companyIds: Object.freeze([companyId]),
      kind: "employer",
      quantifier: "any",
      values: Object.freeze(["Northwind Synthetic 1"]),
    }),
  });
}

function checklistV2(requirements: readonly unknown[]) {
  return Object.freeze({
    definitions: Object.freeze([]),
    kind: "checklist",
    notes: Object.freeze({
      answers: Object.freeze([]),
      assumptions: Object.freeze([]),
    }),
    queryPlan,
    ranking: Object.freeze([]),
    requirements: Object.freeze(requirements),
    schemaVersion: 2,
  });
}

const promptText = "Sales development representatives in Synthetic City.";

function proposalEnvelope(requirements: readonly unknown[]) {
  return {
    assumptions: [],
    components: [],
    kind: "proposal",
    proposal: {
      additions: [],
      promptText,
      spec: checklistV2(requirements),
    },
    questions: null,
    reply:
      "I will look for sales development representatives in Synthetic City.",
    schemaVersion: 6,
  };
}

const questions = Object.freeze([
  Object.freeze({
    allowFreeText: true,
    defaultOptionId: null,
    id: "location-scope",
    options: Object.freeze([
      Object.freeze({ id: "metro", label: "The metro area" }),
      Object.freeze({ id: "city", label: "The city only" }),
    ]),
    prompt: "Which locations count?",
  }),
  Object.freeze({
    allowFreeText: false,
    defaultOptionId: "none",
    id: "scope-extra",
    options: Object.freeze([
      Object.freeze({ id: "none", label: "Nothing to exclude" }),
      Object.freeze({ id: "agencies", label: "Exclude agencies" }),
    ]),
    prompt: "Anything to exclude?",
  }),
]);

function answered(envelope: unknown): SourcingChatAgentOutcome {
  return Object.freeze({
    envelope: envelope as SourcingChatTurnOutputLenientV6,
    inputTokenCount: 0,
    outcome: "answered" as const,
    outputTokenCount: 0,
    usage: {
      cachedInputTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      webSearchCalls: 0,
    },
  });
}

function agentWith(
  respond: (
    request: SourcingChatAgentRequest,
  ) => Promise<SourcingChatAgentOutcome>,
): SourcingChatAgentPort {
  return Object.freeze({ respond });
}

/** One `company_lookup` through the turn's own tool executor, as the model's
 * function call would run it. */
async function lookUp(
  request: SourcingChatAgentRequest,
  query: string,
): Promise<void> {
  if (request.tools === null) fail();
  const round = await request.tools.executeRound([
    {
      callId: randomUUID(),
      name: "company_lookup",
      rawArguments: JSON.stringify({ numResults: 3, query }),
    },
  ]);
  if (round.outcome !== "completed") fail();
}

const neverCalled = agentWith(() => {
  throw new Error("The agent must not be called.");
});

async function sendMessage(
  web: Database,
  input: ChatFixture,
  message: string,
): Promise<RequestedSourcingChatTurn> {
  const requested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message,
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!requested.ok || requested.turn.wasReplayed) fail();
  return requested.turn;
}

/** The event the real outbox dispatcher publishes for a requested turn. */
async function publishedEnvelope(
  worker: Database,
  requested: RequestedSourcingChatTurn,
): Promise<unknown> {
  const publisher = new RecordingEventPublisher();
  const dispatched = await scanGenericDispatcher(worker, publisher);
  if (dispatched.error !== undefined) fail();
  const publication = publisher.published.find(
    (event) => event.externalEventId === requested.outboxEventId,
  );
  if (
    publication === undefined ||
    !isRecord(publication.envelope) ||
    publication.envelope.recordId !== requested.jobId
  ) {
    fail();
  }
  return publication.envelope;
}

interface TurnRow {
  readonly answers_json: readonly Record<string, unknown>[] | null;
  readonly component_kinds: readonly string[] | null;
  readonly cost_micro_usd: string;
  readonly envelope_version: number | null;
  readonly error_code: string | null;
  readonly member_message: string;
  readonly output_schema_version: number | null;
  readonly questions_json: readonly unknown[] | null;
  readonly result_version_id: string | null;
  readonly status: string;
  readonly tool_call_count: number;
  readonly turn_intent: string | null;
}

async function turnRow(owner: Client, turnId: string): Promise<TurnRow> {
  const result = await owner.query<TurnRow>(
    `select turn_row.status, turn_row.turn_intent, turn_row.envelope_version,
       turn_row.result_version_id, turn_row.cost_micro_usd::text as cost_micro_usd,
       turn_row.tool_call_count, turn_row.error_code, turn_row.member_message,
       turn_row.questions_json, turn_row.answers_json,
       (select pg_catalog.jsonb_agg(component.value ->> 'kind' order by component.ordinality)
        from pg_catalog.jsonb_array_elements(turn_row.components_json)
          with ordinality as component(value, ordinality)) as component_kinds,
       ai_row.output_schema_version
     from app.sourcing_chat_turns as turn_row
     left join app.ai_runs as ai_row on ai_row.id = turn_row.ai_run_id
     where turn_row.id = $1::uuid`,
    [turnId],
  );
  const row = result.rows[0];
  if (row === undefined) fail();
  return row;
}

/** JSON with object keys in sorted order, so two values that differ only in
 * key order (a database row, a jsonb document) compare equal. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    isRecord(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          ),
        )
      : entry,
  );
}

function same(actual: unknown, expected: unknown): void {
  if (canonicalJson(actual) !== canonicalJson(expected)) fail();
}

async function versionCount(
  owner: Client,
  input: ChatFixture,
): Promise<number> {
  const result = await owner.query<{ count: string }>(
    `select pg_catalog.count(*)::text as count
     from app.strategy_versions as version_row
     where version_row.strategy_id = $1::uuid`,
    [input.strategyId],
  );
  return Number(result.rows[0]?.count);
}

async function exercise(
  owner: Client,
  web: Database,
  worker: Database,
  input: ChatFixture,
): Promise<void> {
  const queries: string[] = [];

  // ---- An answer: one grounded lookup, no version, the spend recorded. ----
  const asked = await sendMessage(
    web,
    input,
    "Who competes with this company?",
  );
  const answerRun = await runWorkerOnce(
    worker,
    agentWith(async (request) => {
      await lookUp(request, "direct competitors");
      return answered({
        assumptions: [],
        components: [
          {
            companies: [
              {
                headcount: 120,
                name: "Northwind Synthetic 1",
                note: null,
                providerCompanyId: "synthetic-company-1",
              },
            ],
            kind: "company_list",
            title: "Competitors",
          },
        ],
        kind: "answer",
        proposal: null,
        questions: null,
        reply: "One company sells to the same buyers.",
        schemaVersion: 6,
      });
    }),
    await publishedEnvelope(worker, asked),
    { companyLookup: lookupPort(7_000, queries) },
  );
  if (answerRun.error !== undefined) fail();
  const answer = await turnRow(owner, asked.turnId);
  same(
    [
      answer.status,
      answer.turn_intent,
      answer.envelope_version,
      answer.output_schema_version,
      answer.result_version_id,
      answer.cost_micro_usd,
      answer.tool_call_count,
      answer.component_kinds,
    ],
    ["succeeded", "answer", 6, 6, null, "7000", 1, ["company_list"]],
  );
  same(queries, ["direct competitors"]);
  if ((await versionCount(owner, input)) !== 0) fail();
  // The lookup was admitted on the shared Exa gate, not the Crust one.
  const gate = await owner.query<{ last_endpoint: string }>(
    "select last_endpoint from app.exa_rate_gate where singleton",
  );
  same(gate.rows[0]?.last_endpoint, "company_search");

  // ---- A proposal: one version carrying the spec, the text and the plan. ----
  const proposed = await sendMessage(web, input, "Find sales development reps");
  const proposalEvent = await publishedEnvelope(worker, proposed);
  const proposalRun = await runWorkerOnce(
    worker,
    agentWith(async (request) => {
      await lookUp(request, "Northwind Synthetic");
      return answered(
        proposalEnvelope([
          employerRequirement("synthetic-company-1"),
          judgementRequirement,
        ]),
      );
    }),
    proposalEvent,
    { companyLookup: lookupPort(7_000, queries) },
  );
  if (proposalRun.error !== undefined) fail();
  const proposal = await turnRow(owner, proposed.turnId);
  same(
    [
      proposal.status,
      proposal.turn_intent,
      proposal.output_schema_version,
      proposal.cost_micro_usd,
      proposal.component_kinds,
    ],
    ["succeeded", "proposal", 6, "7000", ["proposal"]],
  );
  if (proposal.result_version_id === null) fail();
  const stored = await owner.query<{
    current_version_id: string | null;
    filters_display_text: string;
    plan_is_spec_copy: boolean;
    prompt_text: string | null;
    schema_version: string;
  }>(
    `select version_row.filters_json ->> 'schemaVersion' as schema_version,
       version_row.prompt_text,
       version_row.query_plan_json = version_row.filters_json -> 'queryPlan'
         as plan_is_spec_copy,
       version_row.filters_display_text,
       strategy_row.current_version_id
     from app.strategy_versions as version_row
     join app.strategies as strategy_row on strategy_row.id = version_row.strategy_id
     where version_row.id = $1::uuid`,
    [proposal.result_version_id],
  );
  same(stored.rows[0], {
    current_version_id: proposal.result_version_id,
    filters_display_text: "1 search variant, up to 100 results each",
    plan_is_spec_copy: true,
    prompt_text: promptText,
    schema_version: "2",
  });

  // The judgement requirement of a v2 spec still projects into criteria. The
  // helper is granted to no runtime role, so it is read as the migrator.
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const criteria = await owner.query<{ count: string }>(
      `select pg_catalog.count(*)::text as count
       from private.sourcing_version_judgement_criteria($1::uuid)`,
      [proposal.result_version_id],
    );
    same(criteria.rows[0]?.count, "1");
  } finally {
    await owner.query("rollback");
  }

  // The Sourcing tab still reads the thread, its v2 version and the turns.
  const reloaded = await loadSourcingWorkspace(
    web,
    { actorAuthUserId: input.authUserId, actorMemberId: input.memberId },
    input.roleId,
    input.strategyId,
  );
  if (!reloaded.ok) fail();
  if (reloaded.snapshot.currentVersion?.id !== proposal.result_version_id) {
    fail();
  }

  // ---- Redelivery of a finished turn changes nothing. ----
  const redelivered = await runWorkerOnce(worker, neverCalled, proposalEvent);
  if (redelivered.error !== undefined) fail();
  if ((await versionCount(owner, input)) !== 1) fail();

  // ---- A clarifying turn, answered once in the Member's own words. ----
  const unclear = await sendMessage(web, input, "source some candidates");
  const clarifyRun = await runWorkerOnce(
    worker,
    agentWith(() =>
      Promise.resolve(
        answered({
          assumptions: [],
          components: [],
          kind: "clarify",
          proposal: null,
          questions,
          reply: "Two things would change who I find.",
          schemaVersion: 6,
        }),
      ),
    ),
    await publishedEnvelope(worker, unclear),
  );
  if (clarifyRun.error !== undefined) fail();
  const clarify = await turnRow(owner, unclear.turnId);
  same(
    [clarify.status, clarify.turn_intent, clarify.component_kinds],
    ["succeeded", "clarify", ["question_options"]],
  );
  same(clarify.questions_json, questions);
  if (clarify.result_version_id !== null) fail();

  const command = {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    message: "",
    questionTurnId: unclear.turnId,
    roleId: input.roleId,
    strategyId: input.strategyId,
  };
  // A question that does not allow free text refuses typed words.
  const refused = await requestSourcingChatTurn(web, {
    ...command,
    answers: [
      { optionId: "metro", questionId: "location-scope", text: null },
      { optionId: null, questionId: "scope-extra", text: "No agencies" },
    ],
    idempotencyKey: randomUUID(),
  });
  if (
    refused.ok ||
    refused.error.code !== "sourcing_chat_turn_answers_invalid"
  ) {
    fail();
  }
  const typed = "Only the Synthetic City metro area";
  const answeredBundle = await requestSourcingChatTurn(web, {
    ...command,
    answers: [
      { optionId: null, questionId: "location-scope", text: typed },
      { optionId: "none", questionId: "scope-extra", text: null },
    ],
    idempotencyKey: randomUUID(),
  });
  if (!answeredBundle.ok) fail();
  const followUp = await turnRow(owner, answeredBundle.turn.turnId);
  same(
    followUp.member_message,
    `Which locations count?: ${typed}\nAnything to exclude?: Nothing to exclude`,
  );
  same(followUp.answers_json, [
    {
      label: null,
      optionId: null,
      prompt: "Which locations count?",
      questionId: "location-scope",
      text: typed,
    },
    {
      label: "Nothing to exclude",
      optionId: "none",
      prompt: "Anything to exclude?",
      questionId: "scope-extra",
      text: null,
    },
  ]);

  let sawTypedAnswer = false;
  const followUpRun = await runWorkerOnce(
    worker,
    agentWith((request) => {
      sawTypedAnswer =
        request.answers?.[0]?.text === typed &&
        request.answers[0].optionId === null &&
        request.answers[1]?.label === "Nothing to exclude";
      return Promise.resolve(
        answered(proposalEnvelope([judgementRequirement])),
      );
    }),
    await publishedEnvelope(worker, answeredBundle.turn),
  );
  if (followUpRun.error !== undefined || !sawTypedAnswer) fail();
  same(
    (await turnRow(owner, answeredBundle.turn.turnId)).turn_intent,
    "proposal",
  );
  if ((await versionCount(owner, input)) !== 2) fail();

  // The bundle is no longer the thread's newest turn, so it cannot be answered
  // again.
  const stale = await requestSourcingChatTurn(web, {
    ...command,
    answers: [
      { optionId: "metro", questionId: "location-scope", text: null },
      { optionId: "none", questionId: "scope-extra", text: null },
    ],
    idempotencyKey: randomUUID(),
  });
  if (stale.ok || stale.error.code !== "sourcing_chat_turn_question_stale") {
    fail();
  }

  // ---- A refused answer keeps what its lookup spent and writes no version. ----
  const doomed = await sendMessage(
    web,
    input,
    "Find reps from a company I invented",
  );
  const doomedRun = await runWorkerOnce(
    worker,
    agentWith(async (request) => {
      await lookUp(request, "an invented company");
      return answered(
        proposalEnvelope([employerRequirement("made-up-company")]),
      );
    }),
    await publishedEnvelope(worker, doomed),
    { companyLookup: lookupPort(9_000, queries) },
  );
  if (doomedRun.error !== undefined) fail();
  const refusedTurn = await turnRow(owner, doomed.turnId);
  same(
    [
      refusedTurn.status,
      refusedTurn.error_code,
      refusedTurn.cost_micro_usd,
      refusedTurn.result_version_id,
    ],
    ["failed", "sourcing_chat_output_invalid", "9000", null],
  );
  if ((await versionCount(owner, input)) !== 2) fail();
}

async function removeFixture(owner: Client, input: ChatFixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    // The company lookups admit through the shared Exa pacing gate; reset it so
    // a later run of this or another verifier never inherits its state.
    await owner.query("delete from app.exa_rate_gate where singleton");
    // Synthetic company-facts cache rows are global, not Role-scoped, so a
    // leftover is removed by id range. The id is text, and only digit ids are
    // compared as numbers.
    await owner.query(
      `delete from app.company_facts
       where case when provider_company_id ~ '^[0-9]{1,9}$'
                  then provider_company_id::integer end between 9500000 and 9500400`,
    );
    await owner.query(
      `delete from app.outbox_events where aggregate_id in (
         select id from app.sourcing_chat_turns where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.job_runs where subject_id in (
         select id from app.sourcing_chat_turns where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.ai_runs where id in (
         select ai_run_id from app.sourcing_chat_turns where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      "delete from app.sourcing_chat_turns where role_id = $1::uuid",
      [input.roleId],
    );
    await owner.query(
      `delete from app.strategy_versions where strategy_id in (
         select id from app.strategies where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query("delete from app.strategies where role_id = $1::uuid", [
      input.roleId,
    ]);
    await owner.query(
      "delete from app.idempotency_records where scope = $1::text",
      [`sourcing_chat_turn:${input.roleId}`],
    );
    await owner.query(
      "delete from app.audit_events where member_id = $1::uuid",
      [input.memberId],
    );
    await owner.query(
      "delete from app.role_brain_items where role_brain_version_id = $1::uuid",
      [input.roleBrainVersionId],
    );
    await owner.query(
      "delete from app.role_brain_versions where id = $1::uuid",
      [input.roleBrainVersionId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      input.roleBrainId,
    ]);
    await owner.query("delete from app.roles where id = $1::uuid", [
      input.roleId,
    ]);
    await owner.query("delete from app.companies where id = $1::uuid", [
      input.companyId,
    ]);
    await owner.query("delete from app.members where id = $1::uuid", [
      input.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("delete from auth.users where id = $1::uuid", [
      input.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function verifySourcingChatIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const input = fixture();
  const owner = new Client({
    application_name: "provena_sourcing_chat_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let web: Database | undefined;
  let worker: Database | undefined;
  let connected = false;
  let inserted = false;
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
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    await insertFixture(owner, input);
    inserted = true;
    stage = "exercise";
    await exercise(owner, web, worker, input);
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (worker !== undefined) await worker.close().catch(cleanupFailed);
    if (web !== undefined) await web.close().catch(cleanupFailed);
    if (connected && inserted) {
      await removeFixture(owner, input).catch(cleanupFailed);
    }
    if (connected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) fail();
}
