import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  disconnect: vi.fn(async () => undefined),
  query: vi.fn(),
}));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: class {} }));
vi.mock("../src/generated/prisma/client.ts", () => ({
  Prisma: { TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" } },
  PrismaClient: class {
    readonly $queryRaw = prisma.query;
    readonly $disconnect = prisma.disconnect;
  },
}));

import type { RecordContextExtractionWindowCommand } from "@provena/application";

import { createDatabase, RuntimeDatabaseError } from "../src/client.ts";
import { createContextItemExtractionRepository } from "../src/context-item-extraction-repository.ts";

const ids = {
  member: "10000000-0000-4000-8000-000000000001",
  user: "10000000-0000-4000-8000-000000000002",
  item: "10000000-0000-4000-8000-000000000003",
  event: "10000000-0000-4000-8000-000000000004",
  extraction: "10000000-0000-4000-8000-000000000005",
  correlation: "10000000-0000-4000-8000-000000000006",
  run: "10000000-0000-4000-8000-000000000007",
  role: "10000000-0000-4000-8000-000000000008",
  outbox: "10000000-0000-4000-8000-000000000009",
};
const secretText = "Synthetic private sentence of a client item";
const secretQuote = "synthetic private quote of a client";
const fixedMessage = "database_unavailable";
const error = () => new Error(fixedMessage);
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>) =>
  execute.mock.calls[0]!.slice(1) as unknown[];
const statementOf = (execute: ReturnType<typeof vi.fn>) =>
  (execute.mock.calls[0]![0] as readonly string[]).join("?");
const actor = { actorMemberId: ids.member, actorAuthUserId: ids.user };
const runId = "run-1";
const repository = (execute: ReturnType<typeof vi.fn>) =>
  createContextItemExtractionRepository(
    execute as unknown as Parameters<
      typeof createContextItemExtractionRepository
    >[0],
    error,
  );

const start = {
  itemId: ids.item,
  outboxEventId: ids.event,
  workflowRunId: runId,
  correlationId: ids.correlation,
};
const window = {
  extractionId: ids.extraction,
  workflowRunId: runId,
  windowNumber: 2,
};

function begun(overrides: Record<string, unknown> = {}) {
  return {
    outcome: "begun",
    aiRunId: ids.run,
    model: "gpt-5.6-luna",
    reasoningEffort: "low",
    promptTemplate: "Reviewed template.",
    outputSchema: { type: "object" },
    item: { kind: "note", title: secretText, scope: "company" },
    roles: [{ id: ids.role, title: "Platform Engineer" }],
    segments: [
      { position: 1, text: secretText },
      { position: 2, text: secretQuote },
    ],
    ...overrides,
  };
}

const succeededCommand: RecordContextExtractionWindowCommand = {
  extractionId: ids.extraction,
  workflowRunId: runId,
  windowNumber: 2,
  aiRunId: ids.run,
  inputTokenCount: 100,
  outputTokenCount: 50,
  usageMeasurementStatus: "reported",
  providerResponseId: "resp_1",
  cost: { status: "calculated", costMicroUsd: 1234 },
  result: {
    outcome: "succeeded",
    facts: [
      {
        scope: "role",
        roleId: ids.role,
        sectionKey: "must_have",
        subject: "organisation",
        statement: secretText,
        quotes: [{ segmentPosition: 2, quote: secretQuote }],
      },
    ],
    counts: {
      returned: 2,
      unquoted: 1,
      scope: 0,
      refused: 0,
      privateIndividual: 0,
      duplicate: 0,
    },
  },
};
const failedCommand: RecordContextExtractionWindowCommand = {
  ...succeededCommand,
  inputTokenCount: 0,
  outputTokenCount: 0,
  usageMeasurementStatus: "unknown",
  providerResponseId: null,
  cost: { status: "unknown" },
  result: { outcome: "failed", errorCode: "provider_timeout", retryable: true },
};

