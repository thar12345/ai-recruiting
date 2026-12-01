// @vitest-environment node

import { FakeMcpConnectionStore } from "@provena/testkit";
import { describe, expect, it, vi } from "vitest";

import { newMcpRequestTrace, type McpToolContext } from "../contract";
import { finishRequestTool } from "./finish-request";

const connectionId = "10000000-0000-4000-8000-000000000001";
const companyId = "10000000-0000-4000-8000-0000000000a1";
const correlationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";
const acme = {
  connectionId,
  companyId,
  companyName: "Acme Robotics",
  contactName: "Ada Lovelace",
  sourceGroups: ["slack"] as const,
};
const beta = {
  connectionId: "20000000-0000-4000-8000-000000000002",
  companyId: "20000000-0000-4000-8000-0000000000b2",
  companyName: "Beta Foods",
  contactName: "Bo Peep",
  sourceGroups: ["slack"] as const,
};

function setup() {
  const store = new FakeMcpConnectionStore()
    .grant("a".repeat(64), acme)
    .grant("b".repeat(64), beta);
  const ctx: McpToolContext = {
    scope: { connectionId, companyId },
    ports: store,
    correlationId,
    now: () => new Date("2026-11-29T12:00:00.000Z"),
  };
  return { store, ctx };
}

async function finish(ctx: McpToolContext, args: unknown) {
  const result = await finishRequestTool.execute(
    ctx,
    args,
    newMcpRequestTrace(),
  );
  return "isError" in result
    ? { error: result, data: null }
    : {
        error: null,
        data: result.structuredContent as Record<string, unknown>,
      };
}

