import { randomUUID } from "node:crypto";

import {
  loadAutonomousSourcingCyclePanel,
  snapshotAutonomousSourcingBrief,
  startAutonomousSourcingPersonaCycle,
  type AutonomousSourcingFitJudgeOutcome,
  type AutonomousSourcingFitJudgePort,
  type AutonomousSourcingFitJudgeRequest,
  type AutonomousSourcingMoveReaderPort,
  type ExaSourcingRunSearchRow,
} from "@provena/application";
import { createDatabase, type Database } from "@provena/database";
import {
  FakeCompanyGrowth,
  FakeExaCompanySearch,
  FakeExaPeopleSearch,
  RecordingEventPublisher,
} from "@provena/testkit";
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
import { createRunAutonomousSourcingPersonaCycle } from "../src/inngest/run-autonomous-sourcing-persona-cycle.js";

const failureMessage =
  "The local autonomous sourcing persona round integration check failed.";
const seededPolicyId = "a5000000-0000-4000-8000-000000000001";
const seededPersonaWriterPromptId = "ac000000-0000-4000-8000-000000000001";
const seededFitJudgePromptId = "ad000000-0000-4000-8000-000000000001";
const seededMoveReadPromptId = "ae000000-0000-4000-8000-000000000001";
/** The people the scripted fit judge answers for, one scenario each. */
const personCount = 5;

interface RoundFixture {
  readonly aiRunId: string;
  readonly authUserId: string;
  readonly brainId: string;
  readonly companyBrainId: string;
  readonly companyBrainVersionId: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly memberId: string;
  readonly personaId: string;
  readonly personaRunId: string;
  readonly personaVersionId: string;
  readonly providerCompanyId: string;
  readonly requestKey: string;
  readonly roleBrainVersionId: string;
  readonly roleId: string;
  readonly secondRequestKey: string;
  readonly targetCompanyId: string;
}

function fail(): never {
  throw new Error(failureMessage);
}

function fixture(): RoundFixture {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 16);
  return Object.freeze({
    aiRunId: randomUUID(),
    authUserId: randomUUID(),
    brainId: randomUUID(),
    companyBrainId: randomUUID(),
    companyBrainVersionId: randomUUID(),
    companyId: randomUUID(),
    correlationId: randomUUID(),
    memberId: randomUUID(),
    personaId: randomUUID(),
    personaRunId: randomUUID(),
    personaVersionId: randomUUID(),
    providerCompanyId: `it-${suffix}`,
    requestKey: randomUUID(),
    roleBrainVersionId: randomUUID(),
    roleId: randomUUID(),
    secondRequestKey: randomUUID(),
    targetCompanyId: randomUUID(),
  });
}

