import { describe, expect, it, vi } from "vitest";

import {
  createSourcingChatToolExecutor,
  type SourcingChatToolCall,
  type SourcingChatToolExecutorPort,
} from "../src/sourcing-chat-tools.ts";
import type { SourcingResolvePort } from "../src/sourcing-resolve-port.ts";

const claim = Object.freeze({
  claimToken: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  jobId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});

const clock = Object.freeze({
  now: () => new Date("2026-09-19T00:00:00.000Z"),
});

function call(kind: string, queries: readonly string[]): SourcingChatToolCall {
  return Object.freeze({
    callId: `call-${kind}-${queries.join("-")}`,
    rawArguments: JSON.stringify({ kind, queries }),
  });
}

function admittingPort(
  overrides: Partial<SourcingChatToolExecutorPort> = {},
): SourcingChatToolExecutorPort {
  return Object.freeze({
    admitSourcingChatLookup: vi.fn().mockResolvedValue({ outcome: "admitted" }),
    recordSourcingChatTurnProgress: vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" }),
    ...overrides,
  });
}

function resolvingPort(
  overrides: Partial<SourcingResolvePort> = {},
): SourcingResolvePort {
  return Object.freeze({
    resolveCompanies: vi.fn().mockResolvedValue({
      outcome: "answered",
      results: [
        {
          matches: [
            {
              companyId: 101,
              confidence: 0.98,
              domain: "ramp.com",
              name: "Ramp",
            },
          ],
          query: "Ramp",
        },
      ],
    }),
    suggestValues: vi.fn().mockResolvedValue({
      outcome: "answered",
      results: [
        { field: "current_title", suggestions: ["Head of Engineering"] },
      ],
    }),
    ...overrides,
  });
}

function executor(
  portOverrides: Partial<SourcingChatToolExecutorPort> = {},
  resolveOverrides: Partial<SourcingResolvePort> = {},
) {
  return createSourcingChatToolExecutor({
    claim,
    clock,
    port: admittingPort(portOverrides),
    resolve: resolvingPort(resolveOverrides),
  });
}

describe("the resolve tool definition", () => {
  it("offers exactly one strict function tool named resolve", () => {
    const tools = executor();
    expect(tools.toolSet.definitions).toHaveLength(1);
    expect(tools.toolSet.definitions[0]).toMatchObject({
      name: "resolve",
      strict: true,
    });
  });
});

describe("resolving a company call", () => {
  it("grounds the returned company ids by their canonical name", async () => {
    const tools = executor();
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);

    expect(result.outcome).toBe("completed");
    expect(tools.groundedCompanies()).toEqual(new Map([[101, "Ramp"]]));
    expect(tools.toolCallCount()).toBe(1);
  });

  it("writes looking_up progress with the deduped query names, then resets to drafting_filters", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ recordSourcingChatTurnProgress });
    await tools.toolSet.executeRound([call("company", ["Ramp", "Ramp"])]);

    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(1, {
      claimToken: claim.claimToken,
      jobId: claim.jobId,
      progressDetail: "Ramp",
      progressLabel: "looking_up",
      toolCallCount: 0,
    });
    expect(recordSourcingChatTurnProgress).toHaveBeenNthCalledWith(2, {
      claimToken: claim.claimToken,
      jobId: claim.jobId,
      progressDetail: null,
      progressLabel: "drafting_filters",
      toolCallCount: 1,
    });
  });
});

describe("resolving a non-company call", () => {
  it("calls suggestValues once per deduped query and labels results by field", async () => {
    const suggestValues = vi.fn().mockResolvedValue({
      outcome: "answered",
      results: [{ field: "current_title", suggestions: ["Head of Sales"] }],
    });
    const tools = executor({}, { suggestValues });
    const result = await tools.toolSet.executeRound([
      call("title", ["Head of Sales", "Head of Sales"]),
    ]);

    expect(result.outcome).toBe("completed");
    expect(suggestValues).toHaveBeenCalledTimes(1);
    expect(suggestValues).toHaveBeenCalledWith(
      "title",
      "Head of Sales",
      expect.objectContaining({ correlationId: claim.jobId }),
    );
  });
});

