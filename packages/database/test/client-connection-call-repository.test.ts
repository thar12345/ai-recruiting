import { describe, expect, it, vi } from "vitest";

import { createClientConnectionCallRepository } from "../src/client-connection-call-repository.ts";

const connectionId = "10000000-0000-4000-8000-000000000001";
const companyId = "10000000-0000-4000-8000-000000000002";
const correlationId = "10000000-0000-4000-8000-000000000003";
const error = () => new Error("database_unavailable");
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>, call = 0) =>
  execute.mock.calls[call]!.slice(1) as unknown[];

const scope = { connectionId, companyId };
const recording = {
  ...scope,
  tool: "provena_connection_status",
  outcome: "ok" as const,
  durationMs: 12,
  correlationId,
};
const loaded = {
  outcome: "loaded",
  companyName: "Acme",
  contactName: "Ada Lovelace",
  sourceGroups: ["gmail", "slack"],
  openRequest: false,
};

describe("recordReportedContextSources", () => {
  const command = { ...scope, sourceGroups: ["slack", "gmail"] } as const;

  it("sends the scope and the groups as bound values and maps what was stored", async () => {
    const execute = rows({
      outcome: "recorded",
      reportedSourceGroups: ["gmail", "slack"],
    });
    await expect(
      createClientConnectionCallRepository(
        execute,
        error,
      ).recordReportedContextSources(command),
    ).resolves.toStrictEqual({
      outcome: "recorded",
      sourceGroups: ["gmail", "slack"],
    });
    expect(callValues(execute)).toStrictEqual([
      connectionId,
      companyId,
      ["slack", "gmail"],
    ]);
  });

  it("maps an empty report", async () => {
    await expect(
      createClientConnectionCallRepository(
        rows({ outcome: "recorded", reportedSourceGroups: [] }),
        error,
      ).recordReportedContextSources({ ...scope, sourceGroups: [] }),
    ).resolves.toStrictEqual({ outcome: "recorded", sourceGroups: [] });
  });

  it.each(["not_found", "invalid_request"])("maps %s", async (outcome) => {
    await expect(
      createClientConnectionCallRepository(
        rows({ outcome }),
        error,
      ).recordReportedContextSources(command),
    ).resolves.toStrictEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    ["a recorded answer with no groups", { outcome: "recorded" }],
    [
      "a recorded answer with an extra key",
      { outcome: "recorded", reportedSourceGroups: [], at: "now" },
    ],
    [
      "an unknown group",
      { outcome: "recorded", reportedSourceGroups: ["dropbox"] },
    ],
    [
      "a repeated group",
      { outcome: "recorded", reportedSourceGroups: ["slack", "slack"] },
    ],
    [
      "groups that are not a list",
      { outcome: "recorded", reportedSourceGroups: "slack" },
    ],
    ["a refusal with an extra key", { outcome: "not_found", extra: 1 }],
    ["a non-object", "recorded"],
  ])("fails closed on %s", async (_label, value) => {
    await expect(
      createClientConnectionCallRepository(
        rows(value),
        error,
      ).recordReportedContextSources(command),
    ).rejects.toThrow("database_unavailable");
  });

  it("refuses a malformed scope before calling the database and hides a driver failure", async () => {
    const execute = vi.fn();
    await expect(
      createClientConnectionCallRepository(
        execute,
        error,
      ).recordReportedContextSources({ ...command, connectionId: "x" }),
    ).rejects.toThrow("database_unavailable");
    expect(execute).not.toHaveBeenCalled();
    await expect(
      createClientConnectionCallRepository(
        vi.fn().mockRejectedValue(new Error("connection string leaked")),
        error,
      ).recordReportedContextSources(command),
    ).rejects.toThrow("database_unavailable");
  });
});

