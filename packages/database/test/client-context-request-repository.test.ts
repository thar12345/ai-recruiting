import { describe, expect, it, vi } from "vitest";

import { createClientContextRequestRepository } from "../src/client-context-request-repository.ts";

const memberId = "10000000-0000-4000-8000-000000000001";
const authUserId = "10000000-0000-4000-8000-000000000002";
const companyId = "10000000-0000-4000-8000-000000000003";
const roleReference = "10000000-0000-4000-8000-0000000000ab";
const roleId = "10000000-0000-4000-8000-000000000004";
const connectionId = "10000000-0000-4000-8000-000000000005";
const requestId = "10000000-0000-4000-8000-000000000006";
const eventId = "10000000-0000-4000-8000-000000000007";
const askId = "10000000-0000-4000-8000-000000000008";
const correlationId = "10000000-0000-4000-8000-000000000009";
const fixedMessage = "database_unavailable";
const error = () => new Error(fixedMessage);
const rows = (value: unknown) => vi.fn().mockResolvedValue([{ value }]);
const callValues = (execute: ReturnType<typeof vi.fn>) =>
  execute.mock.calls[0]!.slice(1) as unknown[];

const actor = { actorMemberId: memberId, actorAuthUserId: authUserId };
const scope = { connectionId, companyId };

function repository(
  execute: Parameters<typeof createClientContextRequestRepository>[0],
) {
  return createClientContextRequestRepository(execute, error);
}

const queuedAnswer = (kind: string) => ({
  outcome: "queued",
  requestId,
  kind,
  status: "queued",
  outboxEventId: eventId,
});
const repeatAnswer = (outcome: string, kind: string, status: string) => ({
  outcome,
  requestId,
  kind,
  status,
  outboxEventId: null,
});
const openAsk = {
  requestId,
  requestKind: "role_initial",
  requestStatus: "queued",
  expiresAt: "2026-12-13T15:20:09.69917+00:00",
  fulfilledAt: null,
  askId,
  askCode: "role_job_description",
  roleId,
  roleTitle: "Staff Engineer",
  roleReference,
  questionText: null,
};
const memberQuestionAsk = {
  ...openAsk,
  requestKind: "follow_up",
  askCode: "member_question",
  questionText: "Why did the last two senior hires leave?",
};
const companyAsk = {
  ...openAsk,
  requestKind: "company_initial",
  askCode: "company_overview_product",
  roleId: null,
  roleTitle: null,
  roleReference: null,
};
const loadedAnswer = {
  outcome: "loaded",
  companyName: "Acme",
  allowedSourceGroups: ["google_drive", "slack"],
  asks: [openAsk, companyAsk],
  truncated: false,
};

