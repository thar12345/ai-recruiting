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
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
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
  settleSourcingChatTurnFailure,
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

function database(): SourcingChatTurnPort {
  return {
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

function workflow(
  db: SourcingChatTurnPort,
  scenario: SourcingChatFakeScenario,
) {
  const agent = new FakeSourcingChatAgent(scenario);
  const fn = createRespondSourcingChat(
    new Inngest({ id: "respond-sourcing-chat-test", isDev: true }),
    db,
    agent,
    {
      companyFacts: null,
      explore: unavailableSourcingExploreValues,
      findCompanies: unavailableSourcingFindCompanies,
      preview: unavailableSourcingPeoplePreview,
      resolve: unavailableSourcingResolve,
    },
  );
  return { agent, engine: new InngestTestEngine({ function: fn }) };
}

let db: SourcingChatTurnPort;

beforeEach(() => {
  db = database();
  logged.length = 0;
});

describe("respond-sourcing-chat-v1", () => {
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
        // S1 (PRO-300): the spec schema is now a union of the legacy and
        // checklist shapes, so a spec matching neither reports one
        // `invalid_union` issue at the root rather than the legacy shape's
        // own flattened issue.
        issues: [{ code: "invalid_union", path: "(root)" }],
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
      tool_call_count: 0,
      turn_id: ids.turn,
    });
    assertNoPersonalData("sourcing chat failure log", logged);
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
      tool_call_count: 0,
      turn_id: ids.turn,
    });
  });

  it("throws after recording a retryable failure so onFailure dead-letters it", async () => {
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
    // A retryable failure is not terminal -- the failure log line is for
    // `onFailure`'s own dead-lettering path once retries are exhausted, not
    // this one.
    expect(logged).toEqual([]);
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

  it("throws on a busy claim so onFailure recovers it without reaching the agent", async () => {
    vi.mocked(db.claimSourcingChatTurn).mockResolvedValue({
      outcome: "busy",
      retryAt: "2026-09-18T00:03:00.000Z",
    });
    const { agent, engine } = workflow(db, "canned");
    const result = await engine.execute({ events: [event()] });

    expect(result.error).toBeDefined();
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

  it("waits out an abandoned final claim before terminalizing retries exhausted", async () => {
    const retryAt = "2026-09-18T00:03:00.000Z";
    const deadLetter = vi
      .fn()
      .mockResolvedValueOnce({ outcome: "busy", retryAt })
      .mockResolvedValueOnce({ outcome: "dead_lettered" });
    const sleepUntil = vi.fn().mockResolvedValue(undefined);

    await expect(
      settleSourcingChatTurnFailure(deadLetter, sleepUntil),
    ).resolves.toStrictEqual({ outcome: "dead_lettered" });
    expect(deadLetter).toHaveBeenCalledTimes(2);
    expect(sleepUntil).toHaveBeenCalledExactlyOnceWith(
      new Date("2026-09-18T00:03:01.000Z"),
      0,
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
