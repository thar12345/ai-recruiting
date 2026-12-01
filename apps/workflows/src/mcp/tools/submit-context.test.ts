// @vitest-environment node

import type { ContextItemPartResult } from "@provena/application";
import { FakeMcpConnectionStore } from "@provena/testkit";
import { describe, expect, it, vi } from "vitest";

import { newMcpRequestTrace, type McpToolContext } from "../contract";
import { submitContextTool } from "./submit-context";

const connectionId = "10000000-0000-4000-8000-000000000001";
const companyId = "10000000-0000-4000-8000-0000000000a1";
const correlationId = "6f0c9d3e-2b7a-4c1d-9e8f-5a4b3c2d1e0f";
const acme = {
  connectionId,
  companyId,
  companyName: "Acme Robotics",
  contactName: "Ada Lovelace",
  sourceGroups: ["slack", "gmail"] as const,
};
const beta = {
  connectionId: "20000000-0000-4000-8000-000000000002",
  companyId: "20000000-0000-4000-8000-0000000000b2",
  companyName: "Beta Foods",
  contactName: "Bo Peep",
  sourceGroups: ["slack"] as const,
};
const sentinel = "CONTENT-SENTINEL-Northwind";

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

function call(overrides: Record<string, unknown> = {}) {
  return {
    kind: "note",
    sourceGroup: "slack",
    originLabel: "Slack · Hiring",
    title: "Hiring note",
    content: `Acme builds robots. ${sentinel}`,
    idempotencyKey: "call-1",
    ...overrides,
  };
}

async function submit(ctx: McpToolContext, args: unknown) {
  const result = await submitContextTool.execute(
    ctx,
    args,
    newMcpRequestTrace(),
  );
  if ("isError" in result)
    return { error: result, data: null, text: JSON.stringify(result) };
  return {
    error: null,
    data: result.structuredContent as Record<string, unknown>,
    text: JSON.stringify(result),
  };
}