describe("request_role_context", () => {
  const command = { roleId, correlationId };

  it("sends the Member, the Role and the correlation id in the door's order", async () => {
    const execute = rows(queuedAnswer("role_initial"));
    await repository(execute).requestRoleContext(actor, command);
    expect(callValues(execute)).toStrictEqual([
      memberId,
      authUserId,
      roleId,
      correlationId,
    ]);
  });

  it("sends identifiers lowercase whatever case they arrive in", async () => {
    const execute = rows({ outcome: "not_found" });
    await repository(execute).requestRoleContext(
      {
        actorMemberId: memberId.toUpperCase(),
        actorAuthUserId: authUserId.toUpperCase(),
      },
      {
        roleId: roleId.toUpperCase(),
        correlationId: correlationId.toUpperCase(),
      },
    );
    expect(callValues(execute)).toStrictEqual([
      memberId,
      authUserId,
      roleId,
      correlationId,
    ]);
  });

  it.each([
    ["a queued request", queuedAnswer("role_initial")],
    [
      "a request that already exists",
      repeatAnswer("already_queued", "role_initial", "in_progress"),
    ],
    ["a Company with no connection", { outcome: "no_active_connection" }],
    ["an unknown Role", { outcome: "not_found" }],
    ["a forbidden Member", { outcome: "actor_forbidden" }],
    ["a bad request", { outcome: "invalid_request" }],
  ])("maps %s", async (_label, value) => {
    await expect(
      repository(rows(value)).requestRoleContext(actor, command),
    ).resolves.toStrictEqual(value);
  });

  it.each([
    ["an unknown outcome", { outcome: "pending" }],
    ["an outcome of the other door", { outcome: "already_open" }],
    [
      "a queued request with no event",
      { ...queuedAnswer("role_initial"), outboxEventId: null },
    ],
    [
      "an already queued request with an event",
      {
        ...repeatAnswer("already_queued", "role_initial", "queued"),
        outboxEventId: eventId,
      },
    ],
    [
      "a queued request with an extra key",
      { ...queuedAnswer("role_initial"), asks: 9 },
    ],
    [
      "a queued request missing its status",
      {
        outcome: "queued",
        requestId,
        kind: "role_initial",
        outboxEventId: eventId,
      },
    ],
    ["a request kind outside the vocabulary", queuedAnswer("question")],
    [
      "a request status outside the vocabulary",
      { ...queuedAnswer("role_initial"), status: "done" },
    ],
    [
      "a request id that is not canonical",
      {
        ...queuedAnswer("role_initial"),
        requestId: "ABCDEF00-0000-4000-8000-000000000006",
      },
    ],
    ["a bare outcome with an extra key", { outcome: "not_found", requestId }],
    ["a non-object", "queued"],
    ["null", null],
  ])("fails closed on %s", async (_label, value) => {
    await expect(
      repository(rows(value)).requestRoleContext(actor, command),
    ).rejects.toThrow(fixedMessage);
  });

  it("does not call the database for a malformed identifier", async () => {
    const execute = rows({ outcome: "not_found" });
    await expect(
      repository(execute).requestRoleContext(actor, {
        roleId: "role",
        correlationId,
      }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("request_context_refresh", () => {
  it("sends the Company and a Role, or null for the whole Company", async () => {
    const execute = rows(queuedAnswer("refresh"));
    await repository(execute).requestContextRefresh(actor, {
      companyId,
      roleId,
      correlationId,
    });
    expect(callValues(execute)).toStrictEqual([
      memberId,
      authUserId,
      companyId,
      roleId,
      correlationId,
    ]);
    const whole = rows(queuedAnswer("refresh"));
    await repository(whole).requestContextRefresh(actor, {
      companyId,
      roleId: null,
      correlationId,
    });
    expect(callValues(whole)[3]).toBeNull();
  });

  it.each([
    ["a queued refresh", queuedAnswer("refresh")],
    [
      "an open request of the scope",
      repeatAnswer("already_open", "company_initial", "in_progress"),
    ],
    ["a Company with no connection", { outcome: "no_active_connection" }],
    ["an unknown scope", { outcome: "not_found" }],
    ["a forbidden Member", { outcome: "actor_forbidden" }],
    ["a bad request", { outcome: "invalid_request" }],
  ])("maps %s", async (_label, value) => {
    await expect(
      repository(rows(value)).requestContextRefresh(actor, {
        companyId,
        roleId: null,
        correlationId,
      }),
    ).resolves.toStrictEqual(value);
  });

  it.each([
    ["an outcome of the other door", { outcome: "already_queued" }],
    [
      "an open request with an event",
      {
        ...repeatAnswer("already_open", "refresh", "queued"),
        outboxEventId: eventId,
      },
    ],
    [
      "a queued refresh with no event",
      { ...queuedAnswer("refresh"), outboxEventId: null },
    ],
    ["an unknown outcome", { outcome: "pending" }],
  ])("fails closed on %s", async (_label, value) => {
    await expect(
      repository(rows(value)).requestContextRefresh(actor, {
        companyId,
        roleId: null,
        correlationId,
      }),
    ).rejects.toThrow(fixedMessage);
  });
});

describe("sweep_context_requests", () => {
  const swept = {
    outcome: "swept",
    expiredCount: 1,
    cancelledCount: 2,
    queuedCount: 3,
    hasMore: true,
  };

  it("sends the limit and the correlation id and maps the counts", async () => {
    const execute = rows(swept);
    await expect(
      repository(execute).sweepContextRequests({ limit: 200, correlationId }),
    ).resolves.toStrictEqual(swept);
    expect(callValues(execute)).toStrictEqual([200, correlationId]);
    await expect(
      repository(rows({ outcome: "invalid_request" })).sweepContextRequests({
        limit: 200,
        correlationId,
      }),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
  });

  it.each([
    ["a missing count", { outcome: "swept", expiredCount: 1, hasMore: false }],
    ["an extra key", { ...swept, requestIds: [requestId] }],
    ["a negative count", { ...swept, queuedCount: -1 }],
    ["a count that is not a number", { ...swept, expiredCount: "1" }],
    ["a flag that is not a boolean", { ...swept, hasMore: "yes" }],
    ["an unknown outcome", { outcome: "done" }],
  ])("fails closed on %s", async (_label, value) => {
    await expect(
      repository(rows(value)).sweepContextRequests({
        limit: 200,
        correlationId,
      }),
    ).rejects.toThrow(fixedMessage);
  });

  it.each([0, 501, 1.5, Number.NaN])(
    "does not call the database for a limit of %s",
    async (limit) => {
      const execute = rows(swept);
      await expect(
        repository(execute).sweepContextRequests({ limit, correlationId }),
      ).rejects.toThrow(fixedMessage);
      expect(execute).not.toHaveBeenCalled();
    },
  );
});

describe("load_open_context_asks", () => {
  it("sends the connection and its Company and maps the asks", async () => {
    const execute = rows(loadedAnswer);
    await expect(
      repository(execute).loadOpenContextAsks(scope),
    ).resolves.toStrictEqual(loadedAnswer);
    expect(callValues(execute)).toStrictEqual([connectionId, companyId]);
  });

  it("maps a Member question with its text", async () => {
    const value = { ...loadedAnswer, asks: [memberQuestionAsk] };
    await expect(
      repository(rows(value)).loadOpenContextAsks(scope),
    ).resolves.toStrictEqual(value);
  });

  it("maps an empty list with nothing allowed", async () => {
    const value = {
      outcome: "loaded",
      companyName: "Acme",
      allowedSourceGroups: [],
      asks: [],
      truncated: true,
    };
    await expect(
      repository(rows(value)).loadOpenContextAsks(scope),
    ).resolves.toStrictEqual(value);
  });

  it.each([
    ["an unknown connection", { outcome: "not_found" }],
    ["a bad request", { outcome: "invalid_request" }],
  ])("maps %s", async (_label, value) => {
    await expect(
      repository(rows(value)).loadOpenContextAsks(scope),
    ).resolves.toStrictEqual(value);
  });

  it.each([
    [
      "an ask code outside the catalogue",
      { ...loadedAnswer, asks: [{ ...openAsk, askCode: "role_golf" }] },
    ],
    [
      "a catalogue ask that carries text",
      {
        ...loadedAnswer,
        asks: [{ ...openAsk, questionText: "Who are they?" }],
      },
    ],
    [
      "a Member question with no text",
      {
        ...loadedAnswer,
        asks: [{ ...memberQuestionAsk, questionText: null }],
      },
    ],
    [
      "a Member question whose text is not a string",
      {
        ...loadedAnswer,
        asks: [{ ...memberQuestionAsk, questionText: 4 }],
      },
    ],
    [
      "an ask missing its question text key",
      {
        ...loadedAnswer,
        asks: [{ ...openAsk, questionText: undefined }],
      },
    ],
    [
      "an ask with an extra key",
      { ...loadedAnswer, asks: [{ ...openAsk, text: "The job description." }] },
    ],
    [
      "an ask that leaks the supersede time",
      {
        ...loadedAnswer,
        asks: [{ ...openAsk, supersededAt: "2026-12-01T00:00:00.000Z" }],
      },
    ],
    [
      "an ask missing a key",
      {
        ...loadedAnswer,
        asks: [{ ...openAsk, roleTitle: undefined }],
      },
    ],
    [
      "a Role ask with no title",
      { ...loadedAnswer, asks: [{ ...openAsk, roleTitle: null }] },
    ],
    [
      "a Role ask with no reference",
      { ...loadedAnswer, asks: [{ ...openAsk, roleReference: null }] },
    ],
    [
      "a company ask with a reference",
      { ...loadedAnswer, asks: [{ ...companyAsk, roleReference }] },
    ],
    [
      "a Role reference that is not a uuid",
      { ...loadedAnswer, asks: [{ ...openAsk, roleReference: "x" }] },
    ],
    [
      "an ask missing its Role reference",
      { ...loadedAnswer, asks: [{ ...openAsk, roleReference: undefined }] },
    ],
    ["a missing Company name", { ...loadedAnswer, companyName: undefined }],
    ["an empty Company name", { ...loadedAnswer, companyName: "" }],
    [
      "a company ask with a title",
      { ...loadedAnswer, asks: [{ ...companyAsk, roleTitle: "Staff" }] },
    ],
    [
      "a request status outside the vocabulary",
      { ...loadedAnswer, asks: [{ ...openAsk, requestStatus: "done" }] },
    ],
    [
      "an expiry that is not a time",
      { ...loadedAnswer, asks: [{ ...openAsk, expiresAt: "soon" }] },
    ],
    [
      "a source group outside the six",
      { ...loadedAnswer, allowedSourceGroups: ["dropbox"] },
    ],
    [
      "a repeated source group",
      { ...loadedAnswer, allowedSourceGroups: ["slack", "slack"] },
    ],
    [
      "more than 200 asks",
      { ...loadedAnswer, asks: Array.from({ length: 201 }, () => openAsk) },
    ],
    ["a flag that is not a boolean", { ...loadedAnswer, truncated: 0 }],
    ["an extra key", { ...loadedAnswer, requestCount: 2 }],
    ["asks that are not a list", { ...loadedAnswer, asks: {} }],
    ["an unknown outcome", { outcome: "pending" }],
  ])("fails closed on %s", async (_label, value) => {
    await expect(
      repository(rows(value)).loadOpenContextAsks(scope),
    ).rejects.toThrow(fixedMessage);
  });
});

describe("record_context_ask_results", () => {
  const command = {
    requestId,
    results: [
      { askId, outcome: "found" as const },
      {
        askId: "10000000-0000-4000-8000-00000000000a",
        outcome: "declined" as const,
      },
    ],
    correlationId,
  };
  const recorded = {
    outcome: "recorded",
    requestId,
    status: "in_progress",
    recordedCount: 2,
    alreadyReportedCount: 0,
    openAskCount: 7,
  };

  it("sends the scope, the request and the report as one JSON value", async () => {
    const execute = rows(recorded);
    await expect(
      repository(execute).recordContextAskResults(scope, command),
    ).resolves.toStrictEqual(recorded);
    const values = callValues(execute);
    expect(values.slice(0, 3)).toStrictEqual([
      connectionId,
      companyId,
      requestId,
    ]);
    expect(JSON.parse(values[3] as string)).toStrictEqual(command.results);
    expect(values[4]).toBe(correlationId);
  });

  it.each([
    ["a recorded report", recorded],
    [
      "a closed request",
      { outcome: "request_closed", requestId, status: "expired" },
    ],
    ["an unknown scope", { outcome: "not_found" }],
    ["a bad report", { outcome: "invalid_request" }],
  ])("maps %s", async (_label, value) => {
    await expect(
      repository(rows(value)).recordContextAskResults(scope, command),
    ).resolves.toStrictEqual(value);
  });

  it.each([
    ["a missing count", { ...recorded, openAskCount: undefined }],
    ["an extra key", { ...recorded, results: [] }],
    ["a negative count", { ...recorded, recordedCount: -1 }],
    [
      "counts over fifty together",
      { ...recorded, recordedCount: 40, alreadyReportedCount: 11 },
    ],
    ["a status outside the vocabulary", { ...recorded, status: "done" }],
    [
      "a closed request with an extra key",
      { outcome: "request_closed", requestId, status: "expired", askId },
    ],
    [
      "a closed request with a bad status",
      { outcome: "request_closed", requestId, status: "late" },
    ],
    ["an unknown outcome", { outcome: "pending" }],
  ])("fails closed on %s", async (_label, value) => {
    await expect(
      repository(rows(value)).recordContextAskResults(scope, command),
    ).rejects.toThrow(fixedMessage);
  });

  it("does not call the database for an empty report or one over fifty", async () => {
    const execute = rows(recorded);
    await expect(
      repository(execute).recordContextAskResults(scope, {
        ...command,
        results: [],
      }),
    ).rejects.toThrow(fixedMessage);
    await expect(
      repository(execute).recordContextAskResults(scope, {
        ...command,
        results: Array.from({ length: 51 }, () => ({
          askId,
          outcome: "found" as const,
        })),
      }),
    ).rejects.toThrow(fixedMessage);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("every door", () => {
  const calls: readonly (readonly [
    string,
    (repo: ReturnType<typeof repository>) => Promise<unknown>,
  ])[] = [
    [
      "requestRoleContext",
      (repo) => repo.requestRoleContext(actor, { roleId, correlationId }),
    ],
    [
      "requestContextRefresh",
      (repo) =>
        repo.requestContextRefresh(actor, {
          companyId,
          roleId: null,
          correlationId,
        }),
    ],
    [
      "sweepContextRequests",
      (repo) => repo.sweepContextRequests({ limit: 10, correlationId }),
    ],
    ["loadOpenContextAsks", (repo) => repo.loadOpenContextAsks(scope)],
    [
      "recordContextAskResults",
      (repo) =>
        repo.recordContextAskResults(scope, {
          requestId,
          results: [{ askId, outcome: "found" }],
          correlationId,
        }),
    ],
  ];

  it.each(calls)(
    "replaces a database failure in %s with the fixed error and no cause",
    async (_name, call) => {
      const failing = vi
        .fn()
        .mockRejectedValue(
          new Error(
            'duplicate key value violates "context_requests_role_initial_key"',
          ),
        );
      const caught = await call(repository(failing)).then(
        () => null,
        (thrown: unknown) => thrown,
      );
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toBe(fixedMessage);
      expect((caught as Error).cause).toBeUndefined();
    },
  );

  it.each(calls)("rejects no rows and two rows in %s", async (_name, call) => {
    await expect(
      call(repository(vi.fn().mockResolvedValue([]))),
    ).rejects.toThrow(fixedMessage);
    await expect(
      call(
        repository(
          vi
            .fn()
            .mockResolvedValue([
              { value: { outcome: "not_found" } },
              { value: { outcome: "not_found" } },
            ]),
        ),
      ),
    ).rejects.toThrow(fixedMessage);
  });
});