describe("provena_finish_request", () => {
  it("is annotated as a writer that is safe to repeat", () => {
    expect(finishRequestTool.name).toBe("provena_finish_request");
    expect(finishRequestTool.title).toBe("Finish a Provena request");
    expect(finishRequestTool.annotations).toStrictEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it("records the results of part of a request and says more is open", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 3,
    });
    const { data } = await finish(ctx, {
      requestId: request.requestId,
      results: [
        { askId: request.asks[0]?.askId, outcome: "found" },
        { askId: request.asks[1]?.askId, outcome: "nothing_found" },
      ],
    });
    expect(data).toStrictEqual({
      outcome: "recorded",
      requestStatus: "in_progress",
      recordedCount: 2,
      alreadyReportedCount: 0,
      asksStillOpenInRequest: 1,
      anythingStillOpen: true,
      message:
        "Provena recorded 2 results. More asks are open; call provena_start_sync to see them.",
    });
  });

  it("says nothing else is open once every ask has a result", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 1,
    });
    const { data } = await finish(ctx, {
      requestId: request.requestId.toUpperCase(),
      results: [
        { askId: request.asks[0]?.askId.toUpperCase(), outcome: "declined" },
      ],
    });
    expect(data).toStrictEqual({
      outcome: "recorded",
      requestStatus: "fulfilled",
      recordedCount: 1,
      alreadyReportedCount: 0,
      asksStillOpenInRequest: 0,
      anythingStillOpen: false,
      message:
        "Provena recorded 1 result. Nothing else is open for this connection.",
    });
  });

  it("counts a repeated report as already reported", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 2,
    });
    const body = {
      requestId: request.requestId,
      results: [{ askId: request.asks[0]?.askId, outcome: "found" }],
    };
    await finish(ctx, body);
    const { data } = await finish(ctx, body);
    expect(data).toMatchObject({
      outcome: "recorded",
      recordedCount: 0,
      alreadyReportedCount: 1,
    });
  });

  it("answers request_closed for a closed request and records nothing", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 1,
    });
    store.closeRequest(request.requestId, "expired");
    const { data } = await finish(ctx, {
      requestId: request.requestId,
      results: [{ askId: request.asks[0]?.askId, outcome: "found" }],
    });
    expect(data).toStrictEqual({
      outcome: "request_closed",
      requestStatus: "expired",
      recordedCount: null,
      alreadyReportedCount: null,
      asksStillOpenInRequest: null,
      anythingStillOpen: null,
      message:
        "This request has closed and nothing was recorded. Call provena_start_sync for what is open.",
    });
    expect(
      store.sync.resultOf(request.asks[0]?.askId ?? "", connectionId),
    ).toBeNull();
  });

  it("answers not_found for another Company's request or an ask outside the request", async () => {
    const { store, ctx } = setup();
    const mine = store.addRequest({ companyId, scope: "company", askCount: 1 });
    const theirs = store.addRequest({
      companyId: beta.companyId,
      scope: "company",
      askCount: 1,
    });
    for (const body of [
      {
        requestId: theirs.requestId,
        results: [{ askId: theirs.asks[0]?.askId, outcome: "found" }],
      },
      {
        requestId: mine.requestId,
        results: [{ askId: theirs.asks[0]?.askId, outcome: "found" }],
      },
    ]) {
      const { data } = await finish(ctx, body);
      expect(data).toMatchObject({
        outcome: "not_found",
        message:
          "That request or one of its asks is not one of this connection's.",
      });
    }
    expect(
      store.sync.resultOf(theirs.asks[0]?.askId ?? "", connectionId),
    ).toBeNull();
  });

  it("answers invalid_request for a repeated ask without calling the report door", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 1,
    });
    const record = vi.spyOn(store, "recordContextAskResults");
    const result = { askId: request.asks[0]?.askId, outcome: "found" };
    const { data } = await finish(ctx, {
      requestId: request.requestId,
      results: [result, result],
    });
    expect(data).toMatchObject({
      outcome: "invalid_request",
      message: "Send one result per ask, each ask once, at most 50.",
    });
    expect(record).not.toHaveBeenCalled();
  });

  it("says it does not know what is open when the status cannot be read after the report", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 1,
    });
    vi.spyOn(store, "loadClientConnectionStatus").mockResolvedValue({
      outcome: "not_found",
    });
    const { data } = await finish(ctx, {
      requestId: request.requestId,
      results: [{ askId: request.asks[0]?.askId, outcome: "found" }],
    });
    expect(data).toMatchObject({
      outcome: "recorded",
      anythingStillOpen: null,
      message: "Provena recorded 1 result.",
    });
  });

  it.each([
    ["no results", { results: [] }],
    [
      "more than 50 results",
      {
        results: Array.from({ length: 51 }, () => ({
          askId: "x",
          outcome: "found",
        })),
      },
    ],
    [
      "an unknown outcome",
      {
        results: [
          { askId: "10000000-0000-4000-8000-000000000009", outcome: "maybe" },
        ],
      },
    ],
    ["a Company id", { companyId }],
    [
      "an extra key on a result",
      {
        results: [
          {
            askId: "10000000-0000-4000-8000-000000000009",
            outcome: "found",
            note: "x",
          },
        ],
      },
    ],
  ])("refuses %s as invalid_input", async (_label, extra) => {
    const { store, ctx } = setup();
    const { error } = await finish(ctx, {
      requestId: "10000000-0000-4000-8000-000000000008",
      results: [
        { askId: "10000000-0000-4000-8000-000000000009", outcome: "found" },
      ],
      ...extra,
    });
    expect(error).toStrictEqual({
      isError: true,
      content: [{ type: "text", text: '{"error":{"code":"invalid_input"}}' }],
    });
    expect(store.calls.map((call) => call.outcome)).toStrictEqual([
      "invalid_input",
    ]);
  });

  it("answers tool_failed when the report door fails", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 1,
    });
    store.sync.failure = "results";
    const { error } = await finish(ctx, {
      requestId: request.requestId,
      results: [{ askId: request.asks[0]?.askId, outcome: "found" }],
    });
    expect(error).toStrictEqual({
      isError: true,
      content: [{ type: "text", text: '{"error":{"code":"tool_failed"}}' }],
    });
  });
});
