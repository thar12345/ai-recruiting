// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const logged: { fields: unknown; message: string }[] = [];

vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn((fields: unknown, message: string) => {
      logged.push({ fields, message });
    }),
    warn: vi.fn(),
  },
}));

import {
  unavailableSourcingCompanyLookup,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  type SourcingChatAgentPort,
  type SourcingChatExaAdmission,
  type SourcingChatTurnEnvelopeStore,
  type SourcingChatTurnPort,
} from "@provena/application";
import {
  assertNoPersonalData,
  FakeSourcingChatAgent,
  type SourcingChatFakeScenario,
} from "@provena/testkit";

import {
  createRespondSourcingChat,
  deadLetterSourcingChatTurn,
} from "./respond-sourcing-chat";

const ids = {
  aiRun: "00000000-0000-4000-8000-000000000701",
  claim: "00000000-0000-4000-8000-000000000711",
  company: "00000000-0000-4000-8000-000000000703",
  correlation: "00000000-0000-4000-8000-000000000704",
  job: "00000000-0000-4000-8000-000000000706",
  outbox: "00000000-0000-4000-8000-000000000707",
  role: "00000000-0000-4000-8000-000000000709",
  strategy: "00000000-0000-4000-8000-000000000712",
  turn: "00000000-0000-4000-8000-000000000705",
  version: "00000000-0000-4000-8000-000000000710",
} as const;

type Database = SourcingChatTurnPort &
  SourcingChatTurnEnvelopeStore &
  SourcingChatExaAdmission;

function database(): Database {
  const base: SourcingChatTurnPort = {
    admitSourcingChatLookup: vi.fn(),
    claimSourcingChatTurn: vi.fn().mockResolvedValue({
      claim: {
        aiRunId: ids.aiRun,
        baseSpec: null,
        baseVersionId: null,
        claimToken: ids.claim,
        companyId: ids.company,
        companyName: "Warp",
        jobId: ids.job,
        memberMessage: "Find founding account executives",
        model: "gpt-5.6-luna",
        outputSchema: {},
        promptTemplate: "This prompt is a placeholder.",
        promptVersionId: "00000000-0000-4000-8000-000000000708",
        recentTurns: [],
        roleId: ids.role,
        roleTitle: "Founding Account Executive",
        schemaVersion: 2,
        sources: [],
        strategyId: null,
        turnId: ids.turn,
      },
      outcome: "claimed",
    }),
    completeSourcingChatTurn: vi.fn().mockResolvedValue({
      outcome: "completed",
      resultVersionId: ids.version,
      strategyId: ids.strategy,
      turnId: ids.turn,
      versionNumber: 1,
    }),
    deadLetterSourcingChatTurn: vi
      .fn()
      .mockResolvedValue({ outcome: "dead_lettered" }),
    failSourcingChatTurn: vi.fn().mockResolvedValue({ outcome: "failed" }),
    recordSourcingChatTurnProgress: vi.fn(),
    requestSourcingChatTurn: vi.fn(),
    stopSourcingChatTurn: vi.fn(),
  };
  return {
    ...base,
    admitExaCompanyLookup: vi.fn(),
    claimSourcingChatTurnV2: vi.fn(async (jobId: string) => {
      const claim = await base.claimSourcingChatTurn(jobId);
      return {
        claim,
        thread:
          claim.outcome === "claimed"
            ? {
                jobDescriptionText: null,
                locked: false,
                newestRunSource: null,
                promptText: null,
                queryPlan: null,
              }
            : null,
      };
    }),
    completeSourcingChatTurnEnvelope: vi.fn(),
    recordExaCompanyLookupCooldown: vi.fn(),
    recordSourcingChatTurnSpend: vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" }),
    recordSourcingSystemTurn: vi.fn(),
  };
}

function event() {
  return {
    data: {
      candidacyId: null,
      causationId: null,
      companyId: ids.company,
      correlationId: ids.correlation,
      outboxEventId: ids.outbox,
      recordId: ids.job,
      roleId: ids.role,
      schemaVersion: 1,
    },
    name: "provena/sourcing-chat.turn.requested.v1",
  };
}

