import { describe, expect, it, vi } from "vitest";

import type {
  DismissUnmatchedReplyCommand,
  LinkUnmatchedReplyCommand,
  SearchUnmatchedLinkCandidatesQuery,
} from "@provena/application";

import {
  createTriageUnmatchedRepository,
  type TriageUnmatchedQueryExecutor,
} from "../src/triage-unmatched-repository.ts";

const safeDatabaseError = "The runtime database is unavailable.";

const ids = {
  authUser: "11111111-1111-4111-8111-111111111111",
  candidacy: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  conversation: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  correlation: "88888888-8888-4888-8888-888888888888",
  edgeCase: "55555555-5555-4555-8555-555555555555",
  idempotency: "99999999-9999-4999-8999-999999999999",
  member: "22222222-2222-4222-8222-222222222222",
  person: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  reply: "33333333-3333-4333-8333-333333333333",
  role: "44444444-4444-4444-8444-444444444444",
  second: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  target: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
} as const;

const at = "2026-09-17T09:59:00.123456+00:00";

const actor = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
});

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createTriageUnmatchedRepository(
      execute as unknown as TriageUnmatchedQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

function sql(execute: ReturnType<typeof vi.fn>) {
  return (execute.mock.calls[0]?.[0] as TemplateStringsArray).join("?");
}

const conflict = {
  lastActorDisplayName: null,
  outcome: "triage_conflict",
  triageLockVersion: 3,
};

describe("linkUnmatchedReply", () => {
  const command: LinkUnmatchedReplyCommand = Object.freeze({
    actor,
    candidacyId: ids.candidacy.toUpperCase(),
    classifierEnabled: true,
    correlationId: ids.correlation,
    expectedLockVersion: 2,
    idempotencyKey: ids.idempotency,
    replyMessageId: ids.reply,
  });
  const linked = {
    conversationId: ids.target,
    lastActorDisplayName: null,
    outcome: "linked",
    triageLockVersion: 7,
    wasReplayed: false,
  };

  it("maps linked to the thread the reply moved into", async () => {
    const { execute, port } = repository([linked]);

    await expect(port.linkUnmatchedReply(command)).resolves.toStrictEqual({
      conversationId: ids.target,
      outcome: "linked",
      triageLockVersion: 7,
      wasReplayed: false,
    });
    expect(sql(execute)).toContain("from private.link_unmatched_reply(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.reply,
      ids.candidacy,
      2,
      ids.idempotency,
      ids.correlation,
      true,
    ]);
  });

  it("maps someone else's link to the thread to follow", async () => {
    const { port } = repository([
      {
        ...linked,
        lastActorDisplayName: "Alex Kim",
        outcome: "already_linked",
      },
    ]);

    await expect(port.linkUnmatchedReply(command)).resolves.toStrictEqual({
      conversationId: ids.target,
      outcome: "already_linked",
      triageLockVersion: 7,
    });
  });

  it.each([ids.conversation, null])(
    "maps a conflict naming conversation %s",
    async (conversationId) => {
      const { port } = repository([
        { ...conflict, conversationId, wasReplayed: false },
      ]);

      await expect(port.linkUnmatchedReply(command)).resolves.toStrictEqual(
        conflict,
      );
    },
  );

  it.each([
    "actor_forbidden",
    "candidate_not_on_role",
    "idempotency_conflict",
    "invalid_request",
    "membership_not_eligible",
    "not_found",
    "not_unmatched",
    "provider_connection_mismatch",
    "thread_closed",
  ])("maps %s", async (outcome) => {
    const { port } = repository([
      {
        conversationId: outcome === "not_found" ? null : ids.conversation,
        lastActorDisplayName: null,
        outcome,
        triageLockVersion: null,
        wasReplayed: false,
      },
    ]);

    await expect(port.linkUnmatchedReply(command)).resolves.toStrictEqual({
      outcome,
    });
  });

  it.each([
    { code: "40001" },
    { code: "40P01" },
    { code: "P2010", meta: { code: "40001" } },
  ])(
    "maps a scope lock that found the reply moved (%o) to a retryable conflict",
    async (error) => {
      const { execute, port } = repository([]);
      execute.mockRejectedValue(error);

      await expect(port.linkUnmatchedReply(command)).resolves.toStrictEqual({
        lastActorDisplayName: null,
        outcome: "triage_conflict",
        triageLockVersion: 2,
      });
    },
  );

  it("keeps any other database failure opaque", async () => {
    const { execute, port } = repository([]);
    execute.mockRejectedValue({ code: "55000" });

    await expect(port.linkUnmatchedReply(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it.each([
    ["a malformed reply", { replyMessageId: "x" }],
    ["a malformed candidacy", { candidacyId: "x" }],
    ["a missing gate", { classifierEnabled: undefined }],
    ["a malformed actor", { actor: { ...actor, actorMemberId: "x" } }],
  ])("refuses %s without querying", async (_name, overrides) => {
    const { execute, port } = repository([]);

    await expect(
      port.linkUnmatchedReply({
        ...command,
        ...overrides,
      } as unknown as LinkUnmatchedReplyCommand),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a link without its thread", [{ ...linked, conversationId: null }]],
    [
      "a replayed already_linked",
      [{ ...linked, outcome: "already_linked", wasReplayed: true }],
    ],
    [
      "a replayed refusal",
      [{ ...linked, outcome: "not_unmatched", wasReplayed: true }],
    ],
    [
      "a refusal naming who moved the thread",
      [{ ...linked, lastActorDisplayName: "Sam", outcome: "thread_closed" }],
    ],
    ["a dismissal outcome", [{ ...linked, outcome: "already_dismissed" }]],
    ["the old shape", [{ outcome: "linked" }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.linkUnmatchedReply(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("dismissUnmatchedReply", () => {
  const command: DismissUnmatchedReplyCommand = Object.freeze({
    actor,
    conversationId: ids.conversation,
    correlationId: ids.correlation,
    expectedLockVersion: 2,
    idempotencyKey: ids.idempotency,
    note: "Recruiter spam.",
  });
  const dismissed = {
    edgeCaseId: ids.edgeCase,
    lastActorDisplayName: null,
    outcome: "dismissed",
    triageLockVersion: 3,
    wasReplayed: true,
  };

  it("maps dismissed and sends exact arguments", async () => {
    const { execute, port } = repository([dismissed]);

    await expect(port.dismissUnmatchedReply(command)).resolves.toStrictEqual({
      edgeCaseId: ids.edgeCase,
      outcome: "dismissed",
      triageLockVersion: 3,
      wasReplayed: true,
    });
    expect(sql(execute)).toContain("from private.dismiss_unmatched_reply(");
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      2,
      ids.idempotency,
      ids.correlation,
      "Recruiter spam.",
    ]);
  });

  it("maps a conflict", async () => {
    const { port } = repository([
      { ...conflict, edgeCaseId: null, wasReplayed: false },
    ]);

    await expect(port.dismissUnmatchedReply(command)).resolves.toStrictEqual(
      conflict,
    );
  });

  it.each([
    "actor_forbidden",
    "already_dismissed",
    "idempotency_conflict",
    "invalid_request",
    "not_found",
    "not_unmatched",
  ])("maps %s", async (outcome) => {
    const { port } = repository([
      {
        edgeCaseId: null,
        lastActorDisplayName: null,
        outcome,
        triageLockVersion: 3,
        wasReplayed: false,
      },
    ]);

    await expect(port.dismissUnmatchedReply(command)).resolves.toStrictEqual({
      outcome,
    });
  });

  it("refuses a note that is not text without querying", async () => {
    const { execute, port } = repository([]);

    await expect(
      port.dismissUnmatchedReply({
        ...command,
        note: 1,
      } as unknown as DismissUnmatchedReplyCommand),
    ).resolves.toStrictEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a dismissal without its record", [{ ...dismissed, edgeCaseId: null }]],
    ["a link outcome", [{ ...dismissed, edgeCaseId: null, outcome: "linked" }]],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.dismissUnmatchedReply(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("searchUnmatchedLinkCandidates", () => {
  const query: SearchUnmatchedLinkCandidatesQuery = Object.freeze({
    actor,
    conversationId: ids.conversation,
    limit: 20,
    query: "priya",
  });

  function candidate(overrides: Record<string, unknown> = {}) {
    return {
      address: "priya@example.com",
      candidacyId: ids.candidacy,
      currentTitle: "Staff Engineer",
      membershipStatus: "enrolled",
      name: "Priya Shah",
      personId: ids.person,
      sameAddress: true,
      ...overrides,
    };
  }

  const other = candidate({
    address: null,
    candidacyId: ids.second,
    currentTitle: null,
    membershipStatus: "email_eligible",
    name: "Priya Rao",
    sameAddress: false,
  });

  function document(rows: unknown) {
    return [
      {
        result: {
          companyName: "Warp",
          generatedAt: at,
          outcome: "loaded",
          roleId: ids.role,
          roleTitle: "Staff Platform Engineer",
          rows,
          schemaVersion: 1,
          senderAddress: "priya@example.com",
        },
      },
    ];
  }

  it("maps same-address rows first and sends exact arguments", async () => {
    const { execute, port } = repository(document([candidate(), other]));

    await expect(
      port.searchUnmatchedLinkCandidates(query),
    ).resolves.toStrictEqual({
      companyName: "Warp",
      generatedAt: at,
      outcome: "loaded",
      roleId: ids.role,
      roleTitle: "Staff Platform Engineer",
      rows: [candidate(), other],
      senderAddress: "priya@example.com",
    });
    expect(sql(execute)).toContain(
      "select private.search_unmatched_link_candidates(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toStrictEqual([
      ids.member,
      ids.authUser,
      ids.conversation,
      "priya",
      20,
    ]);
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "not_found",
    "role_unresolved",
  ])("maps %s", async (outcome) => {
    const { port } = repository([{ result: { outcome, schemaVersion: 1 } }]);

    await expect(
      port.searchUnmatchedLinkCandidates(query),
    ).resolves.toStrictEqual({ outcome });
  });

  it.each([
    ["a zero limit", { limit: 0 }, "invalid_request"],
    ["a limit past twenty", { limit: 21 }, "invalid_request"],
    ["a long query", { query: "x".repeat(201) }, "invalid_request"],
    ["a malformed thread", { conversationId: "x" }, "not_found"],
    [
      "a malformed actor",
      { actor: { ...actor, actorMemberId: "x" } },
      "actor_forbidden",
    ],
  ])("refuses %s without querying", async (_name, overrides, outcome) => {
    const { execute, port } = repository([]);

    await expect(
      port.searchUnmatchedLinkCandidates({ ...query, ...overrides }),
    ).resolves.toStrictEqual({ outcome });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["a same-address row after another", document([other, candidate()])],
    [
      "a same-address row without an address",
      document([candidate({ address: null })]),
    ],
    [
      "an ineligible membership",
      document([candidate({ membershipStatus: "blocked" })]),
    ],
    ["a repeated candidacy", document([candidate(), candidate()])],
    [
      "more rows than asked for",
      document(
        Array.from({ length: 21 }, (_, index) =>
          candidate({
            candidacyId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          }),
        ),
      ),
    ],
  ])("fails closed on %s", async (_name, rows) => {
    const { port } = repository(rows);

    await expect(port.searchUnmatchedLinkCandidates(query)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});
