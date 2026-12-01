import type { ClientContextSourceGroup } from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  ContextAskCatalogueDriftError,
  listOpenContextAsks,
  recordContextAskResults,
  requestContextRefresh,
  requestRoleContext,
  sweepContextRequests,
  type ClientContextRequestPort,
  type LoadOpenContextAsksPortResult,
  type OpenContextAskRecord,
} from "../src/client-context-requests.ts";

const actor = {
  actorMemberId: "11111111-1111-4111-8111-111111111111",
  actorAuthUserId: "22222222-2222-4222-8222-222222222222",
};
const companyId = "33333333-3333-4333-8333-333333333333";
const roleId = "44444444-4444-4444-8444-444444444444";
const roleReference = "99999999-9999-4999-8999-999999999999";
const connectionId = "55555555-5555-4555-8555-555555555555";
const requestId = "66666666-6666-4666-8666-666666666666";
const askId = "77777777-7777-4777-8777-777777777777";
const correlationId = "88888888-8888-4888-8888-888888888888";
const scope = { connectionId, companyId };

function port() {
  return {
    requestRoleContext: vi.fn<ClientContextRequestPort["requestRoleContext"]>(),
    requestContextRefresh:
      vi.fn<ClientContextRequestPort["requestContextRefresh"]>(),
    sweepContextRequests:
      vi.fn<ClientContextRequestPort["sweepContextRequests"]>(),
    loadOpenContextAsks:
      vi.fn<ClientContextRequestPort["loadOpenContextAsks"]>(),
    recordContextAskResults:
      vi.fn<ClientContextRequestPort["recordContextAskResults"]>(),
  };
}

function openAsk(
  overrides: Partial<OpenContextAskRecord> = {},
): OpenContextAskRecord {
  return {
    requestId,
    requestKind: "company_initial",
    requestStatus: "queued",
    expiresAt: "2026-12-13T00:00:00.000Z",
    fulfilledAt: null,
    askId,
    askCode: "company_competitors",
    roleId: null,
    roleTitle: null,
    roleReference: null,
    questionText: null,
    ...overrides,
  };
}

function loaded(
  asks: readonly OpenContextAskRecord[],
  allowedSourceGroups: readonly ClientContextSourceGroup[] = [
    "google_drive",
    "slack",
  ],
  truncated = false,
): LoadOpenContextAsksPortResult {
  return {
    outcome: "loaded",
    companyName: "Acme",
    allowedSourceGroups,
    asks,
    truncated,
  };
}

