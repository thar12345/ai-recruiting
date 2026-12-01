import type { ContextItemPartCommand } from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  FakeMcpConnectionStore,
  type FakeMcpConnection,
} from "../src/index.js";

const acme: FakeMcpConnection = {
  connectionId: "10000000-0000-4000-8000-000000000001",
  companyId: "10000000-0000-4000-8000-0000000000a1",
  companyName: "Acme",
  contactName: "Ada",
  sourceGroups: ["slack", "gmail"],
};
const beta: FakeMcpConnection = {
  connectionId: "20000000-0000-4000-8000-000000000002",
  companyId: "20000000-0000-4000-8000-0000000000b2",
  companyName: "Beta",
  contactName: "Bo",
  sourceGroups: ["notion"],
};
const scope = { connectionId: acme.connectionId, companyId: acme.companyId };
const correlationId = "33333333-3333-4333-8333-333333333333";

function store() {
  return new FakeMcpConnectionStore()
    .grant("a".repeat(64), acme)
    .grant("b".repeat(64), beta);
}

function part(
  overrides: Partial<ContextItemPartCommand> = {},
): ContextItemPartCommand {
  return {
    ...scope,
    askId: null,
    roleReference: null,
    kind: "note",
    sourceGroup: "slack",
    originLabel: "Slack · Hiring",
    title: "Note",
    sourceUrl: null,
    sourceDatedOn: null,
    itemKey: null,
    partIndex: 1,
    partCount: 1,
    content: "Acme builds robots.",
    idempotencyKey: "call-1",
    correlationId,
    ...overrides,
  };
}

