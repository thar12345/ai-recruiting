// @vitest-environment node

import { LinkedInControlInventoryIncompleteError } from "@provena/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  inboxEnabled: vi.fn(),
  logError: vi.fn(),
  refresh: vi.fn(),
  requireActiveMember: vi.fn(),
  loadTriageThread: vi.fn(),
  resolveLinkedInReplyQuarantine: vi.fn(),
  revalidatePath: vi.fn(),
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
  triageInboxEnabled: mocks.inboxEnabled,
}));

import { resolveLinkedInReviewAction } from "./triage-linkedin-review-actions";

const member = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const actor = Object.freeze({
  actorAuthUserId: member.authUserId,
  actorMemberId: member.id,
});
const observationId = "33333333-3333-4333-8333-333333333333";
const idempotencyKey = "44444444-4444-4444-8444-444444444444";
const enrollmentId = "55555555-5555-4555-8555-555555555555";
const conversationId = "66666666-6666-4666-8666-666666666666";
const uuid = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

const link = Object.freeze({
  enrollmentId,
  expectedVersion: 1,
  idempotencyKey,
  kind: "link" as const,
  note: "",
  observationId,
});
const dismiss = Object.freeze({
  enrollmentId: null,
  expectedVersion: 1,
  idempotencyKey,
  kind: "dismiss" as const,
  note: "  Recruiter from another agency.  ",
  observationId,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.inboxEnabled.mockReturnValue(true);
  mocks.requireActiveMember.mockResolvedValue(member);
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue(mocks);
});