describe("requestRoleContext", () => {
  it("passes a valid request through and returns what the door answered", async () => {
    const fake = port();
    const queued = {
      outcome: "queued",
      requestId,
      kind: "role_initial",
      status: "queued",
      outboxEventId: askId,
    } as const;
    fake.requestRoleContext.mockResolvedValue(queued);
    await expect(
      requestRoleContext(fake, { actor, roleId, correlationId }),
    ).resolves.toEqual(queued);
    expect(fake.requestRoleContext).toHaveBeenCalledWith(actor, {
      roleId,
      correlationId,
    });
  });

  it.each([
    "already_queued",
    "no_active_connection",
    "not_found",
    "actor_forbidden",
  ] as const)("returns %s unchanged", async (outcome) => {
    const fake = port();
    const answer =
      outcome === "already_queued"
        ? ({
            outcome,
            requestId,
            kind: "role_initial",
            status: "queued",
            outboxEventId: null,
          } as const)
        : ({ outcome } as const);
    fake.requestRoleContext.mockResolvedValue(answer);
    await expect(
      requestRoleContext(fake, { actor, roleId, correlationId }),
    ).resolves.toEqual(answer);
  });

  it.each([
    ["a bad Role id", { roleId: "role" }],
    ["a missing Role id", { roleId: null }],
    ["a bad correlation id", { correlationId: 7 }],
    ["a bad Member id", { actor: { ...actor, actorMemberId: "me" } }],
    ["a bad sign-in id", { actor: { ...actor, actorAuthUserId: "" } }],
  ])(
    "answers invalid_request for %s without calling the port",
    async (_label, override) => {
      const fake = port();
      await expect(
        requestRoleContext(fake, {
          actor,
          roleId,
          correlationId,
          ...override,
        } as Parameters<typeof requestRoleContext>[1]),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(fake.requestRoleContext).not.toHaveBeenCalled();
    },
  );
});

describe("requestContextRefresh", () => {
  it("passes a Company refresh and a Role refresh through", async () => {
    const fake = port();
    fake.requestContextRefresh.mockResolvedValue({
      outcome: "already_open",
      requestId,
      kind: "company_initial",
      status: "in_progress",
      outboxEventId: null,
    });
    await expect(
      requestContextRefresh(fake, {
        actor,
        companyId,
        roleId: null,
        correlationId,
      }),
    ).resolves.toMatchObject({ outcome: "already_open" });
    expect(fake.requestContextRefresh).toHaveBeenLastCalledWith(actor, {
      companyId,
      roleId: null,
      correlationId,
    });
    await requestContextRefresh(fake, {
      actor,
      companyId,
      roleId,
      correlationId,
    });
    expect(fake.requestContextRefresh).toHaveBeenLastCalledWith(actor, {
      companyId,
      roleId,
      correlationId,
    });
  });

  it.each([
    ["a bad Company id", { companyId: "acme" }],
    ["a bad Role id", { roleId: "role" }],
    ["an undefined Role", { roleId: undefined }],
    ["a bad correlation id", { correlationId: null }],
    ["a bad actor", { actor: { ...actor, actorMemberId: "" } }],
  ])(
    "answers invalid_request for %s without calling the port",
    async (_label, override) => {
      const fake = port();
      await expect(
        requestContextRefresh(fake, {
          actor,
          companyId,
          roleId: null,
          correlationId,
          ...override,
        } as Parameters<typeof requestContextRefresh>[1]),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(fake.requestContextRefresh).not.toHaveBeenCalled();
    },
  );
});

describe("sweepContextRequests", () => {
  it("passes a limit from 1 to 500 through", async () => {
    const fake = port();
    const swept = {
      outcome: "swept",
      expiredCount: 1,
      cancelledCount: 2,
      queuedCount: 3,
      hasMore: false,
    } as const;
    fake.sweepContextRequests.mockResolvedValue(swept);
    for (const limit of [1, 200, 500]) {
      await expect(
        sweepContextRequests(fake, { limit, correlationId }),
      ).resolves.toEqual(swept);
    }
    expect(fake.sweepContextRequests).toHaveBeenCalledTimes(3);
  });

  it.each([0, 501, -1, 1.5, "10", null, Number.NaN])(
    "answers invalid_request for a limit of %s without calling the port",
    async (limit) => {
      const fake = port();
      await expect(
        sweepContextRequests(fake, { limit, correlationId }),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(fake.sweepContextRequests).not.toHaveBeenCalled();
    },
  );

  it("answers invalid_request for a bad correlation id", async () => {
    const fake = port();
    await expect(
      sweepContextRequests(fake, { limit: 10, correlationId: "x" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(fake.sweepContextRequests).not.toHaveBeenCalled();
  });
});

describe("listOpenContextAsks", () => {
  it("says each ask in the catalogue's words with the allowed source hints only", async () => {
    const fake = port();
    fake.loadOpenContextAsks.mockResolvedValue(loaded([openAsk()], ["slack"]));
    const result = await listOpenContextAsks(fake, scope);
    expect(result).toEqual({
      outcome: "loaded",
      companyName: "Acme",
      allowedSourceGroups: ["slack"],
      truncated: false,
      asks: [
        {
          requestId,
          askId,
          askCode: "company_competitors",
          scope: "company",
          roleId: null,
          roleTitle: null,
          roleReference: null,
          author: "provena",
          text: "The companies it competes with and how it differs from them.",
          itemKinds: ["document", "note", "chat_thread"],
          sourceHints: ["slack"],
          answerableUntil: "2026-12-13T00:00:00.000Z",
        },
      ],
    });
  });

  it("keeps an ask whose usual sources are all disallowed, with no hint", async () => {
    const fake = port();
    fake.loadOpenContextAsks.mockResolvedValue(
      loaded(
        [
          openAsk({
            askCode: "role_hire_discussions",
            requestKind: "role_initial",
            roleId,
            roleTitle: "Staff Engineer",
            roleReference,
          }),
        ],
        ["notion", "meeting_notes"],
      ),
    );
    const result = await listOpenContextAsks(fake, scope);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.asks).toHaveLength(1);
    expect(result.asks[0]).toMatchObject({
      scope: "role",
      roleTitle: "Staff Engineer",
      roleReference,
      sourceHints: [],
    });
  });

  it("names no hint at all when the connection allows nothing", async () => {
    const fake = port();
    fake.loadOpenContextAsks.mockResolvedValue(loaded([openAsk()], []));
    const result = await listOpenContextAsks(fake, scope);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.asks[0]?.sourceHints).toEqual([]);
  });

  it("is answerable until the expiry for an open request and 7 days after fulfilment otherwise", async () => {
    const fake = port();
    fake.loadOpenContextAsks.mockResolvedValue(
      loaded([
        openAsk({ requestStatus: "in_progress" }),
        openAsk({
          requestStatus: "fulfilled",
          fulfilledAt: "2026-12-01T10:00:00.000Z",
        }),
      ]),
    );
    const result = await listOpenContextAsks(fake, scope);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.asks.map((ask) => ask.answerableUntil)).toEqual([
      "2026-12-13T00:00:00.000Z",
      "2026-12-08T10:00:00.000Z",
    ]);
  });

  it("passes truncation on", async () => {
    const fake = port();
    fake.loadOpenContextAsks.mockResolvedValue(loaded([openAsk()], [], true));
    await expect(listOpenContextAsks(fake, scope)).resolves.toMatchObject({
      truncated: true,
    });
  });

  it("returns the door's refusals unchanged", async () => {
    const fake = port();
    fake.loadOpenContextAsks.mockResolvedValue({ outcome: "not_found" });
    await expect(listOpenContextAsks(fake, scope)).resolves.toEqual({
      outcome: "not_found",
    });
  });

  it("answers invalid_request for a bad scope without calling the port", async () => {
    const fake = port();
    await expect(
      listOpenContextAsks(fake, { connectionId: "x", companyId }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(fake.loadOpenContextAsks).not.toHaveBeenCalled();
  });

  it.each([
    ["an ask code the catalogue does not know", { askCode: "company_golf" }],
    ["a Role ask with no Role", { askCode: "role_job_description" }],
    ["a company ask with a Role", { roleId, roleReference }],
    [
      "a Role ask with a Role id and no reference",
      { askCode: "role_job_description", roleId },
    ],
    [
      "a Role ask with a reference and no Role id",
      { askCode: "role_job_description", roleReference },
    ],
    ["a request with no usable expiry", { expiresAt: "soon" }],
    [
      "a fulfilled request with no fulfilment time",
      { requestStatus: "fulfilled" as const },
    ],
    [
      "a request that cannot be answered",
      { requestStatus: "expired" as const },
    ],
    ["a catalogue ask that carries text", { questionText: "Who are they?" }],
    ["a Member question with no text", { askCode: "member_question" }],
    [
      "a Member question on a request that is not a follow-up",
      { askCode: "member_question", questionText: "Who are they?" },
    ],
  ])("throws for %s", async (_label, override) => {
    const fake = port();
    fake.loadOpenContextAsks.mockResolvedValue(
      loaded([openAsk(override as Partial<OpenContextAskRecord>)]),
    );
    await expect(listOpenContextAsks(fake, scope)).rejects.toBeInstanceOf(
      ContextAskCatalogueDriftError,
    );
  });
});

describe("a Member question among the open asks", () => {
  const question = "Why did the last two senior hires leave within a year?";

  it("is shown as written by a person at Provena, as a note, with no source hints", async () => {
    const fake = port();
    fake.loadOpenContextAsks.mockResolvedValue(
      loaded(
        [
          openAsk({
            askCode: "member_question",
            requestKind: "follow_up",
            questionText: question,
          }),
        ],
        ["slack", "google_drive"],
      ),
    );
    const result = await listOpenContextAsks(fake, scope);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.asks).toEqual([
      {
        requestId,
        askId,
        askCode: "member_question",
        scope: "company",
        roleId: null,
        roleTitle: null,
        roleReference: null,
        author: "provena_member",
        text: question,
        itemKinds: ["note"],
        sourceHints: [],
        answerableUntil: "2026-12-13T00:00:00.000Z",
      },
    ]);
  });

  it("takes its scope from the Role the request is about", async () => {
    const fake = port();
    fake.loadOpenContextAsks.mockResolvedValue(
      loaded([
        openAsk({
          askCode: "member_question",
          requestKind: "follow_up",
          questionText: question,
          roleId,
          roleTitle: "Staff Engineer",
          roleReference,
        }),
      ]),
    );
    const result = await listOpenContextAsks(fake, scope);
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.asks[0]).toMatchObject({
      scope: "role",
      author: "provena_member",
      roleReference,
    });
  });
});

describe("recordContextAskResults", () => {
  const results = [{ askId, outcome: "found" }];

  it("passes a valid report through", async () => {
    const fake = port();
    const recorded = {
      outcome: "recorded",
      requestId,
      status: "in_progress",
      recordedCount: 1,
      alreadyReportedCount: 0,
      openAskCount: 8,
    } as const;
    fake.recordContextAskResults.mockResolvedValue(recorded);
    await expect(
      recordContextAskResults(fake, {
        scope,
        requestId,
        results,
        correlationId,
      }),
    ).resolves.toEqual(recorded);
    expect(fake.recordContextAskResults).toHaveBeenCalledWith(scope, {
      requestId,
      results,
      correlationId,
    });
  });

  it("returns a closed request and the door's refusals unchanged", async () => {
    const fake = port();
    const closed = {
      outcome: "request_closed",
      requestId,
      status: "expired",
    } as const;
    fake.recordContextAskResults.mockResolvedValueOnce(closed);
    await expect(
      recordContextAskResults(fake, {
        scope,
        requestId,
        results,
        correlationId,
      }),
    ).resolves.toEqual(closed);
    fake.recordContextAskResults.mockResolvedValueOnce({
      outcome: "not_found",
    });
    await expect(
      recordContextAskResults(fake, {
        scope,
        requestId,
        results,
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "not_found" });
  });

  it.each([
    ["an empty report", { results: [] }],
    ["a report that is not a list", { results: { askId, outcome: "found" } }],
    ["an unknown outcome", { results: [{ askId, outcome: "maybe" }] }],
    ["an extra key", { results: [{ askId, outcome: "found", itemCount: 2 }] }],
    [
      "a duplicate ask",
      {
        results: [
          { askId, outcome: "found" },
          { askId, outcome: "declined" },
        ],
      },
    ],
    [
      "51 results",
      {
        results: Array.from({ length: 51 }, (_, index) => ({
          askId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          outcome: "found",
        })),
      },
    ],
    ["a bad request id", { requestId: "request" }],
    ["a bad correlation id", { correlationId: "" }],
    ["a bad scope", { scope: { connectionId: "x", companyId } }],
  ])(
    "answers invalid_request for %s without calling the port",
    async (_label, override) => {
      const fake = port();
      await expect(
        recordContextAskResults(fake, {
          scope,
          requestId,
          results,
          correlationId,
          ...override,
        }),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(fake.recordContextAskResults).not.toHaveBeenCalled();
    },
  );
});