describe("argument validation", () => {
  it("refuses invalid JSON without calling the resolve port, but still counts the call", async () => {
    const resolveCompanies = vi.fn();
    const tools = executor({}, { resolveCompanies });
    const result = await tools.toolSet.executeRound([
      Object.freeze({ callId: "bad-json", rawArguments: "not json" }),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "invalid_arguments" },
      });
    }
    expect(resolveCompanies).not.toHaveBeenCalled();
    expect(tools.toolCallCount()).toBe(1);
  });

  it("refuses a call missing required fields as invalid_arguments", async () => {
    const tools = executor();
    const result = await tools.toolSet.executeRound([
      Object.freeze({
        callId: "missing-kind",
        rawArguments: JSON.stringify({ queries: ["Ramp"] }),
      }),
    ]);
    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "invalid_arguments" },
      });
    }
  });
});

describe("per-turn caps", () => {
  it("stops executing new calls once the eight-call cap is reached, without a progress call name for the skipped ones", async () => {
    const tools = executor();
    const calls = Array.from({ length: 9 }, (_, index) =>
      call("company", [`Company ${index}`]),
    );
    const result = await tools.toolSet.executeRound(calls);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(result.outputs).toHaveLength(9);
      expect(JSON.parse(result.outputs[8]!.output)).toEqual({
        untrustedToolResult: { status: "cap_reached" },
      });
    }
    expect(tools.toolCallCount()).toBe(8);
  });

  it("caps at twenty-five total queries across calls in the same round (each call itself carries at most ten)", async () => {
    const tools = executor();
    const tenQueries = (label: string) =>
      Array.from({ length: 10 }, (_, index) => `${label} ${index}`);
    const result = await tools.toolSet.executeRound([
      call("company", tenQueries("First")),
      call("company", tenQueries("Second")),
      call("company", tenQueries("Third")),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(result.outputs).toHaveLength(3);
      expect(
        JSON.parse(result.outputs[0]!.output).untrustedToolResult,
      ).not.toEqual({ status: "cap_reached" });
      expect(
        JSON.parse(result.outputs[1]!.output).untrustedToolResult,
      ).not.toEqual({ status: "cap_reached" });
      expect(JSON.parse(result.outputs[2]!.output)).toEqual({
        untrustedToolResult: { status: "cap_reached" },
      });
    }
  });
});

describe("gate admission", () => {
  it("reports unavailable to the model when the gate answers waiting, without aborting the loop", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "waiting" });
    const tools = executor({ admitSourcingChatLookup });
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);

    expect(result.outcome).toBe("completed");
    if (result.outcome === "completed") {
      expect(JSON.parse(result.outputs[0]!.output)).toEqual({
        untrustedToolResult: { status: "unavailable" },
      });
    }
    expect(tools.groundedCompanies().size).toBe(0);
  });

  it("aborts the whole round and turn when admission reports the claim is stale", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const tools = executor({ admitSourcingChatLookup });
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);

    expect(result).toStrictEqual({ outcome: "stale" });
    expect(tools.isStale()).toBe(true);
  });

  it("aborts on not_found the same as stale", async () => {
    const admitSourcingChatLookup = vi
      .fn()
      .mockResolvedValue({ outcome: "not_found" });
    const tools = executor({ admitSourcingChatLookup });
    const result = await tools.toolSet.executeRound([call("title", ["Head"])]);
    expect(result).toStrictEqual({ outcome: "stale" });
  });
});

describe("stale progress writes", () => {
  it("aborts the round when the looking_up progress write is stale", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const tools = executor({ recordSourcingChatTurnProgress });
    const result = await tools.toolSet.executeRound([
      call("company", ["Ramp"]),
    ]);
    expect(result).toStrictEqual({ outcome: "stale" });
    expect(tools.isStale()).toBe(true);
  });

  it("refuses every further round once stale", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "stale" });
    const tools = executor({ recordSourcingChatTurnProgress });
    await tools.toolSet.executeRound([call("company", ["Ramp"])]);
    const second = await tools.toolSet.executeRound([
      call("company", ["Robinhood"]),
    ]);
    expect(second).toStrictEqual({ outcome: "stale" });
  });
});

describe("an empty round", () => {
  it("completes with no outputs and writes no progress", async () => {
    const recordSourcingChatTurnProgress = vi
      .fn()
      .mockResolvedValue({ outcome: "recorded" });
    const tools = executor({ recordSourcingChatTurnProgress });
    const result = await tools.toolSet.executeRound([]);
    expect(result).toStrictEqual({
      outcome: "completed",
      outputs: [],
      toolCallCount: 0,
    });
    expect(recordSourcingChatTurnProgress).not.toHaveBeenCalled();
  });
});