describe("the sync half of FakeMcpConnectionStore", () => {
  it("lists only the asks of the connection's own Company, oldest request first", async () => {
    const fake = store();
    const acmeRequest = fake.addRequest({
      companyId: acme.companyId,
      scope: "company",
    });
    fake.withAsks({ companyId: beta.companyId, scope: "company" });
    const loaded = await fake.loadOpenContextAsks(scope);
    if (loaded.outcome !== "loaded") throw new Error("expected loaded");
    expect(loaded.companyName).toBe("Acme");
    expect(loaded.allowedSourceGroups).toStrictEqual(["gmail", "slack"]);
    expect(loaded.asks).toHaveLength(9);
    expect(new Set(loaded.asks.map((ask) => ask.requestId))).toStrictEqual(
      new Set([acmeRequest.requestId]),
    );
    expect(fake.sync.request(acmeRequest.requestId)?.asks).toHaveLength(9);
  });

  it("gives a Role request a Role id and an opaque reference of its own", async () => {
    const fake = store();
    const request = fake.addRequest({
      companyId: acme.companyId,
      scope: "role",
      roleTitle: "Designer",
    });
    expect(request.roleReference).not.toBeNull();
    expect(request.roleReference).not.toBe(request.roleId);
    const loaded = await fake.loadOpenContextAsks(scope);
    if (loaded.outcome !== "loaded") throw new Error("expected loaded");
    expect(loaded.asks[0]).toMatchObject({
      roleTitle: "Designer",
      roleReference: request.roleReference,
    });
  });

  it("stops listing an ask once this connection reports on it, and fulfils the request", async () => {
    const fake = store();
    const request = fake.addRequest({
      companyId: acme.companyId,
      scope: "company",
      askCount: 2,
    });
    const [one, two] = request.asks;
    const first = await fake.recordContextAskResults(scope, {
      requestId: request.requestId,
      results: [{ askId: one!.askId, outcome: "found" }],
      correlationId,
    });
    expect(first).toMatchObject({
      outcome: "recorded",
      status: "in_progress",
      openAskCount: 1,
    });
    await expect(fake.loadClientConnectionStatus(scope)).resolves.toMatchObject(
      { openRequest: true },
    );
    const second = await fake.recordContextAskResults(scope, {
      requestId: request.requestId,
      results: [
        { askId: one!.askId, outcome: "declined" },
        { askId: two!.askId, outcome: "nothing_found" },
      ],
      correlationId,
    });
    expect(second).toMatchObject({
      outcome: "recorded",
      status: "fulfilled",
      recordedCount: 1,
      alreadyReportedCount: 1,
      openAskCount: 0,
    });
    expect(fake.sync.resultOf(one!.askId, acme.connectionId)).toBe("found");
    await expect(fake.loadClientConnectionStatus(scope)).resolves.toMatchObject(
      { openRequest: false },
    );
  });

  it("refuses a request or ask of another Company, and a closed request", async () => {
    const fake = store();
    const mine = fake.addRequest({
      companyId: acme.companyId,
      scope: "company",
      askCount: 1,
    });
    const theirs = fake.addRequest({
      companyId: beta.companyId,
      scope: "company",
      askCount: 1,
    });
    await expect(
      fake.recordContextAskResults(scope, {
        requestId: theirs.requestId,
        results: [{ askId: theirs.asks[0]!.askId, outcome: "found" }],
        correlationId,
      }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await expect(
      fake.recordContextAskResults(scope, {
        requestId: mine.requestId,
        results: [{ askId: theirs.asks[0]!.askId, outcome: "found" }],
        correlationId,
      }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    fake.closeRequest(mine.requestId, "expired");
    await expect(
      fake.recordContextAskResults(scope, {
        requestId: mine.requestId,
        results: [{ askId: mine.asks[0]!.askId, outcome: "found" }],
        correlationId,
      }),
    ).resolves.toMatchObject({ outcome: "request_closed", status: "expired" });
  });

  it("stores a short item for an ask and says it is linked", async () => {
    const fake = store();
    const request = fake.addRequest({
      companyId: acme.companyId,
      scope: "company",
      askCount: 1,
    });
    const answer = await fake.acceptContextItemPart(
      part({ askId: request.asks[0]!.askId }),
    );
    expect(answer).toMatchObject({ outcome: "accepted", askStatus: "linked" });
    expect(fake.sync.items).toHaveLength(1);
    expect(fake.sync.request(request.requestId)?.status).toBe("in_progress");
  });

  it("joins parts in order whatever order they arrive in", async () => {
    const fake = store();
    const send = (index: number, text: string) =>
      fake.acceptContextItemPart(
        part({
          itemKey: "long",
          partIndex: index,
          partCount: 3,
          content: text,
          idempotencyKey: `part-${String(index)}`,
        }),
      );
    await expect(send(3, "c")).resolves.toMatchObject({
      outcome: "received",
      receivedPartCount: 1,
    });
    await expect(send(1, "a")).resolves.toMatchObject({
      outcome: "received",
      receivedPartCount: 2,
    });
    await expect(send(2, "b")).resolves.toMatchObject({ outcome: "accepted" });
    expect(fake.sync.items.map((item) => item.content)).toStrictEqual(["abc"]);
  });

  it("refuses a source the client did not allow, an unknown ask or Role reference, and a repeated text", async () => {
    const fake = store();
    await expect(
      fake.acceptContextItemPart(part({ sourceGroup: "notion" })),
    ).resolves.toStrictEqual({
      outcome: "source_not_allowed",
    });
    await expect(
      fake.acceptContextItemPart(
        part({
          askId: "99999999-9999-4999-8999-999999999999",
          idempotencyKey: "k2",
        }),
      ),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await expect(
      fake.acceptContextItemPart(
        part({
          roleReference: "99999999-9999-4999-8999-999999999998",
          idempotencyKey: "k3",
        }),
      ),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await fake.acceptContextItemPart(part({ idempotencyKey: "k4" }));
    await expect(
      fake.acceptContextItemPart(part({ idempotencyKey: "k5" })),
    ).resolves.toMatchObject({
      outcome: "duplicate",
      askStatus: "none",
    });
  });

  it("stops listing and accepting a fulfilled request once a newer request superseded it", async () => {
    const fake = store();
    const request = fake.addRequest({
      companyId: acme.companyId,
      scope: "company",
      askCount: 1,
    });
    fake.closeRequest(request.requestId, "fulfilled");
    await expect(fake.loadOpenContextAsks(scope)).resolves.toMatchObject({
      asks: [expect.objectContaining({ askId: request.asks[0]!.askId })],
    });
    fake.supersedeRequest(request.requestId);
    await expect(fake.loadOpenContextAsks(scope)).resolves.toMatchObject({
      asks: [],
    });
    await expect(
      fake.recordContextAskResults(scope, {
        requestId: request.requestId,
        results: [{ askId: request.asks[0]!.askId, outcome: "found" }],
        correlationId,
      }),
    ).resolves.toMatchObject({
      outcome: "request_closed",
      status: "fulfilled",
    });
    await expect(
      fake.acceptContextItemPart(part({ askId: request.asks[0]!.askId })),
    ).resolves.toMatchObject({ outcome: "accepted", askStatus: "closed" });
  });

  it("marks an item for a closed ask and replays an idempotency key", async () => {
    const fake = store();
    const request = fake.addRequest({
      companyId: acme.companyId,
      scope: "company",
      askCount: 1,
    });
    fake.closeRequest(request.requestId, "expired");
    const closed = part({ askId: request.asks[0]!.askId });
    const first = await fake.acceptContextItemPart(closed);
    expect(first).toMatchObject({ outcome: "accepted", askStatus: "closed" });
    await expect(fake.acceptContextItemPart(closed)).resolves.toBe(first);
    await expect(
      fake.acceptContextItemPart({ ...closed, content: "other" }),
    ).resolves.toStrictEqual({ outcome: "idempotency_conflict" });
  });

  it("answers limit_reached past the daily cap and does not remember that answer", async () => {
    const fake = store();
    fake.sync.itemLimit = 1;
    await fake.acceptContextItemPart(part());
    await expect(
      fake.acceptContextItemPart(
        part({ content: "two", idempotencyKey: "k2" }),
      ),
    ).resolves.toStrictEqual({ outcome: "limit_reached" });
    fake.sync.itemLimit = 5;
    await expect(
      fake.acceptContextItemPart(
        part({ content: "two", idempotencyKey: "k2" }),
      ),
    ).resolves.toMatchObject({ outcome: "accepted" });
  });

  it("records the reported sources sorted and refuses an inactive connection", async () => {
    const fake = store();
    await expect(
      fake.recordReportedContextSources({
        ...scope,
        sourceGroups: ["slack", "gmail"],
      }),
    ).resolves.toStrictEqual({
      outcome: "recorded",
      sourceGroups: ["gmail", "slack"],
    });
    expect(fake.sync.reported.get(acme.connectionId)).toStrictEqual([
      "gmail",
      "slack",
    ]);
    fake.deactivate(acme.connectionId);
    await expect(
      fake.recordReportedContextSources({ ...scope, sourceGroups: [] }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
  });

  it("throws once from the named door to prove a failure is contained", async () => {
    const fake = store();
    fake.sync.failure = "asks";
    await expect(fake.loadOpenContextAsks(scope)).rejects.toThrow(
      "synthetic database failure",
    );
    await expect(fake.loadOpenContextAsks(scope)).resolves.toMatchObject({
      outcome: "loaded",
    });
  });
});