describe("client connection call database boundary", () => {
  it("admits a call and sends only the two identifiers", async () => {
    const execute = rows({ outcome: "admitted" });
    await expect(
      createClientConnectionCallRepository(
        execute,
        error,
      ).admitClientConnectionCall(scope),
    ).resolves.toStrictEqual({ outcome: "admitted" });
    expect(callValues(execute)).toStrictEqual([connectionId, companyId]);
  });

  it("sends identifiers lowercase whatever case they arrive in", async () => {
    const execute = rows({ outcome: "admitted" });
    await createClientConnectionCallRepository(
      execute,
      error,
    ).admitClientConnectionCall({
      connectionId: "ABCDEF00-0000-4000-8000-000000000001",
      companyId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    });
    expect(callValues(execute)).toStrictEqual([
      "abcdef00-0000-4000-8000-000000000001",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    ]);
  });

  it.each([
    [
      "a minute limit",
      { outcome: "rate_limited", window: "minute", retryAfterSeconds: 17 },
    ],
    [
      "a day limit",
      { outcome: "rate_limited", window: "day", retryAfterSeconds: 86_400 },
    ],
    ["an unknown connection", { outcome: "not_found" }],
    ["a bad request", { outcome: "invalid_request" }],
  ])("maps %s", async (_label, value) => {
    await expect(
      createClientConnectionCallRepository(
        rows(value),
        error,
      ).admitClientConnectionCall(scope),
    ).resolves.toStrictEqual(value);
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    ["an admitted result with an extra key", { outcome: "admitted", n: 1 }],
    ["a limit missing its hint", { outcome: "rate_limited", window: "day" }],
    [
      "a limit with an unknown window",
      { outcome: "rate_limited", window: "hour", retryAfterSeconds: 1 },
    ],
    [
      "a limit with a zero hint",
      { outcome: "rate_limited", window: "minute", retryAfterSeconds: 0 },
    ],
    [
      "a limit with a hint over a day",
      { outcome: "rate_limited", window: "day", retryAfterSeconds: 86_401 },
    ],
    [
      "a limit with a fractional hint",
      { outcome: "rate_limited", window: "minute", retryAfterSeconds: 1.5 },
    ],
    ["a non-object", "admitted"],
    ["null", null],
  ])("fails closed on %s from the admission door", async (_label, value) => {
    await expect(
      createClientConnectionCallRepository(
        rows(value),
        error,
      ).admitClientConnectionCall(scope),
    ).rejects.toThrow("database_unavailable");
  });

  it("records a call with its tool, outcome and duration and nothing else", async () => {
    const execute = rows({ outcome: "recorded" });
    await expect(
      createClientConnectionCallRepository(
        execute,
        error,
      ).recordClientConnectionCall(recording),
    ).resolves.toStrictEqual({ outcome: "recorded" });
    expect(callValues(execute)).toStrictEqual([
      connectionId,
      companyId,
      "provena_connection_status",
      "ok",
      12,
      correlationId,
    ]);
  });

  it.each([
    ["recorded", { outcome: "recorded" }],
    ["not_found", { outcome: "not_found" }],
    ["invalid_request", { outcome: "invalid_request" }],
  ])("maps a %s record result", async (_label, value) => {
    await expect(
      createClientConnectionCallRepository(
        rows(value),
        error,
      ).recordClientConnectionCall(recording),
    ).resolves.toStrictEqual(value);
  });

  it.each([
    ["an unknown outcome", { outcome: "stored" }],
    ["an extra key", { outcome: "recorded", id: connectionId }],
    ["a missing outcome", {}],
    ["a rate limit shape", { outcome: "rate_limited" }],
  ])("fails closed on %s from the record door", async (_label, value) => {
    await expect(
      createClientConnectionCallRepository(
        rows(value),
        error,
      ).recordClientConnectionCall(recording),
    ).rejects.toThrow("database_unavailable");
  });

  it("loads the status with the groups in the order the door returned", async () => {
    const execute = rows(loaded);
    await expect(
      createClientConnectionCallRepository(
        execute,
        error,
      ).loadClientConnectionStatus(scope),
    ).resolves.toStrictEqual(loaded);
    expect(callValues(execute)).toStrictEqual([connectionId, companyId]);
    await expect(
      createClientConnectionCallRepository(
        rows({ ...loaded, sourceGroups: [], openRequest: true }),
        error,
      ).loadClientConnectionStatus(scope),
    ).resolves.toStrictEqual({
      ...loaded,
      sourceGroups: [],
      openRequest: true,
    });
  });

  it.each([
    ["not_found", { outcome: "not_found" }],
    ["invalid_request", { outcome: "invalid_request" }],
  ])("maps a %s status result", async (_label, value) => {
    await expect(
      createClientConnectionCallRepository(
        rows(value),
        error,
      ).loadClientConnectionStatus(scope),
    ).resolves.toStrictEqual(value);
  });

  it.each([
    ["an unknown source group", { sourceGroups: ["dropbox"] }],
    ["sources that are not a list", { sourceGroups: "gmail" }],
    ["an extra key", { companyId }],
    ["a missing company name", { companyName: undefined }],
    ["an empty company name", { companyName: "" }],
    ["an empty contact name", { contactName: "" }],
    ["an open request that is not a boolean", { openRequest: "no" }],
  ])("fails closed on a status with %s", async (_label, change) => {
    await expect(
      createClientConnectionCallRepository(
        rows({ ...loaded, ...change }),
        error,
      ).loadClientConnectionStatus(scope),
    ).rejects.toThrow("database_unavailable");
  });

  it("fails closed on malformed rows from the database", async () => {
    for (const execute of [
      vi.fn().mockResolvedValue([]),
      vi.fn().mockResolvedValue([{ value: {} }, { value: {} }]),
      vi.fn().mockResolvedValue([{ other: 1 }]),
    ]) {
      await expect(
        createClientConnectionCallRepository(
          execute,
          error,
        ).loadClientConnectionStatus(scope),
      ).rejects.toThrow("database_unavailable");
    }
  });

  it("refuses malformed input before touching the database", async () => {
    const execute = vi.fn();
    const repository = createClientConnectionCallRepository(execute, error);
    await expect(
      repository.admitClientConnectionCall({ connectionId: "x", companyId }),
    ).rejects.toThrow("database_unavailable");
    await expect(
      repository.loadClientConnectionStatus({ connectionId, companyId: "" }),
    ).rejects.toThrow("database_unavailable");
    for (const change of [
      { tool: "Bad Tool" },
      { tool: "" },
      { outcome: "stored" as never },
      { durationMs: -1 },
      { durationMs: 300_001 },
      { durationMs: 0.5 },
      { correlationId: "nope" },
      { connectionId: "nope" },
    ]) {
      await expect(
        repository.recordClientConnectionCall({ ...recording, ...change }),
      ).rejects.toThrow("database_unavailable");
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("hides a driver failure behind the supplied error", async () => {
    const repository = createClientConnectionCallRepository(
      vi.fn().mockRejectedValue(new Error("connection string leaked")),
      error,
    );
    await expect(repository.admitClientConnectionCall(scope)).rejects.toThrow(
      "database_unavailable",
    );
    await expect(
      repository.recordClientConnectionCall(recording),
    ).rejects.toThrow("database_unavailable");
    await expect(repository.loadClientConnectionStatus(scope)).rejects.toThrow(
      "database_unavailable",
    );
  });
});