function workflow(db: Database, scenario: SourcingChatFakeScenario) {
  const agent = new FakeSourcingChatAgent(scenario);
  const fn = createRespondSourcingChat(
    new Inngest({ id: "respond-sourcing-chat-test", isDev: true }),
    db,
    agent,
    {
      companyFacts: null,
      companyLookup: unavailableSourcingCompanyLookup,
      explore: unavailableSourcingExploreValues,
      findCompanies: unavailableSourcingFindCompanies,
      preview: unavailableSourcingPeoplePreview,
      resolve: unavailableSourcingResolve,
    },
  );
  return { agent, engine: new InngestTestEngine({ function: fn }) };
}

let db: Database;

beforeEach(() => {
  db = database();
  logged.length = 0;
});

describe("respond-sourcing-chat-v1", () => {
  it("allows two fenced retries before the failure handler runs", () => {
    const fn = createRespondSourcingChat(
      new Inngest({ id: "respond-sourcing-chat-test", isDev: true }),
      db,
      new FakeSourcingChatAgent("canned"),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
    );

    expect(fn.opts.retries).toBe(2);
  });

  it("serializes by job, so turns on different threads of one Role run together", () => {
    const fn = createRespondSourcingChat(
      new Inngest({ id: "respond-sourcing-chat-test", isDev: true }),
      db,
      new FakeSourcingChatAgent("canned"),
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
    );

    expect(fn.opts.concurrency).toEqual([
      { limit: 4 },
      { key: "event.data.recordId", limit: 1 },
    ]);
  });

  it("persists a canned fake-backed answer and returns no message text", async () => {
    const { agent, engine } = workflow(db, "canned");
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      outcome: "completed",
      resultVersionId: ids.version,
      strategyId: ids.strategy,
      versionNumber: 1,
    });
    expect(db.failSourcingChatTurn).not.toHaveBeenCalled();
    expect(agent.requests).toHaveLength(1);

    // Inngest persists step outputs; the attempt's result names identifiers
    // and counts, never a word of the message or the reply.
    const serialized = JSON.stringify(result.result);
    expect(serialized).not.toContain("Find founding account executives");
    expect(serialized).not.toContain("placeholder agent");
    expect(logged).toEqual([]);
  });

  it("reports an unchanged spec without treating it as a failure", async () => {
    vi.mocked(db.completeSourcingChatTurn).mockResolvedValue({
      outcome: "unchanged",
      resultVersionId: null,
      strategyId: ids.strategy,
      turnId: ids.turn,
      versionNumber: 1,
    });
    const { engine } = workflow(db, "canned");
    const result = await engine.execute({ events: [event()] });

    expect(result.result).toMatchObject({ outcome: "unchanged" });
  });

  it("fails terminally when the agent's output does not parse", async () => {
    const { engine } = workflow(db, "schema_violation");
    const result = await engine.execute({ events: [event()] });

    expect(result.result).toMatchObject({ outcome: "failed" });
    expect(db.failSourcingChatTurn).toHaveBeenCalledWith({
      aiRunId: ids.aiRun,
      claimToken: ids.claim,
      errorCode: "sourcing_chat_output_invalid",
      errorDetail: {
        // S7 (PRO-306): a spec that does not claim to be a checklist is
        // judged by the legacy branch, so its own issue is named rather than
        // one `invalid_union` at the root.
        issues: [{ code: "invalid_value", path: "sort" }],
        reason: "spec_schema_invalid",
      },
      jobId: ids.job,
      output: {
        assumptions: [],
        reply: "A fake agent answered this turn.",
        spec: { filters: [], ranking: [], sort: "not_a_real_sort" },
      },
      retryable: false,
    });
    expect(db.completeSourcingChatTurn).not.toHaveBeenCalled();

    // One content-free structured log line names the closed error code and
    // reason, the identifiers and counts -- never the reply, the spec or the
    // Member's message.
    expect(logged).toHaveLength(1);
    expect(logged[0]?.message).toBe("sourcing_chat_turn_failed");
    expect(logged[0]?.fields).toEqual({
      correlation_id: ids.correlation,
      elapsed_ms: expect.any(Number),
      error_code: "sourcing_chat_output_invalid",
      job_id: ids.job,
      reason: "spec_schema_invalid",
      repair_rounds: 0,
      tool_call_count: 0,
      turn_id: ids.turn,
    });
    assertNoPersonalData("sourcing chat failure log", logged);
  });

  it("ends quietly, without retrying or running the agent, when the turn was stopped before it was claimed", async () => {
    vi.mocked(db.claimSourcingChatTurn).mockResolvedValue({ outcome: "stale" });
    const { agent, engine } = workflow(db, "canned");
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "stale" });
    expect(agent.requests).toHaveLength(0);
    expect(db.completeSourcingChatTurn).not.toHaveBeenCalled();
    expect(db.failSourcingChatTurn).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
  });

  it("ends quietly when the turn is stopped while the agent answers", async () => {
    vi.mocked(db.completeSourcingChatTurn).mockResolvedValue({
      outcome: "stale",
    });
    const { engine } = workflow(db, "canned");
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "stale" });
    expect(db.failSourcingChatTurn).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
  });

  it("neither retries nor logs a failure when the agent fails after the stop", async () => {
    vi.mocked(db.failSourcingChatTurn).mockResolvedValue({ outcome: "stale" });
    const { engine } = workflow(db, {
      errorCode: "provider_timeout",
      kind: "failure",
      retryable: true,
    });
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "stale" });
    expect(logged).toEqual([]);
  });

  it("records a terminal provider failure with no retries left to spend", async () => {
    const { engine } = workflow(db, {
      errorCode: "provider_credits_exhausted",
      kind: "failure",
      retryable: false,
    });
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({ outcome: "failed" });
    expect(db.failSourcingChatTurn).toHaveBeenCalledWith({
      aiRunId: ids.aiRun,
      claimToken: ids.claim,
      errorCode: "provider_credits_exhausted",
      errorDetail: null,
      jobId: ids.job,
      output: null,
      retryable: false,
    });
    expect(logged).toHaveLength(1);
    expect(logged[0]?.fields).toEqual({
      correlation_id: ids.correlation,
      elapsed_ms: expect.any(Number),
      error_code: "provider_credits_exhausted",
      job_id: ids.job,
      reason: null,
      repair_rounds: 0,
      tool_call_count: 0,
      turn_id: ids.turn,
    });
  });

  it("records and logs a retryable failure before scheduling another attempt", async () => {
    const { engine } = workflow(db, {
      errorCode: "provider_timeout",
      kind: "failure",
      retryable: true,
    });
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeDefined();
    expect(db.failSourcingChatTurn).toHaveBeenCalledWith({
      aiRunId: ids.aiRun,
      claimToken: ids.claim,
      errorCode: "provider_timeout",
      errorDetail: null,
      jobId: ids.job,
      output: null,
      retryable: true,
    });
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      message: "sourcing_chat_turn_retrying",
      fields: {
        correlation_id: ids.correlation,
        error_code: "provider_timeout",
        job_id: ids.job,
        tool_call_count: 0,
        turn_id: ids.turn,
      },
    });
    assertNoPersonalData("sourcing chat retry log", logged);
  });

  it("answers the same turn on the next attempt after a timeout", async () => {
    const canned = new FakeSourcingChatAgent("canned");
    let attempts = 0;
    const agent: SourcingChatAgentPort = {
      respond: async (request) => {
        attempts += 1;
        return attempts === 1
          ? {
              errorCode: "provider_timeout",
              outcome: "failed",
              retryable: true,
            }
          : canned.respond(request);
      },
    };
    const fn = createRespondSourcingChat(
      new Inngest({ id: "respond-sourcing-chat-retry-test", isDev: true }),
      db,
      agent,
      {
        companyFacts: null,
        companyLookup: unavailableSourcingCompanyLookup,
        explore: unavailableSourcingExploreValues,
        findCompanies: unavailableSourcingFindCompanies,
        preview: unavailableSourcingPeoplePreview,
        resolve: unavailableSourcingResolve,
      },
    );

    const first = await new InngestTestEngine({ function: fn }).executeStep(
      "respond-and-persist-sourcing-turn",
      { events: [event()] },
    );
    expect(first.step.error).toMatchObject({
      message: "sourcing_chat_turn_retryable",
    });

    const second = await new InngestTestEngine({ function: fn }).execute({
      events: [event()],
    });
    expect(second.error).toBeUndefined();
    expect(second.result).toMatchObject({ outcome: "completed" });
    expect(db.claimSourcingChatTurn).toHaveBeenCalledTimes(2);
    expect(db.failSourcingChatTurn).toHaveBeenCalledTimes(1);
    expect(db.completeSourcingChatTurn).toHaveBeenCalledTimes(1);
    expect(db.deadLetterSourcingChatTurn).not.toHaveBeenCalled();
  });

  it.each([["already_completed"], ["not_found"], ["stale"]] as const)(
    "returns %s without reaching the agent",
    async (outcome) => {
      vi.mocked(db.claimSourcingChatTurn).mockResolvedValue({ outcome });
      const { agent, engine } = workflow(db, "canned");
      const result = await engine.execute({ events: [event()] });

      expect(result.result).toMatchObject({ outcome });
      expect(agent.requests).toHaveLength(0);
      expect(db.completeSourcingChatTurn).not.toHaveBeenCalled();
    },
  );

  it("retries a busy claim after its lease without reaching the agent", async () => {
    vi.mocked(db.claimSourcingChatTurn).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-09-18T00:03:00.000Z",
    });
    const { agent, engine } = workflow(db, "canned");
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toMatchObject({
      message: "sourcing_chat_turn_busy",
      name: "RetryAfterError",
    });
    expect(agent.requests).toHaveLength(0);
    expect(db.completeSourcingChatTurn).not.toHaveBeenCalled();
    expect(db.failSourcingChatTurn).not.toHaveBeenCalled();
  });

  it("dead-letters the turn when the retry budget is spent", async () => {
    const result = await deadLetterSourcingChatTurn(db, event().data);

    expect(result).toStrictEqual({ outcome: "dead_lettered" });
    expect(db.deadLetterSourcingChatTurn).toHaveBeenCalledWith(ids.job);
  });

  it("accepts the database fence when a recovered claimant outlives the failed delivery", async () => {
    vi.mocked(db.deadLetterSourcingChatTurn).mockResolvedValue({
      outcome: "replayed",
    });

    const result = await deadLetterSourcingChatTurn(db, event().data);

    expect(result).toStrictEqual({ outcome: "replayed" });
    expect(db.deadLetterSourcingChatTurn).toHaveBeenCalledWith(ids.job);
  });

  it("leaves a live claim to its owner after another delivery exhausts retries", async () => {
    const retryAt = "2026-09-18T00:03:00.000Z";
    vi.mocked(db.deadLetterSourcingChatTurn).mockResolvedValue({
      outcome: "busy",
      retryAt,
    });

    await expect(
      deadLetterSourcingChatTurn(db, event().data),
    ).resolves.toStrictEqual({ outcome: "busy", retryAt });
    expect(db.deadLetterSourcingChatTurn).toHaveBeenCalledExactlyOnceWith(
      ids.job,
    );
  });

  it("dead-letters nothing when the original envelope no longer parses", async () => {
    const result = await deadLetterSourcingChatTurn(db, {
      recordId: "not-a-uuid",
    });

    expect(result).toStrictEqual({ outcome: "not_found" });
    expect(db.deadLetterSourcingChatTurn).not.toHaveBeenCalled();
  });
});
