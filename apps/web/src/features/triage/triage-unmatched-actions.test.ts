// @vitest-environment node

import { LinkedInControlInventoryIncompleteError } from "@provena/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  classifierEnabled: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  dismissUnmatchedReply: vi.fn(),
  reviewHistoricalReply: vi.fn(),
  inboxEnabled: vi.fn(),
  linkUnmatchedReply: vi.fn(),
  logError: vi.fn(),
  refresh: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  searchUnmatchedLinkCandidates: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({
  refresh: mocks.refresh,
  revalidatePath: mocks.revalidatePath,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({
  webLogger: { error: mocks.logError, warn: vi.fn() },
}));
vi.mock("./triage-runtime-availability.server", () => ({
  triageClassifierEnabled: mocks.classifierEnabled,
  triageInboxEnabled: mocks.inboxEnabled,
}));

import {
  dismissUnmatchedReplyAction,
  reviewHistoricalReplyAction,
  linkUnmatchedReplyAction,
  searchUnmatchedLinkCandidatesAction,
} from "./triage-unmatched-actions";

const member = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const actor = Object.freeze({
  actorAuthUserId: member.authUserId,
  actorMemberId: member.id,
});
const conversationId = "33333333-3333-4333-8333-333333333333";
const idempotencyKey = "44444444-4444-4444-8444-444444444444";
const replyMessageId = "55555555-5555-4555-8555-555555555555";
const candidacyId = "66666666-6666-4666-8666-666666666666";
const linkedConversationId = "77777777-7777-4777-8777-777777777777";
const uuid = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

const searchInput = Object.freeze({ conversationId, query: " patel " });
const linkInput = Object.freeze({
  candidacyId,
  expectedLockVersion: 2,
  idempotencyKey,
  replyMessageId,
});
const dismissInput = Object.freeze({
  conversationId,
  expectedLockVersion: 2,
  idempotencyKey,
  note: "  A recruiter from another agency.  ",
});

function expectRefreshed(): void {
  expect(mocks.revalidatePath).toHaveBeenCalledWith("/triage");
  expect(mocks.refresh).toHaveBeenCalledOnce();
}

function expectNotRefreshed(): void {
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inboxEnabled.mockReturnValue(true);
  mocks.classifierEnabled.mockReturnValue(false);
  mocks.requireActiveMember.mockResolvedValue(member);
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue(mocks);
});