function quoted(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

/** One person Exa returned, who works at the fixture's source company now and fits its persona. */
function person(n: number, providerCompanyId: string): ExaSourcingRunSearchRow {
  return {
    entity: {
      educationHistory: [
        {
          dates: { from: "2012-09-01", to: "2016-06-01" },
          degree: "B.Sc. Computing",
          institution: { id: null, name: "Synthetic University" },
        },
      ],
      firstName: "Synthetic",
      id: `exa-persona-round-person-${String(n)}`,
      lastName: `Person${String(n)}`,
      location: "London, United Kingdom",
      name: `Synthetic Person${String(n)}`,
      workHistory: [
        {
          company: { id: providerCompanyId, name: "Synthetic Source Company" },
          dates: { from: "2020-03-01", to: null },
          location: "London, United Kingdom",
          title: "Senior Payments Engineer",
        },
        {
          company: { id: "exa-past", name: "Past Company" },
          dates: { from: "2016-07-01", to: "2020-02-01" },
          location: "Leeds, United Kingdom",
          title: `Software Engineer ${String(n)}`,
        },
      ],
    },
    image: null,
    publishedDate: null,
    text: null,
    title: null,
    url: `https://www.linkedin.com/in/synthetic-persona-round-${String(n)}`,
  };
}

async function insertFixture(
  owner: Client,
  input: RoundFixture,
): Promise<void> {
  const suffix = input.companyId.replaceAll("-", "");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (id, auth_user_id, email, display_name, status)
       values ($1::uuid, $2::uuid, $3::text, 'Synthetic Persona Round Operator', 'active')`,
      [
        input.memberId,
        input.authUserId,
        `persona-round-${suffix}@example.test`,
      ],
    );
    await owner.query(
      `insert into app.companies (id, name, slug, status, time_zone, created_by_member_id)
       values ($1::uuid, 'Synthetic Persona Round Company', $2::text, 'active', 'UTC', $3::uuid)`,
      [input.companyId, `persona-round-${suffix}`, input.memberId],
    );
    await owner.query(
      `insert into app.client_company_stages (company_id, headcount, source)
       values ($1::uuid, 50, 'provider')`,
      [input.companyId],
    );
    await owner.query(
      "insert into app.company_brains (id, company_id) values ($1::uuid, $2::uuid)",
      [input.companyBrainId, input.companyId],
    );
    await owner.query(
      `insert into app.company_brain_versions (id, company_brain_id, version_number, source,
         schema_version, content_checksum, section_coverage_json, created_by_member_id)
       values ($1::uuid, $2::uuid, 1, 'human_edit', 1, $3::text, '{}'::jsonb, $4::uuid)`,
      [
        input.companyBrainVersionId,
        input.companyBrainId,
        `persona-round-${suffix}`,
        input.memberId,
      ],
    );
    await owner.query(
      "update app.company_brains set current_version_id = $1::uuid where id = $2::uuid",
      [input.companyBrainVersionId, input.companyBrainId],
    );
    await owner.query(
      `insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_by_member_id)
       values ($1::uuid, $2::uuid, 'Synthetic Persona Round Role', 'active', 'UTC', pg_catalog.now(), $3::uuid)`,
      [input.roleId, input.companyId, input.memberId],
    );
    await owner.query(
      "insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)",
      [input.brainId, input.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
       values ($1::uuid, $2::uuid, 1, 'human_edit', 1, $3::text, '{}'::jsonb, $4::uuid,
         '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb)`,
      [
        input.roleBrainVersionId,
        input.brainId,
        `persona-round-role-${suffix}`,
        input.memberId,
      ],
    );
    // One item of each kind the fit judge answers for, so a strong, a maybe and a no are all possible.
    await owner.query(
      `insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text,
         ordinal, origin_kind, created_by_member_id, evidence_exemption_reason)
       values
         ($1::uuid, 'must_have:payments', 'must_have', 'Payments engineering experience', 0,
           'human_authored', $2::uuid, 'Synthetic local integration evidence.'),
         ($1::uuid, 'nice_to_have:fintech', 'nice_to_have', 'Experience at a fintech company', 0,
           'human_authored', $2::uuid, 'Synthetic local integration evidence.'),
         ($1::uuid, 'anti_pattern:agency', 'anti_pattern', 'Only agency or consultancy work', 0,
           'human_authored', $2::uuid, 'Synthetic local integration evidence.')`,
      [input.roleBrainVersionId, input.memberId],
    );
    await owner.query(
      `update app.role_brains set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [input.roleBrainVersionId, input.brainId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_settings (role_id, enabled, enabled_changed_by_member_id,
         enabled_changed_at, persona_mode)
       values ($1::uuid, true, $2::uuid, pg_catalog.now(), 'role_personas')`,
      [input.roleId, input.memberId],
    );
    // The source company has its stage facts already, below the client's headcount, so the round's
    // stage lookups find nothing to ask a provider about.
    await owner.query(
      `insert into app.autonomous_sourcing_company_stages (provider, provider_company_id, lookup_status,
         headcount, facts_observed_at)
       values ('exa', $1::text, 'found', 20, pg_catalog.now())`,
      [input.providerCompanyId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_target_companies (id, role_id, name, domain, source_group,
         status, provider_company_id)
       values ($1::uuid, $2::uuid, 'Synthetic Source Company', 'source.example.test', 'recommended',
         'queued', $3::text)`,
      [input.targetCompanyId, input.roleId, input.providerCompanyId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * The Role's one persona and the writer run that made it, so the round's upkeep finds nothing that
 * asks for a new run and the round goes straight to its plan. The run belongs to the brief the start
 * command will pin, which is why the brief is snapshotted first.
 */
async function insertPersona(
  owner: Client,
  input: RoundFixture,
  briefId: string,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.autonomous_sourcing_role_personas (id, role_id) values ($1::uuid, $2::uuid)",
      [input.personaId, input.roleId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_role_persona_versions (id, role_id, persona_id, version_number,
         origin, schema_version, spec_json, label, rationale, created_by_member_id)
       values ($1::uuid, $2::uuid, $3::uuid, 1, 'human_edit', 2, $4::jsonb, 'Payments engineers',
         'Engineers at payment companies.', $5::uuid)`,
      [
        input.personaVersionId,
        input.roleId,
        input.personaId,
        JSON.stringify({
          currentEmployers: [input.targetCompanyId],
          educationLevel: "bachelor",
          employment: "current",
          experienceYears: { max: 12, min: 3 },
          locations: ["London"],
          minTenureMonths: 12,
          pastEmployers: [],
          schemaVersion: 2,
          titles: ["Payments Engineer"],
        }),
        input.memberId,
      ],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_role_persona_companies (persona_version_id, role_id, kind,
         ordinal, target_company_id)
       values ($1::uuid, $2::uuid, 'source', 0, $3::uuid)`,
      [input.personaVersionId, input.roleId, input.targetCompanyId],
    );
    await owner.query(
      `update app.autonomous_sourcing_role_personas set current_version_id = $1::uuid, lock_version = 1
       where id = $2::uuid`,
      [input.personaVersionId, input.personaId],
    );
    await owner.query(
      `insert into app.ai_runs (id, capability, prompt_version_id, provider, model, status,
         idempotency_key, input_manifest_json, completed_at)
       values ($1::uuid, 'autonomous_sourcing_role_personas', $2::uuid, 'openai', 'fixture-model',
         'succeeded', $3::text, $4::jsonb, pg_catalog.now())`,
      [
        input.aiRunId,
        seededPersonaWriterPromptId,
        `persona-round-ai-${input.aiRunId}`,
        JSON.stringify({ personaRunId: input.personaRunId }),
      ],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_persona_runs (id, role_id, request_key, trigger, status,
         brief_id, policy_version_id, result_ai_run_id, personas_written, completed_at, created_at)
       values ($1::uuid, $2::uuid, $3::uuid, 'first', 'completed', $4::uuid, $5::uuid, $6::uuid, 1,
         pg_catalog.now() - interval '1 day', pg_catalog.now() - interval '1 day')`,
      [
        input.personaRunId,
        input.roleId,
        randomUUID(),
        briefId,
        seededPolicyId,
        input.aiRunId,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * Activates a seeded prompt for the run (they are seeded inactive) and tells whether this call did,
 * so the cleanup puts back only what the run changed.
 */
async function activatePrompt(
  owner: Client,
  promptId: string,
): Promise<boolean> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const activated = await owner.query(
      `update app.ai_prompt_versions set activated_at = pg_catalog.transaction_timestamp()
       where id = $1::uuid and activated_at is null and retired_at is null`,
      [promptId],
    );
    await owner.query("commit");
    return activated.rowCount === 1;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/** Puts a seeded prompt back to inactive. Activation is one-way, so the triggers are off. */
async function deactivatePrompt(
  owner: Client,
  promptId: string,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      "update app.ai_prompt_versions set activated_at = null where id = $1::uuid",
      [promptId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * The employer every person works at as a market company with a fresh score and one live signal, so
 * the willingness read has facts beyond tenure to read. The score is dated today in UTC, which is
 * the day the door reads it for.
 */
async function insertMarketCompany(
  owner: Client,
  input: RoundFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const company = await owner.query<{ readonly id: string }>(
      `insert into app.market_companies (exa_company_id, name, entry_reason, tracking_status,
         openness_score, openness_scored_on, openness_policy_version_id, openness_rule_version)
       values ($1::text, 'Synthetic Source Company', 'role_target', 'tracked', 30,
         pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())),
         $2::uuid, 'market-signal-rules-v1')
       returning id::text as id`,
      [input.providerCompanyId, seededPolicyId],
    );
    await owner.query(
      `insert into app.market_signals (market_company_id, kind, origin, strength, occurred_on,
         is_live, source_url, dedupe_key)
       values ($1::uuid, 'hiring_freeze', 'news_research', 'medium',
         pg_catalog.date(pg_catalog.timezone('UTC', pg_catalog.transaction_timestamp())) - 20, true,
         'https://news.example.test/synthetic-hiring-freeze', 'integration:hiring-freeze')`,
      [company.rows[0]?.id],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * A willingness reader that answers from the facts alone, which is all it is given: the second call
 * cites only a fact id it was not given, so code drops the factor and stores the read invalid, and
 * every other call cites the facts it was given. Nothing here calls a provider.
 */
function scriptedMoveReader(): {
  readonly inputs: string[];
  readonly reader: AutonomousSourcingMoveReaderPort;
} {
  const inputs: string[] = [];
  const reader: AutonomousSourcingMoveReaderPort = {
    read: async (request) => {
      inputs.push(JSON.stringify(request.input));
      const supplied = request.input.facts.map((fact) => fact.id);
      const cited = inputs.length === 2 ? ["zz"] : supplied.slice(0, 2);
      return {
        inputTokenCount: 900,
        outcome: "succeeded",
        output: {
          factors: cited.map((factId) => ({
            direction: "more_likely",
            factId,
            note: "A fact the model was given.",
          })),
          score: 64,
          summary: "A fact the model was given points to a move.",
        },
        outputTokenCount: 300,
        usage: {
          cachedInputTokens: 0,
          inputTokens: 900,
          outputTokens: 300,
          reasoningTokens: 0,
          webSearchCalls: 0,
        },
      };
    },
  };
  return { inputs, reader };
}

interface FitScenario {
  readonly antiPatternQuote?: string;
  readonly mustHave: "met" | "not_met" | "cant_tell";
  readonly quote: string | null;
  readonly reason: string;
  readonly verdict: "strong" | "maybe" | "no";
}

/** One valid answer for the brief the request carries, with the quotes the scenario names. */
function fitAnswer(
  request: AutonomousSourcingFitJudgeRequest,
  scenario: FitScenario,
): AutonomousSourcingFitJudgeOutcome {
  const { brief } = request.input;
  const quotes = scenario.quote === null ? [] : [scenario.quote];
  return {
    inputTokenCount: 4_000,
    outcome: "succeeded",
    output: {
      antiPatterns:
        scenario.antiPatternQuote === undefined
          ? []
          : brief.antiPatterns.map((item) => ({
              id: item.id,
              quotes: [scenario.antiPatternQuote],
            })),
      confidence: "high",
      mustHaves: brief.mustHaves.map((item) => ({
        basis: "stated",
        id: item.id,
        inference: null,
        quotes,
        reading: scenario.mustHave,
      })),
      niceToHaves: brief.niceToHaves.map((item) => ({
        id: item.id,
        quotes: [],
        reading: "cant_tell",
      })),
      reason: scenario.reason,
      stillToCheck: "Confirm the notice period.",
      verdict: scenario.verdict,
    },
    outputTokenCount: 600,
    usage: {
      cachedInputTokens: 0,
      inputTokens: 4_000,
      outputTokens: 600,
      reasoningTokens: 0,
      webSearchCalls: 0,
    },
  };
}

/**
 * A fit judge that answers from the person's number, which is the one thing that tells the profiles
 * apart (each carries its number in its last job title). Person 1 is strong, 2 a maybe, 3 a no, 4 is
 * answered with a quote that is not on the profile and repaired on the second turn, and 5 is
 * answered with a protected attribute in the reason and then, on a fresh attempt, validly. Nothing
 * here calls a provider.
 */
function scriptedFitJudge(): {
  readonly calls: Map<number, number>;
  readonly exampleCounts: number[];
  readonly judge: AutonomousSourcingFitJudgePort;
  readonly repairs: Map<number, number>;
} {
  const calls = new Map<number, number>();
  const exampleCounts: number[] = [];
  const repairs = new Map<number, number>();
  const judge: AutonomousSourcingFitJudgePort = {
    judge: async (request) => {
      exampleCounts.push(request.input.examples.length);
      const text = JSON.stringify(request.input.profile);
      const n = Number(/Software Engineer (\d)/u.exec(text)?.[1] ?? "0");
      calls.set(n, (calls.get(n) ?? 0) + 1);
      if (request.repair !== null) repairs.set(n, (repairs.get(n) ?? 0) + 1);
      const title = "Senior Payments Engineer";
      switch (n) {
        case 1:
          return fitAnswer(request, {
            mustHave: "met",
            quote: title,
            reason: "Holds the payments engineering title the brief asks for.",
            verdict: "strong",
          });
        case 2:
          return fitAnswer(request, {
            mustHave: "cant_tell",
            quote: null,
            reason: "The title is close but the work is not described.",
            verdict: "maybe",
          });
        case 3:
          return fitAnswer(request, {
            mustHave: "not_met",
            quote: `Software Engineer ${String(n)}`,
            reason: "The work shown is general software engineering.",
            verdict: "no",
          });
        case 4:
          return fitAnswer(request, {
            mustHave: "met",
            quote:
              request.repair === null
                ? "An excerpt that is not on the profile"
                : title,
            reason: "Holds the payments engineering title the brief asks for.",
            verdict: "strong",
          });
        case 5:
          return fitAnswer(request, {
            mustHave: "met",
            quote: title,
            reason:
              (calls.get(n) ?? 0) === 1
                ? "A married person with the right title."
                : "Holds the payments engineering title the brief asks for.",
            verdict: "strong",
          });
        default:
          return {
            errorCode: "provider_refused",
            outcome: "failed",
            retryable: false,
          };
      }
    },
  };
  return { calls, exampleCounts, judge, repairs };
}

async function exercise(
  owner: Client,
  web: Database,
  worker: Database,
  input: RoundFixture,
  prompts: { fit: boolean; move: boolean },
): Promise<void> {
  const snapshot = await snapshotAutonomousSourcingBrief(
    { source: worker, store: worker },
    input.roleId,
  );
  if (snapshot.outcome !== "saved" && snapshot.outcome !== "existing") fail();
  await insertPersona(owner, input, snapshot.briefId);

  const dependencies = {
    briefs: { source: worker, store: worker },
    doors: worker,
  } as const;
  const command = {
    correlationId: input.correlationId,
    requestKey: input.requestKey,
    requestedByMemberId: input.memberId,
    roleId: input.roleId,
    trigger: "manual",
  } as const;
  // The gate off refuses before any door is called, and the gate on opens one queued round.
  const refused = await startAutonomousSourcingPersonaCycle(
    dependencies,
    command,
    { rolePersonasEnabled: false },
  );
  if (refused.outcome !== "feature_disabled") fail();
  const started = await startAutonomousSourcingPersonaCycle(
    dependencies,
    command,
    { rolePersonasEnabled: true },
  );
  if (started.outcome !== "opened") fail();
  const replayed = await startAutonomousSourcingPersonaCycle(
    dependencies,
    command,
    { rolePersonasEnabled: true },
  );
  const second = await startAutonomousSourcingPersonaCycle(
    dependencies,
    { ...command, requestKey: input.secondRequestKey },
    { rolePersonasEnabled: true },
  );
  if (
    replayed.outcome !== "replayed" ||
    replayed.cycleId !== started.cycleId ||
    second.outcome !== "cycle_active"
  ) {
    fail();
  }
  const queued = await owner.query<{
    readonly brief_id: string;
    readonly persona_mode: string;
    readonly status: string;
  }>(
    `select status, persona_mode, brief_id::text as brief_id
     from app.autonomous_sourcing_cycles where id = $1::uuid`,
    [started.cycleId],
  );
  if (
    queued.rows[0]?.status !== "queued" ||
    queued.rows[0].persona_mode !== "role_personas" ||
    queued.rows[0].brief_id !== snapshot.briefId
  ) {
    fail();
  }

  // The real dispatcher publishes the round's own event on identifiers alone.
  const publisher = new RecordingEventPublisher();
  const dispatched = await new InngestTestEngine({
    function: createOutboxDispatcher(
      new Inngest({ id: "local-persona-round-dispatch", isDev: true }),
      worker,
      { claimToken: randomUUID, now: () => new Date(), publisher },
    ),
  }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
  const publication = publisher.published.find(
    (event) =>
      typeof event.envelope === "object" &&
      event.envelope !== null &&
      "recordId" in event.envelope &&
      event.envelope.recordId === started.cycleId,
  );
  if (
    dispatched.error !== undefined ||
    publication === undefined ||
    publication.eventName !==
      "provena/autonomous-sourcing-persona-cycle.requested.v1"
  ) {
    fail();
  }

  // The fit judge's prompt is seeded inactive and a round without an active one ends before it
  // spends, so the run activates it and the cleanup puts it back.
  prompts.fit = await activatePrompt(owner, seededFitJudgePromptId);
  // The willingness prompt is seeded inactive too, and a round without an active one writes a skipped
  // read for each result instead of reading it, so the run activates it and the cleanup puts it back.
  prompts.move = await activatePrompt(owner, seededMoveReadPromptId);
  await insertMarketCompany(owner, input);

  const lookup = new FakeExaCompanySearch();
  const people = new FakeExaPeopleSearch({
    kind: "ok",
    rows: Array.from({ length: personCount }, (_, index) =>
      person(index + 1, input.providerCompanyId),
    ),
  });
  const fit = scriptedFitJudge();
  const move = scriptedMoveReader();
  const round = createRunAutonomousSourcingPersonaCycle(
    new Inngest({ id: "local-persona-round-worker", isDev: true }),
    worker,
    lookup,
    people,
    new FakeCompanyGrowth(),
    true,
    fit.judge,
    move.reader,
    worker,
  );
  const event = {
    data: publication.envelope,
    name: "provena/autonomous-sourcing-persona-cycle.requested.v1",
  };
  const ran = await new InngestTestEngine({
    function: round,
    // The engine does not resolve a sleep on its own, so the sleeps a round could reach are mocked.
    steps: Array.from({ length: 32 }, (_, index) => ({
      handler: () => undefined,
      id: `wait-for-persona-writing-${String(index)}`,
    })),
  }).execute({ events: [event] });
  if (ran.error !== undefined) fail();
  // A round whose writer was not asked for polls nothing, and no company text was sent anywhere.
  if (lookup.requests.length !== 0 || people.requests.length < 1) fail();

  const state = await owner.query<{
    readonly batch_cost: string;
    readonly cost: string;
    readonly move_cost: string;
    readonly drawn: boolean;
    readonly hidden: number;
    readonly job_status: string;
    readonly judged_count: number;
    readonly queued: number;
    readonly queued_count: number;
    readonly results: number;
    readonly sampled: number;
    readonly searches_cost: string;
    readonly status: string;
    readonly stop_reason: string | null;
    readonly summary: Record<string, unknown>;
    readonly unlinked: number;
    readonly waiting: number;
  }>(
    `select cycle_row.status, cycle_row.stop_reason, cycle_row.cost_micro_usd::text as cost,
       cycle_row.judged_count, cycle_row.queued_count,
       cycle_row.reject_sample_drawn_at is not null as drawn,
       job_row.status::text as job_status, job_row.output_summary_json as summary,
       (select coalesce(pg_catalog.sum(search_row.cost_micro_usd), 0)::text
         from app.autonomous_sourcing_persona_searches as search_row
         where search_row.cycle_id = cycle_row.id) as searches_cost,
       (select coalesce(pg_catalog.sum(batch_row.cost_micro_usd), 0)::text
         from app.autonomous_sourcing_judgement_batches as batch_row
         where batch_row.cycle_id = cycle_row.id) as batch_cost,
       (select coalesce(pg_catalog.sum(read_row.cost_micro_usd), 0)::text
         from app.autonomous_sourcing_move_reads as read_row
         where read_row.cycle_id = cycle_row.id) as move_cost,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_results as result_row
         where result_row.role_id = cycle_row.role_id
           and result_row.persona_search_id is not null
           and result_row.role_persona_version_id = $2::uuid) as results,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_results as result_row
         where result_row.role_id = cycle_row.role_id and result_row.status = 'queued') as queued,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_results as result_row
         where result_row.role_id = cycle_row.role_id and result_row.status = 'hidden') as hidden,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_results as result_row
         where result_row.role_id = cycle_row.role_id and result_row.status = 'awaiting_judgement') as waiting,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_results as result_row
         where result_row.role_id = cycle_row.role_id and result_row.reject_sample) as sampled,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_results as result_row
         where result_row.role_id = cycle_row.role_id and result_row.persona_search_id is null) as unlinked
     from app.autonomous_sourcing_cycles as cycle_row
     join app.job_runs as job_row on job_row.id = cycle_row.job_run_id
     where cycle_row.id = $1::uuid`,
    [started.cycleId, input.personaVersionId],
  );
  const row = state.rows[0];
  // Five people were found; the fit judge judged each one: person 1 strong, 2 a maybe, 3 a no, and 4
  // and 5 strong after a repair turn and a second attempt. Strong and maybe are queued for review,
  // the no is hidden and is the one result the reject sample draws.
  if (
    row?.status !== "completed" ||
    row.stop_reason !== null ||
    row.job_status !== "succeeded" ||
    row.results !== personCount ||
    row.unlinked !== 0 ||
    row.waiting !== 0 ||
    row.queued !== 4 ||
    row.hidden !== 1 ||
    row.judged_count !== personCount ||
    row.queued_count !== 4 ||
    !row.drawn ||
    row.sampled !== 1 ||
    BigInt(row.cost) !==
      BigInt(row.searches_cost) +
        BigInt(row.batch_cost) +
        BigInt(row.move_cost) ||
    typeof row.summary.searchesSent !== "number" ||
    row.summary.searchesSent < 1 ||
    row.summary.stored !== row.results ||
    row.summary.stopReason !== null ||
    typeof row.summary.pins !== "object"
  ) {
    fail();
  }

  // One call a profile, except the repaired one (two turns) and the protected one (two attempts).
  const fitCalls = [...fit.calls.entries()].sort(([a], [b]) => a - b);
  if (
    fitCalls.length !== personCount ||
    JSON.stringify(fitCalls) !==
      JSON.stringify([
        [1, 1],
        [2, 1],
        [3, 1],
        [4, 2],
        [5, 2],
      ]) ||
    fit.repairs.get(4) !== 1 ||
    fit.repairs.size !== 1
  ) {
    fail();
  }

  // The Role has no lessons version yet, so the examples door answered every call with none: the
  // judge was asked without examples and each call's AI run lists no example decision. The key is
  // there on every run, which only the door writes.
  const exampleRuns = await owner.query<{
    readonly listed_empty: number;
    readonly runs: number;
  }>(
    `select pg_catalog.count(*)::integer as runs,
       (pg_catalog.count(*) filter (where ai_row.input_manifest_json -> 'exampleDecisionIds' = '[]'::jsonb))::integer
         as listed_empty
     from app.ai_runs as ai_row
     where ai_row.capability = 'autonomous_sourcing_fit_judge'
       and ai_row.input_manifest_json ->> 'cycleId' = $1::text`,
    [started.cycleId],
  );
  if (
    fit.exampleCounts.length === 0 ||
    fit.exampleCounts.some((count) => count !== 0) ||
    exampleRuns.rows[0]?.runs !== fit.exampleCounts.length ||
    exampleRuns.rows[0].listed_empty !== exampleRuns.rows[0].runs
  ) {
    fail();
  }

  // Every judgement is a fit row of projection version 2 under the pinned brief and persona, holds
  // no profile text of its own beyond the quotes, and the protected attempt left an invalid row.
  const judgements = await owner.query<{
    readonly fit_rows: number;
    readonly invalid_rows: number;
    readonly pinned_brief: number;
    readonly pinned_persona: number;
    readonly projection_two: number;
    readonly protected_rows: number;
    readonly repaired: number;
  }>(
    `select
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_judgements as judgement_row
         where judgement_row.cycle_id = $1::uuid and judgement_row.fit_schema_version = 1
           and judgement_row.status = 'judged') as fit_rows,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_judgements as judgement_row
         where judgement_row.cycle_id = $1::uuid and judgement_row.status = 'invalid') as invalid_rows,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_judgements as judgement_row
         where judgement_row.cycle_id = $1::uuid and judgement_row.status = 'judged'
           and judgement_row.brief_id = $2::uuid) as pinned_brief,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_judgements as judgement_row
         where judgement_row.cycle_id = $1::uuid and judgement_row.status = 'judged'
           and judgement_row.role_persona_version_id = $3::uuid) as pinned_persona,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_judgements as judgement_row
         where judgement_row.cycle_id = $1::uuid and judgement_row.status = 'judged'
           and judgement_row.projection_version = 2) as projection_two,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_judgements as judgement_row
         where judgement_row.cycle_id = $1::uuid and judgement_row.status = 'invalid'
           and judgement_row.invalid_reason = 'protected_attribute') as protected_rows,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_judgements as judgement_row
         where judgement_row.cycle_id = $1::uuid and judgement_row.status = 'judged'
           and judgement_row.fit_turns = 2) as repaired`,
    [started.cycleId, snapshot.briefId, input.personaVersionId],
  );
  const fitState = judgements.rows[0];
  if (
    fitState?.fit_rows !== personCount ||
    fitState.invalid_rows !== 1 ||
    fitState.protected_rows !== 1 ||
    fitState.pinned_brief !== personCount ||
    fitState.pinned_persona !== personCount ||
    fitState.projection_two !== personCount ||
    fitState.repaired !== 1
  ) {
    fail();
  }

  // The willingness read ran after the fit stage closed, on the facts alone: all five people work at
  // the tracked employer, so every one has facts beyond tenure and the reader was asked five times,
  // for the three queued results, the maybe and the one rejection the sample draws. The second
  // answer cited only a fact it was not given, so that read is invalid and the other four are
  // scored. Nothing the model was sent holds a name, a link or a verdict, and a read changed no
  // judgement and no result.
  const reads = await owner.query<{
    readonly closed: boolean;
    readonly invalid: number;
    readonly not_enough: number;
    readonly rejection_read: number;
    readonly scored: number;
    readonly skipped: number;
    readonly stale_fit: number;
    readonly total: number;
  }>(
    `select
       (select cycle_row.move_reads_closed_at is not null
          from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id = $1::uuid) as closed,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_move_reads as read_row
         where read_row.cycle_id = $1::uuid) as total,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_move_reads as read_row
         where read_row.cycle_id = $1::uuid and read_row.status = 'scored'
           and read_row.band = 'medium' and read_row.score = 64) as scored,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_move_reads as read_row
         where read_row.cycle_id = $1::uuid and read_row.status = 'invalid'
           and read_row.invalid_reason = 'no_valid_factor') as invalid,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_move_reads as read_row
         where read_row.cycle_id = $1::uuid and read_row.status = 'not_enough_data') as not_enough,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_move_reads as read_row
         where read_row.cycle_id = $1::uuid and read_row.status = 'skipped') as skipped,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_move_reads as read_row
         join app.autonomous_sourcing_results as result_row on result_row.id = read_row.result_id
         where read_row.cycle_id = $1::uuid and result_row.reject_sample) as rejection_read,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_move_reads as read_row
         join app.autonomous_sourcing_judgements as judgement_row on judgement_row.id = read_row.judgement_id
         where read_row.cycle_id = $1::uuid
           and (judgement_row.status <> 'judged' or judgement_row.fit_schema_version is distinct from 1))
         as stale_fit`,
    [started.cycleId],
  );
  const willingness = reads.rows[0];
  const inputText = move.inputs.join("");
  if (
    willingness?.closed !== true ||
    willingness.total !== personCount ||
    willingness.scored !== personCount - 1 ||
    willingness.invalid !== 1 ||
    willingness.not_enough !== 0 ||
    willingness.skipped !== 0 ||
    willingness.rejection_read !== 1 ||
    willingness.stale_fit !== 0 ||
    move.inputs.length !== personCount ||
    /Synthetic|linkedin|strong|maybe|verdict|reason/iu.test(inputText) ||
    !move.inputs.every(
      (text) =>
        /"vesting_estimate"/u.test(text) && /"company_event"/u.test(text),
    )
  ) {
    fail();
  }

  // The persona's verdict counters belong to a later ticket's attribution, so judging leaves them at
  // zero while the search the persona ran has counted what it found.
  const counters = await owner.query<{
    readonly decided: number;
    readonly found: number;
  }>(
    `select (persona_row.strong_count + persona_row.maybe_count + persona_row.no_count
         + persona_row.approved_count + persona_row.rejected_count)::integer as decided,
       persona_row.found_count as found
     from app.autonomous_sourcing_role_personas as persona_row
     where persona_row.id = $1::uuid`,
    [input.personaId],
  );
  if (counters.rows[0]?.decided !== 0 || (counters.rows[0].found ?? 0) < 1) {
    fail();
  }

  // The same event again ends at its first claim: the round is over, nothing is sent twice.
  const again = await new InngestTestEngine({ function: round }).execute({
    events: [event],
  });
  if (
    again.error !== undefined ||
    people.requests.length !== (await sentCount(owner, started.cycleId))
  ) {
    fail();
  }

  // The web reads the round's panel in one shape.
  const panel = await loadAutonomousSourcingCyclePanel(
    web,
    { actorAuthUserId: input.authUserId, actorMemberId: input.memberId },
    input.roleId,
  );
  if (
    panel.outcome !== "loaded" ||
    panel.panel === null ||
    panel.panel.cycleId !== started.cycleId ||
    panel.panel.status !== "completed" ||
    panel.panel.counts.mode !== "role_personas" ||
    panel.panel.counts.stored !== row.results ||
    panel.panel.pins.briefId !== snapshot.briefId
  ) {
    fail();
  }
}

async function sentCount(owner: Client, cycleId: string): Promise<number> {
  const sent = await owner.query<{ readonly sent: number }>(
    `select pg_catalog.count(*)::integer as sent
     from app.autonomous_sourcing_persona_searches
     where cycle_id = $1::uuid and status in ('persisted', 'failed', 'ambiguous')`,
    [cycleId],
  );
  return sent.rows[0]?.sent ?? -1;
}

/**
 * Removes the fixture's rows, the people the round stored, the shared Exa connection and gate the
 * search step created (other checks require them absent), and the stage facts the fixture wrote.
 * Foreign keys and the immutable triggers are off for the delete, so the order does not matter.
 */
async function removeFixture(
  owner: Client,
  input: RoundFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    const tables = await owner.query<{ readonly table_name: string }>(
      `select table_name from information_schema.columns
       where table_schema = 'app' and column_name = 'role_id' and table_name <> 'roles'`,
    );
    const cycles = await owner.query<{ readonly id: string }>(
      "select id::text as id from app.autonomous_sourcing_cycles where role_id = $1::uuid",
      [input.roleId],
    );
    // The first claim queues a target list build when the Role Brain's inputs changed, with its own
    // job run and outbox event.
    const builds = await owner.query<{ readonly id: string }>(
      `select id::text as id from app.autonomous_sourcing_target_list_builds
       where role_id = $1::uuid`,
      [input.roleId],
    );
    const cycleIds = [
      ...cycles.rows.map((cycle) => cycle.id),
      ...builds.rows.map((build) => build.id),
    ];
    const people = await owner.query<{ readonly person_id: string }>(
      "select person_id::text as person_id from app.autonomous_sourcing_results where role_id = $1::uuid",
      [input.roleId],
    );
    const personIds = people.rows.map((person) => person.person_id);
    await owner.query(
      "delete from app.person_profile_snapshots where person_id = any($1::uuid[])",
      [personIds],
    );
    await owner.query(
      "delete from app.person_identifiers where person_id = any($1::uuid[])",
      [personIds],
    );
    await owner.query("delete from app.people where id = any($1::uuid[])", [
      personIds,
    ]);
    await owner.query(
      `delete from app.job_runs where subject_id = any($1::uuid[])
         or id in (select job_run_id from app.autonomous_sourcing_persona_runs
           where role_id = $2::uuid and job_run_id is not null)`,
      [cycleIds, input.roleId],
    );
    await owner.query(
      "delete from app.outbox_events where aggregate_id = any($1::uuid[])",
      [cycleIds],
    );
    await owner.query(
      `delete from app.audit_events where resource_id = any($1::uuid[])
         or correlation_id = $2::uuid`,
      [cycleIds, input.correlationId],
    );
    await owner.query(
      `delete from app.role_brain_items where role_brain_version_id in
         (select id from app.role_brain_versions where role_brain_id = $1::uuid)`,
      [input.brainId],
    );
    await owner.query(
      "delete from app.role_brain_versions where role_brain_id = $1::uuid",
      [input.brainId],
    );
    for (const { table_name: tableName } of tables.rows) {
      await owner.query(
        `delete from app.${quoted(tableName)} where role_id = $1::uuid`,
        [input.roleId],
      );
    }
    await owner.query("delete from app.ai_runs where id = $1::uuid", [
      input.aiRunId,
    ]);
    await owner.query(
      "delete from app.autonomous_sourcing_company_stages where provider_company_id = $1::text",
      [input.providerCompanyId],
    );
    await owner.query(
      `delete from app.market_signals where market_company_id in
         (select id from app.market_companies where exa_company_id = $1::text)`,
      [input.providerCompanyId],
    );
    await owner.query(
      "delete from app.market_companies where exa_company_id = $1::text",
      [input.providerCompanyId],
    );
    await owner.query(
      `delete from app.provider_connections
       where provider = 'exa' and scope_type = 'global' and scope_key = 'global'`,
    );
    await owner.query("delete from app.exa_rate_gate where singleton");
    await owner.query("delete from app.roles where id = $1::uuid", [
      input.roleId,
    ]);
    await owner.query(
      "delete from app.client_company_stages where company_id = $1::uuid",
      [input.companyId],
    );
    await owner.query(
      `delete from app.company_brain_versions where company_brain_id = $1::uuid`,
      [input.companyBrainId],
    );
    await owner.query("delete from app.company_brains where id = $1::uuid", [
      input.companyBrainId,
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

/**
 * Runs a role_personas round from its start command to stored results awaiting judgement: the
 * command pins the brief, the dispatcher publishes the round's event, the round function runs every
 * stage against the real doors with fake providers, and the web reads the panel. Nothing here calls
 * a provider.
 */
export async function verifyAutonomousSourcingPersonaCycleIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const input = fixture();
  const owner = new Client({
    application_name: "provena_persona_round_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let web: Database | undefined;
  let worker: Database | undefined;
  let connected = false;
  let inserted = false;
  let failed = false;
  const prompts = { fit: false, move: false };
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
    inserted = true;
    await insertFixture(owner, input);
    stage = "exercise";
    await exercise(owner, web, worker, input, prompts);
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (worker !== undefined) await worker.close().catch(cleanupFailed);
    if (web !== undefined) await web.close().catch(cleanupFailed);
    if (connected && inserted) {
      await removeFixture(owner, input).catch(cleanupFailed);
    }
    if (connected && prompts.fit) {
      await deactivatePrompt(owner, seededFitJudgePromptId).catch(
        cleanupFailed,
      );
    }
    if (connected && prompts.move) {
      await deactivatePrompt(owner, seededMoveReadPromptId).catch(
        cleanupFailed,
      );
    }
    if (connected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) fail();
}