describe("start", () => {
  it("sends the ids as bound parameters and parses a claim", async () => {
    const execute = rows({
      outcome: "claimed",
      extractionId: ids.extraction,
      attemptNumber: 1,
      windowCount: 3,
    });
    const result = await repository(execute).startContextItemExtraction({
      ...start,
      itemId: ids.item.toUpperCase(),
    });
    expect(result).toStrictEqual({
      outcome: "claimed",
      extractionId: ids.extraction,
      attemptNumber: 1,
      windowCount: 3,
    });
    expect(callValues(execute)).toStrictEqual([
      ids.item,
      ids.event,
      runId,
      ids.correlation,
    ]);
    expect(statementOf(execute)).toContain(
      "private.start_context_item_extraction(",
    );
  });

  it.each([
    [{ outcome: "busy", retryAt: "2026-11-29T20:00:00.123456Z" }],
    [{ outcome: "already_extracted", extractionId: ids.extraction }],
    [{ outcome: "already_ended", extractionId: ids.extraction }],
    [{ outcome: "not_extractable" }],
    [{ outcome: "prompt_unavailable" }],
    [{ outcome: "item_too_large" }],
    [{ outcome: "not_found" }],
    [{ outcome: "invalid_request" }],
  ])("parses %j", async (answer) => {
    expect(
      await repository(rows(answer)).startContextItemExtraction(start),
    ).toStrictEqual(answer);
  });

  it.each([
    [{ outcome: "claimed", extractionId: ids.extraction, attemptNumber: 1 }],
    [
      {
        outcome: "claimed",
        extractionId: ids.extraction,
        attemptNumber: 1,
        windowCount: 31,
      },
    ],
    [
      {
        outcome: "claimed",
        extractionId: ids.extraction,
        attemptNumber: 0,
        windowCount: 1,
      },
    ],
    [
      {
        outcome: "claimed",
        extractionId: "x",
        attemptNumber: 1,
        windowCount: 1,
      },
    ],
    [{ outcome: "busy" }],
    [{ outcome: "busy", retryAt: "soon" }],
    [{ outcome: "busy", retryAt: "2026-11-29T20:00:00Z", claimToken: ids.run }],
    [{ outcome: "already_ended" }],
    [{ outcome: "not_extractable", extractionId: ids.extraction }],
    [{ outcome: "extracted" }],
    [{}],
    [null],
    ["claimed"],
  ])("rejects the drifted answer %j with the fixed error", async (answer) => {
    await expect(
      repository(rows(answer)).startContextItemExtraction(start),
    ).rejects.toThrow(fixedMessage);
  });

  it("refuses a malformed id or run id before the statement", async () => {
    const execute = rows({ outcome: "not_found" });
    for (const bad of [
      { ...start, itemId: "x" },
      { ...start, outboxEventId: "" },
      { ...start, workflowRunId: " run" },
      { ...start, workflowRunId: "r".repeat(256) },
      { ...start, correlationId: "x" },
    ])
      await expect(
        repository(execute).startContextItemExtraction(bad),
      ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("begin", () => {
  it("sends the window number and parses the window with its text", async () => {
    const execute = rows(begun());
    const result =
      await repository(execute).beginContextExtractionWindow(window);
    expect(callValues(execute)).toStrictEqual([ids.extraction, runId, 2]);
    expect(statementOf(execute)).toContain(
      "private.begin_context_extraction_window(",
    );
    expect(result).toMatchObject({
      outcome: "begun",
      aiRunId: ids.run,
      model: "gpt-5.6-luna",
      reasoningEffort: "low",
      item: { kind: "note", title: secretText, scope: "company" },
      roles: [{ id: ids.role, title: "Platform Engineer" }],
      segments: [
        { position: 1, text: secretText },
        { position: 2, text: secretQuote },
      ],
    });
  });

  it("accepts a prompt row with no pinned effort", async () => {
    const result = await repository(
      rows(begun({ reasoningEffort: null })),
    ).beginContextExtractionWindow(window);
    expect(result).toMatchObject({ outcome: "begun", reasoningEffort: null });
  });

  it.each([
    [{ outcome: "already_recorded", factsReturned: 4, factsKept: 3 }],
    [{ outcome: "stale" }],
    [{ outcome: "item_unavailable" }],
    [{ outcome: "failed" }],
    [{ outcome: "spend_ceiling_reached" }],
    [{ outcome: "not_found" }],
    [{ outcome: "invalid_request" }],
  ])("parses %j", async (answer) => {
    expect(
      await repository(rows(answer)).beginContextExtractionWindow(window),
    ).toStrictEqual(answer);
  });

  it.each([
    [
      "a missing key",
      (value: Record<string, unknown>) => ({ ...value, roles: undefined }),
    ],
    [
      "an extra key",
      (value: Record<string, unknown>) => ({ ...value, claimToken: ids.run }),
    ],
    [
      "a schema that is not an object",
      (value: Record<string, unknown>) => ({ ...value, outputSchema: "{}" }),
    ],
    [
      "an item with an extra key",
      (value: Record<string, unknown>) => ({
        ...value,
        item: { kind: "note", title: "t", scope: "company", extra: 1 },
      }),
    ],
    [
      "an item scope that is unknown",
      (value: Record<string, unknown>) => ({
        ...value,
        item: { kind: "note", title: "t", scope: "team" },
      }),
    ],
    [
      "a role with an extra key",
      (value: Record<string, unknown>) => ({
        ...value,
        roles: [{ id: ids.role, title: "t", status: "active" }],
      }),
    ],
    [
      "a role with no title",
      (value: Record<string, unknown>) => ({
        ...value,
        roles: [{ id: ids.role }],
      }),
    ],
    [
      "more than 25 roles",
      (value: Record<string, unknown>) => ({
        ...value,
        roles: Array.from({ length: 26 }, () => ({ id: ids.role, title: "t" })),
      }),
    ],
    [
      "a segment with an extra key",
      (value: Record<string, unknown>) => ({
        ...value,
        segments: [{ position: 1, text: "t", mark: true }],
      }),
    ],
    [
      "a segment at position 0",
      (value: Record<string, unknown>) => ({
        ...value,
        segments: [{ position: 0, text: "t" }],
      }),
    ],
    [
      "a segment with no text",
      (value: Record<string, unknown>) => ({
        ...value,
        segments: [{ position: 1, text: null }],
      }),
    ],
    [
      "a run id that is not an id",
      (value: Record<string, unknown>) => ({ ...value, aiRunId: "run" }),
    ],
    ["no model", (value: Record<string, unknown>) => ({ ...value, model: "" })],
    [
      "segments that are not a list",
      (value: Record<string, unknown>) => ({ ...value, segments: {} }),
    ],
  ])("rejects %s", async (_name, change) => {
    await expect(
      repository(rows(change(begun()))).beginContextExtractionWindow(window),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([
    [{ outcome: "already_recorded", factsReturned: 1 }],
    [{ outcome: "already_recorded", factsReturned: -1, factsKept: 0 }],
    [{ outcome: "stale", aiRunId: ids.run }],
    [{ outcome: "begin" }],
  ])("rejects the drifted answer %j", async (answer) => {
    await expect(
      repository(rows(answer)).beginContextExtractionWindow(window),
    ).rejects.toThrow(fixedMessage);
  });

  it("refuses a window number outside 1 to 30 before the statement", async () => {
    const execute = rows({ outcome: "stale" });
    for (const windowNumber of [0, 31, 1.5])
      await expect(
        repository(execute).beginContextExtractionWindow({
          ...window,
          windowNumber,
        }),
      ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("record", () => {
  it("sends the facts and the counts as JSON with only the keys the door takes", async () => {
    const execute = rows({
      outcome: "recorded",
      factsReturned: 2,
      factsKept: 1,
    });
    const polluted = {
      ...succeededCommand,
      result: {
        ...succeededCommand.result,
        facts: [
          {
            ...(
              succeededCommand.result as {
                facts: readonly Record<string, unknown>[];
              }
            ).facts[0],
            extra: "dropped",
            quotes: [
              { segmentPosition: 2, quote: secretQuote, extra: "dropped" },
            ],
          },
        ],
      },
    } as unknown as RecordContextExtractionWindowCommand;
    const result =
      await repository(execute).recordContextExtractionWindow(polluted);
    expect(result).toStrictEqual({
      outcome: "recorded",
      factsReturned: 2,
      factsKept: 1,
    });
    const values = callValues(execute);
    expect(values[0]).toBe(ids.extraction);
    expect(values[1]).toBe(runId);
    expect(values[2]).toBe(2);
    expect(values[3]).toBe(ids.run);
    expect(values[4]).toBe("succeeded");
    expect(values[5]).toBeNull();
    expect(values[6]).toBeNull();
    expect(JSON.parse(values[7] as string)).toStrictEqual([
      {
        scope: "role",
        roleId: ids.role,
        sectionKey: "must_have",
        subject: "organisation",
        statement: secretText,
        quotes: [{ quote: secretQuote, segmentPosition: 2 }],
      },
    ]);
    expect(JSON.parse(values[8] as string)).toStrictEqual({
      returned: 2,
      unquoted: 1,
      scope: 0,
      refused: 0,
      privateIndividual: 0,
      duplicate: 0,
    });
    expect(values.slice(9)).toStrictEqual([
      100,
      50,
      "reported",
      "resp_1",
      1234,
      "calculated",
    ]);
    const statement = statementOf(execute);
    expect(statement).toContain("private.record_context_extraction_window(");
    expect(statement).not.toContain(secretText);
    expect(statement).not.toContain(secretQuote);
  });

  it("sends a failed call with its code, no facts, no counts and no amount", async () => {
    const execute = rows({ outcome: "retry" });
    expect(
      await repository(execute).recordContextExtractionWindow(failedCommand),
    ).toStrictEqual({ outcome: "retry" });
    expect(callValues(execute)).toStrictEqual([
      ids.extraction,
      runId,
      2,
      ids.run,
      "failed",
      "provider_timeout",
      true,
      null,
      null,
      0,
      0,
      "unknown",
      null,
      null,
      "unknown",
    ]);
  });

  it("sends an unpriced call with no amount", async () => {
    const execute = rows({
      outcome: "recorded",
      factsReturned: 0,
      factsKept: 0,
    });
    await repository(execute).recordContextExtractionWindow({
      ...succeededCommand,
      cost: { status: "unpriced" },
    });
    const values = callValues(execute);
    expect(values[13]).toBeNull();
    expect(values[14]).toBe("unpriced");
  });

  it.each([
    [{ outcome: "recorded", factsReturned: 2, factsKept: 1 }],
    [{ outcome: "already_recorded", factsReturned: 2, factsKept: 1 }],
    [{ outcome: "retry" }],
    [{ outcome: "failed" }],
    [{ outcome: "stale" }],
    [{ outcome: "item_unavailable" }],
    [{ outcome: "not_found" }],
    [{ outcome: "invalid_request" }],
  ])("parses %j", async (answer) => {
    expect(
      await repository(rows(answer)).recordContextExtractionWindow(
        failedCommand,
      ),
    ).toStrictEqual(answer);
  });

  it.each([
    [{ outcome: "recorded", factsReturned: 2 }],
    [{ outcome: "recorded", factsReturned: 2, factsKept: "1" }],
    [{ outcome: "retry", factsReturned: 0 }],
    [{ outcome: "recorded!" }],
    [[]],
  ])("rejects the drifted answer %j", async (answer) => {
    await expect(
      repository(rows(answer)).recordContextExtractionWindow(failedCommand),
    ).rejects.toThrow(fixedMessage);
  });

  it("refuses tokens or a window number the door could not take before the statement", async () => {
    const execute = rows({ outcome: "retry" });
    for (const bad of [
      { ...failedCommand, inputTokenCount: -1 },
      { ...failedCommand, outputTokenCount: 1.5 },
      { ...failedCommand, windowNumber: 0 },
      { ...failedCommand, windowNumber: 31 },
      { ...failedCommand, aiRunId: "x" },
      { ...failedCommand, workflowRunId: "" },
      {
        ...succeededCommand,
        cost: { status: "calculated", costMicroUsd: 1.5 },
      },
    ] as RecordContextExtractionWindowCommand[])
      await expect(
        repository(execute).recordContextExtractionWindow(bad),
      ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("complete, dead-letter, requeue and retry", () => {
  it("sends the ids and parses a completion", async () => {
    const execute = rows({
      outcome: "extracted",
      factsReturned: 4,
      factsKept: 3,
      buildRequestCount: 2,
    });
    expect(
      await repository(execute).completeContextItemExtraction({
        extractionId: ids.extraction,
        workflowRunId: runId,
        correlationId: ids.correlation,
      }),
    ).toStrictEqual({
      outcome: "extracted",
      factsReturned: 4,
      factsKept: 3,
      buildRequestCount: 2,
    });
    expect(callValues(execute)).toStrictEqual([
      ids.extraction,
      runId,
      ids.correlation,
    ]);
    expect(statementOf(execute)).toContain(
      "private.complete_context_item_extraction(",
    );
  });

  it.each([
    [
      {
        outcome: "replayed",
        factsReturned: 4,
        factsKept: 3,
        buildRequestCount: 2,
      },
      true,
    ],
    [{ outcome: "windows_pending" }, true],
    [{ outcome: "stale" }, true],
    [{ outcome: "item_unavailable" }, true],
    [{ outcome: "not_found" }, true],
    [{ outcome: "invalid_request" }, true],
    [{ outcome: "extracted", factsReturned: 4, factsKept: 3 }, false],
    [{ outcome: "windows_pending", factsKept: 0 }, false],
    [{ outcome: "done" }, false],
  ])("parses or refuses the completion %j", async (answer, accepted) => {
    const call = repository(rows(answer)).completeContextItemExtraction({
      extractionId: ids.extraction,
      workflowRunId: runId,
      correlationId: ids.correlation,
    });
    if (accepted) expect(await call).toStrictEqual(answer);
    else await expect(call).rejects.toThrow(fixedMessage);
  });

  it("sends the item and run to the dead-letter door", async () => {
    const execute = rows({
      outcome: "dead_lettered",
      extractionId: ids.extraction,
    });
    expect(
      await repository(execute).deadLetterContextItemExtraction({
        itemId: ids.item,
        workflowRunId: runId,
      }),
    ).toStrictEqual({ outcome: "dead_lettered", extractionId: ids.extraction });
    expect(callValues(execute)).toStrictEqual([ids.item, runId]);
    expect(statementOf(execute)).toContain(
      "private.dead_letter_context_item_extraction(",
    );
  });

  it.each([
    [{ outcome: "replayed", extractionId: ids.extraction }, true],
    [{ outcome: "not_eligible" }, true],
    [{ outcome: "not_found" }, true],
    [{ outcome: "invalid_request" }, true],
    [{ outcome: "dead_lettered" }, false],
    [{ outcome: "not_eligible", extractionId: ids.extraction }, false],
  ])(
    "parses or refuses the dead-letter answer %j",
    async (answer, accepted) => {
      const call = repository(rows(answer)).deadLetterContextItemExtraction({
        itemId: ids.item,
        workflowRunId: runId,
      });
      if (accepted) expect(await call).toStrictEqual(answer);
      else await expect(call).rejects.toThrow(fixedMessage);
    },
  );

  it("sends the limit to the sweep door and parses its counts", async () => {
    const execute = rows({
      outcome: "requeued",
      queuedCount: 2,
      redispatchedCount: 1,
      hasMore: true,
    });
    expect(
      await repository(execute).requeueContextItemExtractions({
        limit: 100,
        correlationId: ids.correlation,
      }),
    ).toStrictEqual({
      outcome: "requeued",
      queuedCount: 2,
      redispatchedCount: 1,
      hasMore: true,
    });
    expect(callValues(execute)).toStrictEqual([100, ids.correlation]);
    expect(statementOf(execute)).toContain(
      "private.requeue_context_item_extractions(",
    );
  });

  it.each([
    [{ outcome: "requeued", queuedCount: 0, redispatchedCount: 0 }],
    [
      {
        outcome: "requeued",
        queuedCount: 0,
        redispatchedCount: 0,
        hasMore: "no",
      },
    ],
    [
      {
        outcome: "requeued",
        queuedCount: -1,
        redispatchedCount: 0,
        hasMore: false,
      },
    ],
    [{ outcome: "not_found" }],
  ])("rejects the drifted sweep answer %j", async (answer) => {
    await expect(
      repository(rows(answer)).requeueContextItemExtractions({
        limit: 1,
        correlationId: ids.correlation,
      }),
    ).rejects.toThrow(fixedMessage);
  });

  it("refuses a limit the door would refuse before the statement", async () => {
    const execute = rows({ outcome: "invalid_request" });
    for (const limit of [0, 101, 1.5])
      await expect(
        repository(execute).requeueContextItemExtractions({
          limit,
          correlationId: ids.correlation,
        }),
      ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends the Member pair and the item to the retry door", async () => {
    const execute = rows({
      outcome: "queued",
      itemId: ids.item,
      extractionId: ids.extraction,
      attemptNumber: 2,
      outboxEventId: ids.outbox,
    });
    expect(
      await repository(execute).retryContextItemExtraction(actor, {
        itemId: ids.item,
        correlationId: ids.correlation,
      }),
    ).toStrictEqual({
      outcome: "queued",
      itemId: ids.item,
      extractionId: ids.extraction,
      attemptNumber: 2,
      outboxEventId: ids.outbox,
    });
    expect(callValues(execute)).toStrictEqual([
      ids.member,
      ids.user,
      ids.item,
      ids.correlation,
    ]);
    expect(statementOf(execute)).toContain(
      "private.retry_context_item_extraction(",
    );
  });

  it.each([
    [{ outcome: "already_queued", itemId: ids.item }, true],
    [{ outcome: "already_extracted", itemId: ids.item }, true],
    [{ outcome: "not_found" }, true],
    [{ outcome: "not_extractable" }, true],
    [{ outcome: "invalid_request" }, true],
    [{ outcome: "actor_forbidden" }, true],
    [{ outcome: "queued", itemId: ids.item }, false],
    [{ outcome: "already_queued" }, false],
    [{ outcome: "forbidden" }, false],
  ])("parses or refuses the retry answer %j", async (answer, accepted) => {
    const call = repository(rows(answer)).retryContextItemExtraction(actor, {
      itemId: ids.item,
      correlationId: ids.correlation,
    });
    if (accepted) expect(await call).toStrictEqual(answer);
    else await expect(call).rejects.toThrow(fixedMessage);
  });

  it("refuses a malformed Member or item before the statement", async () => {
    const execute = rows({ outcome: "not_found" });
    await expect(
      repository(execute).retryContextItemExtraction(
        { ...actor, actorMemberId: "x" },
        { itemId: ids.item, correlationId: ids.correlation },
      ),
    ).rejects.toThrow(fixedMessage);
    await expect(
      repository(execute).retryContextItemExtraction(actor, {
        itemId: "x",
        correlationId: ids.correlation,
      }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("failures", () => {
  it("replaces whatever the database said with the fixed error and keeps no cause", async () => {
    const execute = vi
      .fn()
      .mockRejectedValue(new Error(`violates the row ${secretText}`));
    const caught: unknown = await repository(execute)
      .startContextItemExtraction(start)
      .then(
        () => null,
        (reason: unknown) => reason,
      );
    if (!(caught instanceof Error)) throw new Error("expected a rejection");
    expect(caught.message).toBe(fixedMessage);
    expect(caught.cause).toBeUndefined();
    expect(JSON.stringify(caught)).not.toContain(secretText);
  });

  it("rejects a statement that returns no row or two", async () => {
    for (const result of [
      [],
      [{ value: { outcome: "stale" } }, { value: { outcome: "stale" } }],
    ])
      await expect(
        repository(
          vi.fn().mockResolvedValue(result),
        ).beginContextExtractionWindow(window),
      ).rejects.toThrow(fixedMessage);
  });
});

describe("the runtime gates", () => {
  beforeEach(() => {
    prisma.query.mockReset();
    prisma.disconnect.mockClear();
  });
  const url = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
  const workerDoors = (database: ReturnType<typeof createDatabase>) => [
    database.startContextItemExtraction(start),
    database.beginContextExtractionWindow(window),
    database.recordContextExtractionWindow(failedCommand),
    database.completeContextItemExtraction({
      extractionId: ids.extraction,
      workflowRunId: runId,
      correlationId: ids.correlation,
    }),
    database.deadLetterContextItemExtraction({
      itemId: ids.item,
      workflowRunId: runId,
    }),
    database.requeueContextItemExtractions({
      limit: 1,
      correlationId: ids.correlation,
    }),
  ];
  const webDoors = (database: ReturnType<typeof createDatabase>) => [
    database.retryContextItemExtraction(actor, {
      itemId: ids.item,
      correlationId: ids.correlation,
    }),
  ];

  it("keeps the six extraction doors to the worker runtime", async () => {
    for (const runtime of [
      "web",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const door of workerDoors(database))
        await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("keeps the Member retry to the web runtime", async () => {
    for (const runtime of [
      "worker",
      "worker-readiness",
      "web-readiness",
    ] as const) {
      const database = createDatabase(url, { runtime });
      for (const door of webDoors(database))
        await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
      await database.close();
    }
    expect(prisma.query).not.toHaveBeenCalled();
  });

  it("refuses every door on a closed handle", async () => {
    const closedWorker = createDatabase(url, { runtime: "worker" });
    await closedWorker.close();
    for (const door of workerDoors(closedWorker))
      await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
    const closedWeb = createDatabase(url, { runtime: "web" });
    await closedWeb.close();
    for (const door of webDoors(closedWeb))
      await expect(door).rejects.toBeInstanceOf(RuntimeDatabaseError);
    expect(prisma.query).not.toHaveBeenCalled();
  });
});