describe("the unmatched gate and guard", () => {
  it("refuses all three before the guard or any database call while the tab is off", async () => {
    mocks.inboxEnabled.mockReturnValue(false);
    const refused = { code: "not_enabled", status: "error" };
    expect(await searchUnmatchedLinkCandidatesAction(searchInput)).toEqual(
      refused,
    );
    expect(await linkUnmatchedReplyAction(linkInput)).toEqual(refused);
    expect(await dismissUnmatchedReplyAction(dismissInput)).toEqual(refused);
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("leaves the Member guard's redirect uncaught", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    await expect(searchUnmatchedLinkCandidatesAction(searchInput)).rejects.toBe(
      redirect,
    );
    await expect(linkUnmatchedReplyAction(linkInput)).rejects.toBe(redirect);
    await expect(dismissUnmatchedReplyAction(dismissInput)).rejects.toBe(
      redirect,
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    [
      "search with an extra field",
      () =>
        searchUnmatchedLinkCandidatesAction({
          ...searchInput,
          limit: 50,
        }),
    ],
    [
      "search over 200 characters",
      () =>
        searchUnmatchedLinkCandidatesAction({
          conversationId,
          query: "x".repeat(201),
        }),
    ],
    [
      "link by conversation rather than reply",
      () =>
        linkUnmatchedReplyAction({
          candidacyId,
          conversationId,
          expectedLockVersion: 2,
          idempotencyKey,
        }),
    ],
    [
      "link with a malformed candidacy",
      () => linkUnmatchedReplyAction({ ...linkInput, candidacyId: "jay" }),
    ],
    [
      "dismiss with a negative version",
      () =>
        dismissUnmatchedReplyAction({
          ...dismissInput,
          expectedLockVersion: -1,
        }),
    ],
  ])("refuses %s as invalid without a database call", async (_, run) => {
    expect(await run()).toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("searchUnmatchedLinkCandidatesAction", () => {
  it("searches the trimmed query at the port's limit and never refreshes", async () => {
    mocks.searchUnmatchedLinkCandidates.mockResolvedValue({
      companyName: "Warp",
      generatedAt: "2026-09-17T10:00:00.000Z",
      outcome: "loaded",
      roleId: "88888888-8888-4888-8888-888888888888",
      roleTitle: "Sr SDR",
      rows: [
        {
          address: "jpatel.personal@example.test",
          candidacyId,
          currentTitle: "SDR II",
          membershipStatus: "enrolled",
          name: "Jay Patel",
          personId: "99999999-9999-4999-8999-999999999999",
          sameAddress: true,
        },
      ],
      senderAddress: "jpatel.personal@example.test",
    });
    expect(await searchUnmatchedLinkCandidatesAction(searchInput)).toEqual({
      candidates: [
        {
          address: "jpatel.personal@example.test",
          candidacyId,
          currentTitle: "SDR II",
          name: "Jay Patel",
          sameAddress: true,
        },
      ],
      status: "loaded",
    });
    expect(mocks.searchUnmatchedLinkCandidates).toHaveBeenCalledWith({
      actor,
      conversationId,
      limit: 20,
      query: "patel",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expectNotRefreshed();
  });

  it("lists everyone for a blank query", async () => {
    mocks.searchUnmatchedLinkCandidates.mockResolvedValue({
      outcome: "role_unresolved",
    });
    expect(
      await searchUnmatchedLinkCandidatesAction({
        conversationId,
        query: "   ",
      }),
    ).toEqual({ status: "role_unresolved" });
    expect(mocks.searchUnmatchedLinkCandidates).toHaveBeenCalledWith(
      expect.objectContaining({ query: null }),
    );
  });

  it.each([
    ["not_found", { code: "not_found", status: "error" }],
    ["invalid_request", { code: "invalid", status: "error" }],
    ["actor_forbidden", { code: "unavailable", status: "error" }],
  ])("maps %s", async (outcome, expected) => {
    mocks.searchUnmatchedLinkCandidates.mockResolvedValue({ outcome });
    expect(await searchUnmatchedLinkCandidatesAction(searchInput)).toEqual(
      expected,
    );
  });
});

describe("linkUnmatchedReplyAction", () => {
  it("links by the reply, passes the web's classifier gate and follows the surviving thread", async () => {
    mocks.classifierEnabled.mockReturnValue(true);
    mocks.linkUnmatchedReply.mockResolvedValue({
      conversationId: linkedConversationId,
      outcome: "linked",
      triageLockVersion: 1,
      wasReplayed: false,
    });
    expect(await linkUnmatchedReplyAction(linkInput)).toEqual({
      conversationId: linkedConversationId,
      status: "linked",
    });
    expect(mocks.linkUnmatchedReply).toHaveBeenCalledWith({
      actor,
      candidacyId,
      classifierEnabled: true,
      correlationId: uuid,
      expectedLockVersion: 2,
      idempotencyKey,
      replyMessageId,
    });
    expectRefreshed();
  });

  it("converges a second Member's link on the same thread", async () => {
    mocks.linkUnmatchedReply.mockResolvedValue({
      conversationId: linkedConversationId,
      outcome: "already_linked",
      triageLockVersion: 3,
    });
    expect(await linkUnmatchedReplyAction(linkInput)).toEqual({
      conversationId: linkedConversationId,
      status: "linked",
    });
    expect(mocks.linkUnmatchedReply).toHaveBeenCalledWith(
      expect.objectContaining({ classifierEnabled: false }),
    );
    expectRefreshed();
  });

  it("names the Member on a conflict, including a rolled-back scope lock", async () => {
    mocks.linkUnmatchedReply.mockResolvedValue({
      lastActorDisplayName: null,
      outcome: "triage_conflict",
      triageLockVersion: 2,
    });
    expect(await linkUnmatchedReplyAction(linkInput)).toEqual({
      lastActorDisplayName: null,
      status: "conflict",
      triageLockVersion: 2,
    });
    expectNotRefreshed();
  });

  it.each(["not_unmatched", "thread_closed"])(
    "refreshes a %s thread",
    async (outcome) => {
      mocks.linkUnmatchedReply.mockResolvedValue({ outcome });
      expect(await linkUnmatchedReplyAction(linkInput)).toEqual({
        status: "stale",
      });
      expectRefreshed();
    },
  );

  it.each([
    ["candidate_not_on_role", "candidate_not_on_role", false],
    ["membership_not_eligible", "candidate_not_published", false],
    ["provider_connection_mismatch", "provider_connection_mismatch", false],
    ["idempotency_conflict", "idempotency_conflict", false],
    ["invalid_request", "invalid", false],
    ["actor_forbidden", "unavailable", false],
    ["not_found", "not_found", true],
  ])("refuses %s as %s", async (outcome, code, refreshes) => {
    mocks.linkUnmatchedReply.mockResolvedValue({ outcome });
    expect(await linkUnmatchedReplyAction(linkInput)).toEqual({
      code,
      status: "error",
    });
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });

  it("logs a thrown error with only its correlation id and operation", async () => {
    mocks.linkUnmatchedReply.mockRejectedValue(new Error(replyMessageId));
    expect(await linkUnmatchedReplyAction(linkInput)).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      { correlation_id: uuid, operation: "link_unmatched" },
      "triage_command_failed",
    );
    expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain(
      replyMessageId,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expectNotRefreshed();
  });
});

describe("dismissUnmatchedReplyAction", () => {
  it("dismisses with the trimmed note and refreshes", async () => {
    mocks.dismissUnmatchedReply.mockResolvedValue({
      edgeCaseId: "88888888-8888-4888-8888-888888888888",
      outcome: "dismissed",
      triageLockVersion: 3,
      wasReplayed: false,
    });
    expect(await dismissUnmatchedReplyAction(dismissInput)).toEqual({
      status: "dismissed",
      triageLockVersion: 3,
    });
    expect(mocks.dismissUnmatchedReply).toHaveBeenCalledWith({
      actor,
      conversationId,
      correlationId: uuid,
      expectedLockVersion: 2,
      idempotencyKey,
      note: "A recruiter from another agency.",
    });
    expectRefreshed();
  });

  it("sends a blank note as none", async () => {
    mocks.dismissUnmatchedReply.mockResolvedValue({
      edgeCaseId: "88888888-8888-4888-8888-888888888888",
      outcome: "dismissed",
      triageLockVersion: 3,
      wasReplayed: true,
    });
    await dismissUnmatchedReplyAction({ ...dismissInput, note: "  " });
    expect(mocks.dismissUnmatchedReply).toHaveBeenCalledWith(
      expect.objectContaining({ note: null }),
    );
  });

  it("refuses a note over 2,000 characters before the database", async () => {
    expect(
      await dismissUnmatchedReplyAction({
        ...dismissInput,
        note: ` ${"x".repeat(2_001)} `,
      }),
    ).toEqual({ code: "note_too_long", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["already_dismissed", { status: "stale" }, true],
    ["not_unmatched", { status: "stale" }, true],
    ["not_found", { code: "not_found", status: "error" }, true],
    [
      "idempotency_conflict",
      { code: "idempotency_conflict", status: "error" },
      false,
    ],
    ["invalid_request", { code: "invalid", status: "error" }, false],
    ["actor_forbidden", { code: "unavailable", status: "error" }, false],
  ])("maps %s", async (outcome, expected, refreshes) => {
    mocks.dismissUnmatchedReply.mockResolvedValue({ outcome });
    expect(await dismissUnmatchedReplyAction(dismissInput)).toEqual(expected);
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });

  it("names the Member on a conflict", async () => {
    mocks.dismissUnmatchedReply.mockResolvedValue({
      lastActorDisplayName: "Avery Stone",
      outcome: "triage_conflict",
      triageLockVersion: 5,
    });
    expect(await dismissUnmatchedReplyAction(dismissInput)).toEqual({
      lastActorDisplayName: "Avery Stone",
      status: "conflict",
      triageLockVersion: 5,
    });
    expectNotRefreshed();
  });
});

describe("exact-message historical review", () => {
  const input = {
    conversationId,
    replyMessageId,
    expectedLockVersion: 2,
    idempotencyKey,
    decision: { kind: "link", enrollmentId: candidacyId },
  };
  it.each([
    { ...input, actor: member },
    { ...input, replyMessageId: "bad" },
    { ...input, decision: { kind: "link", candidacyId } },
    {
      ...input,
      decision: {
        kind: "link",
        enrollmentId: candidacyId,
        roleId: candidacyId,
      },
    },
    { ...input, decision: { kind: "dismiss", note: "x".repeat(2001) } },
  ])(
    "rejects malformed or overscoped reviews without a database handle",
    async (value) => {
      expect(await reviewHistoricalReplyAction(value)).toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );
  it("keeps the gate and Member redirect ahead of the database", async () => {
    mocks.inboxEnabled.mockReturnValue(false);
    expect(await reviewHistoricalReplyAction(input)).toEqual({
      status: "error",
      code: "not_enabled",
    });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    mocks.inboxEnabled.mockReturnValue(true);
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValueOnce(redirect);
    await expect(reviewHistoricalReplyAction(input)).rejects.toBe(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
  it("names the exact reply and enrollment and preserves a stored result if refresh fails", async () => {
    mocks.reviewHistoricalReply.mockResolvedValue({
      outcome: "reviewed",
      conversationId: linkedConversationId,
      triageLockVersion: 3,
      decision: "link",
      wasReplayed: false,
    });
    mocks.revalidatePath.mockImplementationOnce(() => {
      throw new Error("refresh unavailable");
    });
    expect(await reviewHistoricalReplyAction(input)).toEqual({
      status: "reviewed",
      conversationId: linkedConversationId,
      triageLockVersion: 3,
      decision: "link",
    });
    expect(mocks.reviewHistoricalReply).toHaveBeenCalledWith({
      ...input,
      actor,
      classifierEnabled: false,
      correlationId: uuid,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it("trims the dismissal note without choosing the latest message", async () => {
    mocks.reviewHistoricalReply.mockResolvedValue({
      outcome: "reviewed",
      conversationId,
      triageLockVersion: 3,
      decision: "dismiss",
      wasReplayed: false,
    });
    await reviewHistoricalReplyAction({
      ...input,
      decision: { kind: "dismiss", note: "  historical message only  " },
    });
    expect(mocks.reviewHistoricalReply).toHaveBeenCalledWith(
      expect.objectContaining({
        replyMessageId,
        decision: { kind: "dismiss", note: "historical message only" },
      }),
    );
  });
  it.each([
    "not_found",
    "candidate_not_eligible",
    "owner_inactive",
    "idempotency_conflict",
  ] as const)("maps %s without success", async (outcome) => {
    mocks.reviewHistoricalReply.mockResolvedValue({ outcome });
    expect(await reviewHistoricalReplyAction(input)).toEqual({
      status: "error",
      code: outcome,
    });
  });
  it("maps an already-reviewed message to stale", async () => {
    mocks.reviewHistoricalReply.mockResolvedValue({ outcome: "not_pending" });
    expect(await reviewHistoricalReplyAction(input)).toEqual({
      status: "stale",
    });
  });
  it("preserves the conversation conflict", async () => {
    mocks.reviewHistoricalReply.mockResolvedValue({
      outcome: "triage_conflict",
      triageLockVersion: 8,
      lastActorDisplayName: "Pat",
    });
    expect(await reviewHistoricalReplyAction(input)).toEqual({
      status: "conflict",
      triageLockVersion: 8,
      lastActorDisplayName: "Pat",
    });
  });
  it("fails closed on unavailable database", async () => {
    mocks.reviewHistoricalReply.mockRejectedValue(
      new Error("database unavailable"),
    );
    expect(await reviewHistoricalReplyAction(input)).toEqual({
      status: "error",
      code: "unavailable",
    });
  });
  it("retains a historical review when LinkedIn stop scope is incomplete", async () => {
    mocks.reviewHistoricalReply.mockRejectedValue(
      new LinkedInControlInventoryIncompleteError(),
    );
    expect(await reviewHistoricalReplyAction(input)).toEqual({
      status: "error",
      code: "linkedin_control_incomplete",
    });
    expectNotRefreshed();
  });
});

it("keeps an unmatched reply unlinked when LinkedIn stop scope is incomplete", async () => {
  mocks.linkUnmatchedReply.mockRejectedValue(
    new LinkedInControlInventoryIncompleteError(),
  );
  expect(await linkUnmatchedReplyAction(linkInput)).toEqual({
    status: "error",
    code: "linkedin_control_incomplete",
  });
  expectNotRefreshed();
});
