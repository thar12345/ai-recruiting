import { describe, expect, it, vi } from "vitest";

import type {
  CompleteReplyClassificationCommand,
  FailReplyClassificationCommand,
  RequestReplyClassificationCommand,
} from "@provena/application";

import {
  createTriageClassificationRepository,
  type TriageClassificationQueryExecutor,
} from "../src/triage-classification-repository.ts";

const safeDatabaseError = "The runtime database is unavailable.";

const ids = {
  aiRun: "66666666-6666-4666-8666-666666666666",
  authUser: "11111111-1111-4111-8111-111111111111",
  claim: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  company: "77777777-7777-4777-8777-777777777777",
  correlation: "88888888-8888-4888-8888-888888888888",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  member: "22222222-2222-4222-8222-222222222222",
  message: "33333333-3333-4333-8333-333333333333",
  other: "44444444-4444-4444-8444-444444444444",
  outbox: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  prompt: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
} as const;

const actor = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
});

const retry: RequestReplyClassificationCommand = Object.freeze({
  actor,
  classifierEnabled: true,
  correlationId: ids.correlation,
  messageId: ids.message,
  triggerKind: "retry",
});

const contentArrived: RequestReplyClassificationCommand = Object.freeze({
  classifierEnabled: false,
  correlationId: ids.correlation,
  messageId: ids.message,
  triggerKind: "content_arrived",
});

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createTriageClassificationRepository(
      execute as unknown as TriageClassificationQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

function sql(execute: ReturnType<typeof vi.fn>) {
  return (execute.mock.calls[0]?.[0] as TemplateStringsArray).join("?");
}

function requestRow(overrides: Record<string, unknown> = {}) {
  return {
    aiRunId: ids.aiRun,
    attemptNumber: 2,
    jobId: ids.job,
    outboxEventId: ids.outbox,
    outcome: "requested",
    ...overrides,
  };
}

const refusalRow = (outcome: string) =>
  requestRow({
    aiRunId: null,
    attemptNumber: null,
    jobId: null,
    outboxEventId: null,
    outcome,
  });

describe("requestReplyClassification", () => {
  it("sends a Member's retry to the web function", async () => {
    const { execute, port } = repository([requestRow()]);

    await expect(port.requestReplyClassification(retry)).resolves.toStrictEqual(
      {
        aiRunId: ids.aiRun,
        attemptNumber: 2,
        jobId: ids.job,
        outboxEventId: ids.outbox,
        outcome: "requested",
      },
    );
    expect(sql(execute)).toContain(
      "from private.request_reply_classification(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.message,
      true,
      ids.correlation,
    ]);
  });

  it("sends content arrival to the worker function", async () => {
    const { execute, port } = repository([requestRow()]);

    await port.requestReplyClassification(contentArrived);
    expect(sql(execute)).toContain(
      "from private.request_reply_classification_for_content(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.message,
      false,
      ids.correlation,
    ]);
  });

  it.each([
    "actor_forbidden",
    "already_labelled",
    "classification_in_progress",
    "content_unavailable",
    "label_set_by_member",
    "not_enabled",
    "not_found",
    "prompt_unavailable",
    "publication_failed",
    "reply_unmatched",
    "retry_limit_reached",
  ])("carries the %s refusal through", async (outcome) => {
    const { port } = repository([refusalRow(outcome)]);

    await expect(port.requestReplyClassification(retry)).resolves.toStrictEqual(
      { outcome },
    );
  });

  it.each(["actor_forbidden", "retry_limit_reached"])(
    "fails closed when the worker path answers %s",
    async (outcome) => {
      const { port } = repository([refusalRow(outcome)]);

      await expect(
        port.requestReplyClassification(contentArrived),
      ).rejects.toThrow(safeDatabaseError);
    },
  );

  it("refuses a malformed actor or message without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.requestReplyClassification({
        ...retry,
        actor: { ...actor, actorMemberId: "nope" },
      }),
    ).resolves.toStrictEqual({ outcome: "actor_forbidden" });
    await expect(
      port.requestReplyClassification({ ...retry, messageId: "nope" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await expect(
      port.requestReplyClassification({ ...contentArrived, messageId: "nope" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    await expect(
      port.requestReplyClassification({ ...retry, correlationId: "nope" }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown outcome", [requestRow({ outcome: "queued" })]],
    ["a refusal carrying a job", [requestRow({ outcome: "not_found" })]],
    ["a zero attempt", [requestRow({ attemptNumber: 0 })]],
    [
      "a bigint attempt out of range",
      [requestRow({ attemptNumber: 2n ** 60n })],
    ],
    ["a missing job", [requestRow({ jobId: null })]],
    ["an extra key", [{ ...requestRow(), extra: 1 }]],
    ["two rows", [requestRow(), requestRow()]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.requestReplyClassification(retry)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

const leaseExpiresAt = new Date("2026-09-17T10:02:00.000Z");

function message(overrides: Record<string, unknown> = {}) {
  return {
    body: "Happy to talk.",
    direction: "inbound",
    isLatestReply: true,
    occurredAt: "2026-09-17T09:59:00.123456+00:00",
    senderKind: "candidate",
    ...overrides,
  };
}

const outbound = message({
  body: null,
  direction: "outbound",
  isLatestReply: false,
  occurredAt: "2026-09-10T09:00:00+00:00",
  senderKind: "mailbox",
});

function claimRow(overrides: Record<string, unknown> = {}) {
  return {
    aiRunId: ids.aiRun,
    claimToken: ids.claim,
    companyId: ids.company,
    input: {
      companyName: "Warp",
      messages: [outbound, message()],
      roleTitle: "Staff Platform Engineer",
    },
    jobId: ids.job,
    leaseExpiresAt,
    messageId: ids.message,
    model: "gpt-5.6-luna",
    outcome: "claimed",
    outputSchema: { type: "object" },
    promptTemplate: "Label the reply.",
    promptVersionId: ids.prompt,
    ...overrides,
  };
}

const emptyClaim = {
  aiRunId: null,
  claimToken: null,
  companyId: null,
  input: null,
  jobId: null,
  leaseExpiresAt: null,
  messageId: null,
  model: null,
  outputSchema: null,
  promptTemplate: null,
  promptVersionId: null,
};

describe("claimReplyClassification", () => {
  it("maps a claim and reloads the thread input", async () => {
    const { execute, port } = repository([claimRow()]);

    await expect(
      port.claimReplyClassification({ jobId: ids.job.toUpperCase() }),
    ).resolves.toStrictEqual({
      claim: {
        aiRunId: ids.aiRun,
        claimToken: ids.claim,
        companyId: ids.company,
        input: {
          companyName: "Warp",
          messages: [outbound, message()],
          roleTitle: "Staff Platform Engineer",
        },
        jobId: ids.job,
        jsonSchema: { type: "object" },
        leaseExpiresAt: "2026-09-17T10:02:00.000Z",
        messageId: ids.message,
        model: "gpt-5.6-luna",
        promptTemplate: "Label the reply.",
        promptVersionId: ids.prompt,
      },
      outcome: "claimed",
    });
    expect(sql(execute)).toContain("from private.claim_reply_classification(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([ids.job]);
  });

  it.each(["not_found", "stale"])("maps %s", async (outcome) => {
    const { port } = repository([
      { ...emptyClaim, jobId: outcome === "stale" ? ids.job : null, outcome },
    ]);

    await expect(
      port.claimReplyClassification({ jobId: ids.job }),
    ).resolves.toStrictEqual({ outcome });
  });

  it("maps busy to the lease expiry", async () => {
    const { port } = repository([
      { ...emptyClaim, jobId: ids.job, leaseExpiresAt, outcome: "busy" },
    ]);

    await expect(
      port.claimReplyClassification({ jobId: ids.job }),
    ).resolves.toStrictEqual({
      outcome: "busy",
      retryAt: "2026-09-17T10:02:00.000Z",
    });
  });

  it("answers a malformed job id as not found without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.claimReplyClassification({ jobId: "nope" }),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  const input = claimRow().input;
  it.each([
    ["an unknown outcome", claimRow({ outcome: "already_completed" })],
    ["busy without a lease", { ...emptyClaim, outcome: "busy" }],
    ["stale with a lease", { ...emptyClaim, leaseExpiresAt, outcome: "stale" }],
    ["another job", claimRow({ jobId: ids.other })],
    ["a missing token", claimRow({ claimToken: null })],
    ["an empty model", claimRow({ model: "" })],
    ["an empty template", claimRow({ promptTemplate: "" })],
    ["a non-object schema", claimRow({ outputSchema: "schema" })],
    ["a string lease", claimRow({ leaseExpiresAt: "2026-09-17" })],
    [
      "an input with an address",
      claimRow({ input: { ...input, from: "a@b" } }),
    ],
    [
      "an input without messages",
      claimRow({ input: { ...input, messages: [] } }),
    ],
    [
      "a message with a header",
      claimRow({ input: { ...input, messages: [{ ...message(), to: "x" }] } }),
    ],
    [
      "an unknown sender kind",
      claimRow({
        input: { ...input, messages: [message({ senderKind: "provider" })] },
      }),
    ],
    [
      "an unparseable time",
      claimRow({
        input: { ...input, messages: [message({ occurredAt: "yesterday" })] },
      }),
    ],
    [
      "no latest reply",
      claimRow({
        input: { ...input, messages: [message({ isLatestReply: false })] },
      }),
    ],
    [
      "a latest reply that is not last",
      claimRow({ input: { ...input, messages: [message(), outbound] } }),
    ],
    [
      "an outbound latest reply",
      claimRow({
        input: {
          ...input,
          messages: [{ ...outbound, isLatestReply: true }],
        },
      }),
    ],
    ["two rows", [claimRow(), claimRow()]],
  ])("fails closed on %s", async (_name, row) => {
    const { port } = repository(Array.isArray(row) ? row : [row]);

    await expect(
      port.claimReplyClassification({ jobId: ids.job }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

const complete: CompleteReplyClassificationCommand = Object.freeze({
  aiRunId: ids.aiRun,
  claimToken: ids.claim,
  cost: { costMicroUsd: 2_500, status: "calculated" as const },
  inputTokenCount: 120,
  jobId: ids.job,
  label: "interested",
  outputTokenCount: 20,
  rationale: "Asks to schedule a call next week.",
});

describe("completeReplyClassification", () => {
  it.each([true, false])(
    "maps completed with labelApplied %s",
    async (labelApplied) => {
      const { execute, port } = repository([
        { labelApplied, outcome: "completed" },
      ]);

      await expect(
        port.completeReplyClassification(complete),
      ).resolves.toStrictEqual({ labelApplied, outcome: "completed" });
      expect(sql(execute)).toContain("?::app.reply_label");
      expect(sql(execute)).toContain("?::pg_catalog.int8");
      expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
        ids.job,
        ids.aiRun,
        ids.claim,
        "interested",
        "Asks to schedule a call next week.",
        120,
        20,
        2_500,
        "calculated",
      ]);
    },
  );

  it.each(["unpriced", "unknown"] as const)(
    "sends no amount for a %s run",
    async (status) => {
      const { execute, port } = repository([
        { labelApplied: true, outcome: "completed" },
      ]);

      await port.completeReplyClassification({
        ...complete,
        cost: { status },
      });

      expect(execute.mock.calls[0]?.slice(-2)).toStrictEqual([null, status]);
    },
  );

  it.each(["not_found", "recoverable", "replayed", "stale"])(
    "maps %s",
    async (outcome) => {
      const { port } = repository([{ labelApplied: null, outcome }]);

      await expect(
        port.completeReplyClassification(complete),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it.each([
    ["a malformed token", { claimToken: "nope" }],
    ["an unknown label", { label: "maybe" }],
    ["an unnormalised rationale", { rationale: " Two  spaces. " }],
    ["an empty rationale", { rationale: "" }],
    ["a long rationale", { rationale: "x".repeat(201) }],
    ["a negative count", { inputTokenCount: -1 }],
    [
      "a fractional cost",
      { cost: { costMicroUsd: 0.5, status: "calculated" } },
    ],
    ["a calculated cost with no amount", { cost: { status: "calculated" } }],
    ["a negative cost", { cost: { costMicroUsd: -1, status: "calculated" } }],
    ["an unknown cost status", { cost: { status: "estimated" } }],
  ])("answers %s as stale without querying", async (_name, overrides) => {
    const { execute, port } = repository([]);

    await expect(
      port.completeReplyClassification({
        ...complete,
        ...overrides,
      } as CompleteReplyClassificationCommand),
    ).resolves.toStrictEqual({ outcome: "stale" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "completed without a flag",
      [{ labelApplied: null, outcome: "completed" }],
    ],
    ["a refusal with a flag", [{ labelApplied: false, outcome: "stale" }]],
    ["an unknown outcome", [{ labelApplied: null, outcome: "failed" }]],
    ["a missing key", [{ outcome: "completed" }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.completeReplyClassification(complete)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

const failure: FailReplyClassificationCommand = Object.freeze({
  aiRunId: ids.aiRun,
  claimToken: ids.claim,
  errorCode: "provider_timeout",
  jobId: ids.job,
  retryable: true,
});

describe("failReplyClassification", () => {
  it.each(["failed", "not_found", "recoverable", "replayed", "stale"])(
    "maps %s",
    async (outcome) => {
      const { execute, port } = repository([{ outcome }]);

      await expect(
        port.failReplyClassification(failure),
      ).resolves.toStrictEqual({ outcome });
      expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
        ids.job,
        ids.aiRun,
        ids.claim,
        "provider_timeout",
        true,
      ]);
    },
  );

  it.each(["workflow_retries_exhausted", "prompt_unavailable", "made_up"])(
    "refuses the %s code without querying",
    async (errorCode) => {
      const { execute, port } = repository([]);

      await expect(
        port.failReplyClassification({
          ...failure,
          errorCode,
        } as unknown as FailReplyClassificationCommand),
      ).resolves.toStrictEqual({ outcome: "not_found" });
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["an unknown outcome", [{ outcome: "dead_lettered" }]],
    ["an extra key", [{ outcome: "failed", retryAt: null }]],
    ["no row", []],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.failReplyClassification(failure)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("deadLetterReplyClassification", () => {
  it("maps busy to the lease expiry", async () => {
    const { execute, port } = repository([
      { outcome: "busy", retryAt: leaseExpiresAt },
    ]);

    await expect(
      port.deadLetterReplyClassification(ids.job),
    ).resolves.toStrictEqual({
      outcome: "busy",
      retryAt: "2026-09-17T10:02:00.000Z",
    });
    expect(sql(execute)).toContain(
      "from private.dead_letter_reply_classification(",
    );
  });

  it.each(["dead_lettered", "not_found", "replayed"])(
    "maps %s",
    async (outcome) => {
      const { port } = repository([{ outcome, retryAt: null }]);

      await expect(
        port.deadLetterReplyClassification(ids.job),
      ).resolves.toStrictEqual({ outcome });
    },
  );

  it("answers a malformed job id as not found without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.deadLetterReplyClassification("nope"),
    ).resolves.toStrictEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["busy without a time", [{ outcome: "busy", retryAt: null }]],
    [
      "a settled row with a time",
      [{ outcome: "replayed", retryAt: leaseExpiresAt }],
    ],
    ["an unknown outcome", [{ outcome: "failed", retryAt: null }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.deadLetterReplyClassification(ids.job)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("listRepliesDueForClassification", () => {
  it("returns the due message ids in order", async () => {
    const { execute, port } = repository([
      { messageId: ids.message },
      { messageId: ids.other },
    ]);

    await expect(
      port.listRepliesDueForClassification({
        classifierEnabled: true,
        limit: 2,
      }),
    ).resolves.toStrictEqual([ids.message, ids.other]);
    expect(sql(execute)).toContain(
      "from private.list_replies_due_for_classification(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([2, true]);
  });

  it.each([0, 51, 1.5])("refuses limit %s without querying", async (limit) => {
    const { execute, port } = repository([]);

    await expect(
      port.listRepliesDueForClassification({ classifierEnabled: true, limit }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "more rows than the limit",
      [{ messageId: ids.message }, { messageId: ids.other }],
    ],
    ["a repeated id", [{ messageId: ids.message }, { messageId: ids.message }]],
    ["a malformed id", [{ messageId: "nope" }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(
      port.listRepliesDueForClassification({
        classifierEnabled: false,
        limit: rows.length === 2 && _name.startsWith("more") ? 1 : 2,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });
});
