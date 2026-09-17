import { describe, expect, it, vi } from "vitest";

import type {
  AcceptReplyHandoffCommand,
  ListReplyHandoffsDueForTriageQuery,
} from "@provena/application";

import {
  createTriageIntakeRepository,
  type TriageIntakeQueryExecutor,
} from "../src/triage-intake-repository.ts";

const safeDatabaseError = "The runtime database is unavailable.";

const ids = {
  correlation: "88888888-8888-4888-8888-888888888888",
  message: "11111111-1111-4111-8111-111111111111",
  other: "22222222-2222-4222-8222-222222222222",
} as const;

const now = new Date("2026-09-17T10:00:00.000Z");

const accept: AcceptReplyHandoffCommand = Object.freeze({
  classifierEnabled: true,
  correlationId: ids.correlation,
  dispatchGeneration: 2,
  messageId: ids.message,
  now,
});

const due: ListReplyHandoffsDueForTriageQuery = Object.freeze({
  limit: 2,
  now,
});

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createTriageIntakeRepository(
      execute as unknown as TriageIntakeQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

function sql(execute: ReturnType<typeof vi.fn>) {
  return (execute.mock.calls[0]?.[0] as TemplateStringsArray).join("?");
}

function acceptRow(overrides: Record<string, unknown> = {}) {
  return {
    acknowledgement: "accepted",
    classificationState: "requested",
    dispatchGeneration: 2,
    outcome: "accepted",
    ...overrides,
  };
}

describe("createTriageIntakeRepository.acceptReplyHandoff", () => {
  it("sends exact typed arguments and echoes the generation", async () => {
    const { execute, port } = repository([acceptRow()]);

    await expect(port.acceptReplyHandoff(accept)).resolves.toStrictEqual({
      acknowledgement: "accepted",
      classificationState: "requested",
      dispatchGeneration: 2,
      outcome: "accepted",
    });
    expect(sql(execute)).toContain("from private.accept_reply_handoff(");
    expect(sql(execute)).toContain("?::pg_catalog.int4");
    expect(sql(execute)).toContain("?::pg_catalog.timestamptz");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.message,
      2,
      true,
      now,
      ids.correlation,
    ]);
  });

  it.each([
    ["accepted", "stale_generation", "not_enabled"],
    ["already_accepted", "already_accepted", "labelled"],
    ["already_accepted", "stale_generation", "awaiting_content"],
    ["accepted", "not_found", "not_requested"],
  ])(
    "records %s with acknowledgement %s separately",
    async (outcome, acknowledgement, classificationState) => {
      const { port } = repository([
        acceptRow({ acknowledgement, classificationState, outcome }),
      ]);

      await expect(port.acceptReplyHandoff(accept)).resolves.toStrictEqual({
        acknowledgement,
        classificationState,
        dispatchGeneration: 2,
        outcome,
      });
    },
  );

  it("maps a missing reply", async () => {
    const { port } = repository([
      acceptRow({
        acknowledgement: "not_found",
        classificationState: null,
        outcome: "not_found",
      }),
    ]);

    await expect(port.acceptReplyHandoff(accept)).resolves.toStrictEqual({
      acknowledgement: "not_found",
      classificationState: null,
      dispatchGeneration: 2,
      outcome: "not_found",
    });
  });

  it("accepts a handoff with no published generation and acknowledges nothing", async () => {
    const { execute, port } = repository([
      acceptRow({
        acknowledgement: "stale_generation",
        classificationState: "not_enabled",
        dispatchGeneration: null,
      }),
    ]);

    await expect(
      port.acceptReplyHandoff({ ...accept, dispatchGeneration: null }),
    ).resolves.toStrictEqual({
      acknowledgement: "stale_generation",
      classificationState: "not_enabled",
      dispatchGeneration: null,
      outcome: "accepted",
    });
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.message,
      null,
      true,
      now,
      ids.correlation,
    ]);
  });

  it.each([
    [
      "an acknowledgement",
      [acceptRow({ acknowledgement: "accepted", dispatchGeneration: null })],
    ],
    ["a generation it was not given", [acceptRow()]],
  ])(
    "fails closed on %s without a published generation",
    async (_name, rows) => {
      const { port } = repository(rows);

      await expect(
        port.acceptReplyHandoff({ ...accept, dispatchGeneration: null }),
      ).rejects.toThrow(safeDatabaseError);
    },
  );

  it("answers a message id that is not a UUID as not found without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.acceptReplyHandoff({ ...accept, messageId: "nope" }),
    ).resolves.toStrictEqual({
      acknowledgement: "not_found",
      classificationState: null,
      dispatchGeneration: 2,
      outcome: "not_found",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a zero generation", { dispatchGeneration: 0 }],
    ["a fractional generation", { dispatchGeneration: 1.5 }],
    ["a generation beyond an integer", { dispatchGeneration: 2_147_483_648 }],
    ["a malformed correlation", { correlationId: "nope" }],
    ["an invalid clock", { now: new Date(Number.NaN) }],
  ])("refuses %s without querying", async (_name, overrides) => {
    const { execute, port } = repository([]);

    await expect(
      port.acceptReplyHandoff({ ...accept, ...overrides }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", [acceptRow({ outcome: "queued" })]],
    ["an unknown acknowledgement", [acceptRow({ acknowledgement: "ok" })]],
    [
      "an unknown classification state",
      [acceptRow({ classificationState: "done" })],
    ],
    [
      "a found reply without a state",
      [acceptRow({ classificationState: null })],
    ],
    [
      "a missing reply with a state",
      [acceptRow({ acknowledgement: "not_found", outcome: "not_found" })],
    ],
    [
      "a missing reply that was acknowledged",
      [
        acceptRow({
          acknowledgement: "accepted",
          classificationState: null,
          outcome: "not_found",
        }),
      ],
    ],
    ["another generation", [acceptRow({ dispatchGeneration: 1 })]],
    ["an extra key", [{ ...acceptRow(), extra: true }]],
    ["a missing key", [{ outcome: "accepted" }]],
    ["no row", []],
    ["two rows", [acceptRow(), acceptRow()]],
    ["a non-array", acceptRow()],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.acceptReplyHandoff(accept)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("hides the driver error", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("password=secret"));
    const port = createTriageIntakeRepository(
      execute as unknown as TriageIntakeQueryExecutor,
      () => new Error(safeDatabaseError),
    );

    await expect(port.acceptReplyHandoff(accept)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("createTriageIntakeRepository.listReplyHandoffsDueForTriage", () => {
  it("sends the limit and clock and maps each handoff, published or not", async () => {
    const { execute, port } = repository([
      { dispatchGeneration: 3, messageId: ids.message },
      { dispatchGeneration: null, messageId: ids.other },
    ]);

    await expect(
      port.listReplyHandoffsDueForTriage(due),
    ).resolves.toStrictEqual([
      { dispatchGeneration: 3, messageId: ids.message },
      { dispatchGeneration: null, messageId: ids.other },
    ]);
    expect(sql(execute)).toContain(
      "from private.list_reply_handoffs_due_for_triage(",
    );
    expect(sql(execute)).toContain("?::pg_catalog.timestamptz");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([2, now]);
  });

  it("maps an empty list", async () => {
    const { port } = repository([]);

    await expect(
      port.listReplyHandoffsDueForTriage(due),
    ).resolves.toStrictEqual([]);
  });

  it.each([
    ["an empty limit", { limit: 0 }],
    ["a limit over 50", { limit: 51 }],
    ["a fractional limit", { limit: 1.5 }],
    ["an invalid clock", { now: new Date(Number.NaN) }],
  ])("refuses %s without querying", async (_name, overrides) => {
    const { execute, port } = repository([]);

    await expect(
      port.listReplyHandoffsDueForTriage({ ...due, ...overrides }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  const row = { dispatchGeneration: 1, messageId: ids.message };

  it.each([
    ["more rows than the limit", [row, { ...row, messageId: ids.other }, row]],
    ["a repeated reply", [row, row]],
    [
      "an uppercase message id",
      [{ ...row, messageId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" }],
    ],
    ["a zero generation", [{ ...row, dispatchGeneration: 0 }]],
    ["an extra key", [{ ...row, outcome: "accepted" }]],
    ["a missing generation", [{ messageId: ids.message }]],
    ["a non-array", row],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.listReplyHandoffsDueForTriage(due)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});