describe("resolveLinkedInReviewAction", () => {
  it("refuses before the guard or any database while Triage is off", async () => {
    mocks.inboxEnabled.mockReturnValue(false);
    expect(await resolveLinkedInReviewAction(link)).toEqual({
      code: "not_enabled",
      status: "error",
    });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("lets the Member guard's redirect through", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    await expect(resolveLinkedInReviewAction(link)).rejects.toBe(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["an extra key", { ...link, roleId: enrollmentId }],
    ["a link without a choice", { ...link, enrollmentId: null }],
    ["a link with a note", { ...link, note: "x" }],
    ["a dismissal naming a choice", { ...dismiss, enrollmentId }],
    ["a zero version", { ...link, expectedVersion: 0 }],
    ["a bad observation", { ...link, observationId: "x" }],
    ["a bad key", { ...link, idempotencyKey: "x" }],
    ["an unknown decision", { ...link, kind: "resume" }],
  ])("refuses %s without opening the database", async (_name, input) => {
    expect(
      await resolveLinkedInReviewAction(
        input as Parameters<typeof resolveLinkedInReviewAction>[0],
      ),
    ).toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses an over-long note once trimmed", async () => {
    expect(
      await resolveLinkedInReviewAction({
        ...dismiss,
        note: ` ${"x".repeat(2001)} `,
      }),
    ).toEqual({ code: "note_too_long", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("links to one offered enrollment and follows its Role conversation", async () => {
    mocks.resolveLinkedInReplyQuarantine.mockResolvedValue({
      conversationId,
      decision: "link",
      outcome: "resolved",
      replayed: false,
      version: 2,
    });
    mocks.loadTriageThread.mockResolvedValue({ outcome: "loaded" });
    expect(await resolveLinkedInReviewAction(link)).toEqual({
      conversationId,
      conversationReadable: true,
      status: "linked",
    });
    expect(mocks.loadTriageThread).toHaveBeenCalledWith({
      actor,
      conversationId,
    });
    expect(mocks.resolveLinkedInReplyQuarantine).toHaveBeenCalledWith({
      actor,
      correlationId: uuid,
      decision: { enrollmentId, kind: "link" },
      expectedVersion: 1,
      idempotencyKey,
      observationId,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/triage");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "not yet in Triage",
      () => mocks.loadTriageThread.mockResolvedValue({ outcome: "not_found" }),
    ],
    [
      "unreadable",
      () => mocks.loadTriageThread.mockRejectedValue(new Error("x")),
    ],
  ])(
    "still reports a stored link whose conversation is %s, without offering it",
    async (_name, arrange) => {
      mocks.resolveLinkedInReplyQuarantine.mockResolvedValue({
        conversationId,
        decision: "link",
        outcome: "resolved",
        replayed: false,
        version: 2,
      });
      arrange();
      expect(await resolveLinkedInReviewAction(link)).toEqual({
        conversationId,
        conversationReadable: false,
        status: "linked",
      });
      expect(mocks.revalidatePath).toHaveBeenCalledWith("/triage");
    },
  );

  it("dismisses with the trimmed note and resumes nothing", async () => {
    mocks.resolveLinkedInReplyQuarantine.mockResolvedValue({
      conversationId: null,
      decision: "dismiss",
      outcome: "resolved",
      replayed: true,
      version: 2,
    });
    expect(await resolveLinkedInReviewAction(dismiss)).toEqual({
      status: "dismissed",
    });
    expect(mocks.loadTriageThread).not.toHaveBeenCalled();
    expect(mocks.resolveLinkedInReplyQuarantine).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: { kind: "dismiss", note: "Recruiter from another agency." },
      }),
    );
  });

  it("records no note for a blank dismissal", async () => {
    mocks.resolveLinkedInReplyQuarantine.mockResolvedValue({
      conversationId: null,
      decision: "dismiss",
      outcome: "resolved",
      replayed: false,
      version: 2,
    });
    await resolveLinkedInReviewAction({ ...dismiss, note: "   " });
    expect(mocks.resolveLinkedInReplyQuarantine).toHaveBeenCalledWith(
      expect.objectContaining({ decision: { kind: "dismiss", note: null } }),
    );
  });

  it.each([
    [{ outcome: "quarantine_conflict", version: 2 }, "conflict", true],
    [{ outcome: "already_resolved" }, "already_resolved", true],
    [{ outcome: "enrollment_not_offered" }, "choice_not_offered", true],
    [{ outcome: "not_found" }, "not_found", true],
    [{ outcome: "incomplete" }, "incomplete", false],
    [{ outcome: "idempotency_conflict" }, "idempotency_conflict", false],
    [{ outcome: "invalid_request" }, "invalid", false],
    [{ outcome: "actor_forbidden" }, "unavailable", false],
  ])("maps %j to %s", async (result, code, refreshes) => {
    mocks.resolveLinkedInReplyQuarantine.mockResolvedValue(result);
    expect(await resolveLinkedInReviewAction(link)).toEqual({
      code,
      status: "error",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshes ? 1 : 0);
  });

  it("logs a thrown command without its input and says it did not save", async () => {
    mocks.resolveLinkedInReplyQuarantine.mockRejectedValue(
      new Error("private body"),
    );
    expect(await resolveLinkedInReviewAction(link)).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain(
      "private body",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("tells an incomplete LinkedIn inventory apart from a failed save", async () => {
    mocks.resolveLinkedInReplyQuarantine.mockRejectedValue(
      new LinkedInControlInventoryIncompleteError(),
    );
    expect(await resolveLinkedInReviewAction(link)).toEqual({
      code: "incomplete",
      status: "error",
    });
  });

  it("still answers a confirmed link when the refresh throws", async () => {
    mocks.resolveLinkedInReplyQuarantine.mockResolvedValue({
      conversationId,
      decision: "link",
      outcome: "resolved",
      replayed: false,
      version: 2,
    });
    mocks.loadTriageThread.mockResolvedValue({ outcome: "loaded" });
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("cache");
    });
    expect(await resolveLinkedInReviewAction(link)).toEqual({
      conversationId,
      conversationReadable: true,
      status: "linked",
    });
  });

  it("closes the handle even when closing fails", async () => {
    mocks.close.mockRejectedValue(new Error("close"));
    mocks.resolveLinkedInReplyQuarantine.mockResolvedValue({
      outcome: "not_found",
    });
    expect(await resolveLinkedInReviewAction(link)).toEqual({
      code: "not_found",
      status: "error",
    });
  });
});