describe("provena_submit_context", () => {
  it("is annotated as a writer that is safe to repeat, and says what Provena stores", () => {
    expect(submitContextTool.name).toBe("provena_submit_context");
    expect(submitContextTool.title).toBe("Submit context to Provena");
    expect(submitContextTool.annotations).toStrictEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(submitContextTool.description).toContain(
      "stores the text exactly as sent",
    );
    expect(submitContextTool.description).toContain("100,000 characters");
  });

  it("accepts a short item and answers with one sentence and nothing it was sent", async () => {
    const { store, ctx } = setup();
    const { data, text } = await submit(ctx, call());
    expect(data).toStrictEqual({
      outcome: "accepted",
      message: "Provena stored the item.",
      partsReceived: null,
      partCount: null,
    });
    expect(text).not.toContain(sentinel);
    expect(store.sync.items).toHaveLength(1);
    expect(store.sync.items[0]?.content).toContain(sentinel);
  });

  it("links an item to its ask and moves the request along", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 2,
    });
    const { data } = await submit(ctx, call({ askId: request.asks[0]?.askId }));
    expect(data).toMatchObject({ outcome: "accepted" });
    expect(store.sync.items[0]).toMatchObject({
      askId: request.asks[0]?.askId,
      askStatus: "linked",
    });
    expect(store.sync.request(request.requestId)?.status).toBe("in_progress");
  });

  it("scopes an item by Role reference, lower-casing the identifiers it is given", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "role",
      roleReference: "c0000000-0000-4000-8000-00000000abcd",
      askCount: 1,
    });
    const { data } = await submit(
      ctx,
      call({
        askId: request.asks[0]?.askId.toUpperCase(),
        roleReference: "C0000000-0000-4000-8000-00000000ABCD",
      }),
    );
    expect(data).toMatchObject({ outcome: "accepted" });
    expect(store.sync.items[0]?.roleId).toBe(request.roleId);
  });

  it("takes parts in any order and says how many have arrived", async () => {
    const { store, ctx } = setup();
    const part = (index: number, text: string) =>
      submit(
        ctx,
        call({
          content: text,
          partIndex: index,
          partCount: 3,
          itemKey: "long-thread",
          idempotencyKey: `part-${String(index)}`,
          kind: "chat_thread",
        }),
      );
    const third = await part(3, "three\n");
    expect(third.data).toStrictEqual({
      outcome: "received",
      message:
        "Provena stored part 1 of 3. Send the remaining parts with the same item key.",
      partsReceived: 1,
      partCount: 3,
    });
    expect((await part(1, "one\n")).data).toMatchObject({
      outcome: "received",
      partsReceived: 2,
    });
    expect((await part(2, "two\n")).data).toMatchObject({
      outcome: "accepted",
    });
    expect(store.sync.items.map((item) => item.content)).toStrictEqual([
      "one\ntwo\nthree\n",
    ]);
  });

  it("answers ask_closed for an item whose ask has closed, and says it was kept", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 1,
    });
    store.closeRequest(request.requestId, "expired");
    const { data } = await submit(ctx, call({ askId: request.asks[0]?.askId }));
    expect(data).toStrictEqual({
      outcome: "ask_closed",
      message:
        "That ask has closed, so Provena kept the item as context without linking it to the ask. There is no need to send it again.",
      partsReceived: null,
      partCount: null,
    });
    expect(store.sync.items[0]?.askStatus).toBe("closed");
  });

  it("appends the closed sentence to a received part of an item for a closed ask", async () => {
    const { store, ctx } = setup();
    const request = store.addRequest({
      companyId,
      scope: "company",
      askCount: 1,
    });
    store.closeRequest(request.requestId, "cancelled");
    const { data } = await submit(
      ctx,
      call({
        askId: request.asks[0]?.askId,
        partIndex: 1,
        partCount: 2,
        itemKey: "k",
      }),
    );
    expect(data).toMatchObject({
      outcome: "received",
      partsReceived: 1,
      partCount: 2,
    });
    expect((data as { message: string }).message).toMatch(
      /^Provena stored part 1 of 2\. Send the remaining parts with the same item key\. The ask has closed, so Provena keeps the item as context without linking it to the ask\.$/u,
    );
  });

  it("answers duplicate for a text Provena already has", async () => {
    const { ctx } = setup();
    await submit(ctx, call());
    const { data } = await submit(ctx, call({ idempotencyKey: "call-2" }));
    expect(data).toStrictEqual({
      outcome: "duplicate",
      message:
        "Provena already has this text, so there is no need to send it again.",
      partsReceived: null,
      partCount: null,
    });
  });

  it.each<[string, Record<string, unknown>, string, string]>([
    [
      "source_not_allowed",
      { sourceGroup: "notion" },
      "source_not_allowed",
      "The client has not allowed Provena to receive items from this kind of source. Do not send items from it.",
    ],
    [
      "not_found for an unknown ask",
      { askId: "99999999-9999-4999-8999-999999999999" },
      "not_found",
      "That ask or Role reference is not one of this connection's. Call provena_start_sync for the current ids.",
    ],
    [
      "not_found for an unknown Role reference",
      { roleReference: "99999999-9999-4999-8999-999999999998" },
      "not_found",
      "That ask or Role reference is not one of this connection's. Call provena_start_sync for the current ids.",
    ],
    [
      "invalid_request for an empty title",
      { title: "  " },
      "invalid_request",
      "One of the fields is not in the expected form. Check the kind, source group, title, date, link and part numbers.",
    ],
    [
      "invalid_request for a link that is not https",
      { sourceUrl: "http://files.example.test/a" },
      "invalid_request",
      "One of the fields is not in the expected form. Check the kind, source group, title, date, link and part numbers.",
    ],
    [
      "invalid_request for a date in the wrong form",
      { sourceDate: "29/11/2026" },
      "invalid_request",
      "One of the fields is not in the expected form. Check the kind, source group, title, date, link and part numbers.",
    ],
    [
      "invalid_request for a part number past the count",
      { partIndex: 3, partCount: 2, itemKey: "k" },
      "invalid_request",
      "One of the fields is not in the expected form. Check the kind, source group, title, date, link and part numbers.",
    ],
  ])(
    "answers %s with one fixed sentence",
    async (_label, overrides, outcome, message) => {
      const { store, ctx } = setup();
      const { data } = await submit(ctx, call(overrides));
      expect(data).toStrictEqual({
        outcome,
        message,
        partsReceived: null,
        partCount: null,
      });
      expect(store.sync.items).toHaveLength(0);
    },
  );

  it("answers too_large for a part over the limit without calling the database door", async () => {
    const { store, ctx } = setup();
    const accept = vi.spyOn(store, "acceptContextItemPart");
    const { data, text } = await submit(
      ctx,
      call({ content: `${sentinel}${"a".repeat(100_000)}` }),
    );
    expect(data).toStrictEqual({
      outcome: "too_large",
      message:
        "This part or the whole item is over the limit. Send parts of at most 100,000 characters, at most 50 parts per item.",
      partsReceived: null,
      partCount: null,
    });
    expect(accept).not.toHaveBeenCalled();
    expect(text).not.toContain(sentinel);
  });

  it("answers limit_reached when the daily cap is spent", async () => {
    const { store, ctx } = setup();
    store.sync.itemLimit = 0;
    const { data } = await submit(ctx, call());
    expect(data).toStrictEqual({
      outcome: "limit_reached",
      message:
        "This connection has reached today's limit. Send the rest after midnight UTC.",
      partsReceived: null,
      partCount: null,
    });
  });

  it("answers part_conflict and idempotency_conflict", async () => {
    const { ctx } = setup();
    const part = (overrides: Record<string, unknown>) =>
      submit(
        ctx,
        call({
          partIndex: 1,
          partCount: 2,
          itemKey: "k",
          idempotencyKey: "p1",
          ...overrides,
        }),
      );
    await part({});
    const conflict = await part({
      idempotencyKey: "p2",
      title: "Another title",
    });
    expect(conflict.data).toMatchObject({
      outcome: "part_conflict",
      message:
        "A part with this item key was already sent with different text or details. Send the item again under a new item key.",
    });
    const reused = await part({ content: "different text" });
    expect(reused.data).toMatchObject({
      outcome: "idempotency_conflict",
      message:
        "This idempotency key was already used for a different call. Use a new key for each new call.",
    });
  });

  it("never reaches another Company's ask", async () => {
    const { store, ctx } = setup();
    const theirs = store.addRequest({
      companyId: beta.companyId,
      scope: "company",
      askCount: 1,
    });
    const { data } = await submit(ctx, call({ askId: theirs.asks[0]?.askId }));
    expect(data).toMatchObject({ outcome: "not_found" });
    expect(store.sync.items).toHaveLength(0);
  });

  it.each<[string, ContextItemPartResult]>([
    [
      "accepted",
      {
        outcome: "accepted",
        itemId: "i",
        outboxEventId: null,
        askStatus: "none",
      },
    ],
    ["duplicate", { outcome: "duplicate", itemId: "i", askStatus: "closed" }],
  ])("never echoes an item id in an %s answer", async (_label, answer) => {
    const { store, ctx } = setup();
    vi.spyOn(store, "acceptContextItemPart").mockResolvedValue(answer);
    const { text } = await submit(ctx, call());
    expect(text).not.toContain('"itemId"');
  });

  it.each([
    ["a Company id", { companyId }],
    ["an unknown kind", { kind: "memo" }],
    ["an unknown source group", { sourceGroup: "sharepoint" }],
    ["a non-string content", { content: 5 }],
    ["an extra key", { note: "x" }],
    ["a bad ask id", { askId: "not-a-uuid" }],
  ])("refuses %s as invalid_input", async (_label, overrides) => {
    const { store, ctx } = setup();
    const { error } = await submit(ctx, call(overrides));
    expect(error).toStrictEqual({
      isError: true,
      content: [{ type: "text", text: '{"error":{"code":"invalid_input"}}' }],
    });
    expect(store.sync.items).toHaveLength(0);
  });

  it("answers tool_failed when the database door fails, without the text", async () => {
    const { store, ctx } = setup();
    store.sync.failure = "item";
    const { error, text } = await submit(ctx, call());
    expect(error).toStrictEqual({
      isError: true,
      content: [{ type: "text", text: '{"error":{"code":"tool_failed"}}' }],
    });
    expect(text).not.toContain(sentinel);
  });
});
