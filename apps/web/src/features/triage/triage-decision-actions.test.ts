// @vitest-environment node

import { LinkedInControlInventoryIncompleteError } from "@provena/application";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  closeTriageThreadNotInterested: vi.fn(),
  createDatabase: vi.fn(),
  declineTriageThread: vi.fn(),
  inboxEnabled: vi.fn(),
  logError: vi.fn(),
  refresh: vi.fn(),
  requireActiveMember: vi.fn(),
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
  triageClassifierEnabled: () => false,
  triageInboxEnabled: mocks.inboxEnabled,
}));

import {
  closeTriageThreadNotInterestedAction,
  declineTriageThreadAction,
} from "./triage-decision-actions";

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
const antiPatternId = "55555555-5555-4555-8555-555555555555";
const uuid = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

const declineInput = Object.freeze({
  chips: ["too_senior", antiPatternId],
  conversationId,
  expectedLockVersion: 4,
  idempotencyKey,
  text: "  Strong AE profile, the Role needs an SDR.  ",
});
const notInterestedInput = Object.freeze({
  chips: ["happy_where_they_are"],
  conversationId,
  expectedLockVersion: 4,
  idempotencyKey,
  text: "",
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
  mocks.requireActiveMember.mockResolvedValue(member);
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue(mocks);
});

describe("the decision gate and guard", () => {
  it("refuses both before the guard or any database call while the tab is off", async () => {
    mocks.inboxEnabled.mockReturnValue(false);
    const refused = { code: "not_enabled", status: "error" };
    expect(await declineTriageThreadAction(declineInput)).toEqual(refused);
    expect(
      await closeTriageThreadNotInterestedAction(notInterestedInput),
    ).toEqual(refused);
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("leaves the Member guard's redirect uncaught", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    await expect(declineTriageThreadAction(declineInput)).rejects.toBe(
      redirect,
    );
    await expect(
      closeTriageThreadNotInterestedAction(notInterestedInput),
    ).rejects.toBe(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["an extra field", { ...declineInput, memberId: member.id }],
    ["a malformed id", { ...declineInput, conversationId: "thread" }],
    ["a negative version", { ...declineInput, expectedLockVersion: -1 }],
    ["too many chips", { ...declineInput, chips: Array(33).fill("x") }],
    ["a non-string chip", { ...declineInput, chips: [1] }],
  ])("refuses %s without a database call", async (_, input) => {
    expect(await declineTriageThreadAction(input)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(await closeTriageThreadNotInterestedAction(input)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    [{ chips: [], text: "   " }, "reason_required"],
    [{ chips: [], text: "x".repeat(2_001) }, "text_too_long"],
    [{ chips: ["too_senior", "too_senior"], text: "" }, "invalid"],
    [{ chips: ["happy_where_they_are"], text: "" }, "invalid"],
  ])("pre-validates a Decline reason %j as %s", async (reason, code) => {
    expect(
      await declineTriageThreadAction({ ...declineInput, ...reason }),
    ).toEqual({ code, status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a Decline chip on Not interested without a database call", async () => {
    expect(
      await closeTriageThreadNotInterestedAction({
        ...notInterestedInput,
        chips: ["too_senior"],
      }),
    ).toEqual({ code: "invalid", status: "error" });
    expect(
      await closeTriageThreadNotInterestedAction({
        ...notInterestedInput,
        chips: [antiPatternId],
      }),
    ).toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("declineTriageThreadAction", () => {
  it("declines with the server's actor, the trimmed text and refreshes", async () => {
    mocks.declineTriageThread.mockResolvedValue({
      feedbackEventId: "66666666-6666-4666-8666-666666666666",
      outcome: "declined",
      triageLockVersion: 5,
      wasReplayed: false,
    });
    expect(await declineTriageThreadAction(declineInput)).toEqual({
      status: "declined",
      triageLockVersion: 5,
    });
    expect(mocks.declineTriageThread).toHaveBeenCalledWith({
      actor,
      chips: ["too_senior", antiPatternId],
      conversationId,
      correlationId: uuid,
      expectedLockVersion: 4,
      idempotencyKey,
      text: "Strong AE profile, the Role needs an SDR.",
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expectRefreshed();
  });

  it("draws a conflict with its actor and refreshes nothing", async () => {
    mocks.declineTriageThread.mockResolvedValue({
      lastActorDisplayName: "Omar",
      outcome: "triage_conflict",
      triageLockVersion: 6,
    });
    expect(await declineTriageThreadAction(declineInput)).toEqual({
      lastActorDisplayName: "Omar",
      status: "conflict",
      triageLockVersion: 6,
    });
    expectNotRefreshed();
  });

  it.each([
    ["thread_closed", { status: "stale" }, true],
    ["thread_unmatched", { status: "stale" }, true],
    ["not_found", { code: "not_found", status: "error" }, true],
    ["unknown_chip", { code: "stale_reason", status: "error" }, false],
    ["reason_required", { code: "reason_required", status: "error" }, false],
    ["text_too_long", { code: "text_too_long", status: "error" }, false],
    ["duplicate_chip", { code: "invalid", status: "error" }, false],
    ["invalid_request", { code: "invalid", status: "error" }, false],
    [
      "idempotency_conflict",
      { code: "idempotency_conflict", status: "error" },
      false,
    ],
    ["actor_forbidden", { code: "unavailable", status: "error" }, false],
  ])("maps %s", async (outcome, state, refreshes) => {
    mocks.declineTriageThread.mockResolvedValue({ outcome });
    expect(await declineTriageThreadAction(declineInput)).toEqual(state);
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });

  it("logs a thrown error with a correlation id only and closes the handle", async () => {
    mocks.declineTriageThread.mockRejectedValue(new Error("connection reset"));
    expect(await declineTriageThreadAction(declineInput)).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      { correlation_id: uuid, operation: "decline" },
      "triage_command_failed",
    );
    expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain(
      "Strong AE",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expectNotRefreshed();
  });
});

describe("closeTriageThreadNotInterestedAction", () => {
  it.each(["created", "already_suppressed"])(
    "closes and refreshes when the suppression is %s",
    async (suppressionOutcome) => {
      mocks.closeTriageThreadNotInterested.mockResolvedValue({
        feedbackEventId: "66666666-6666-4666-8666-666666666666",
        outcome: "closed_not_interested",
        suppressionId: "77777777-7777-4777-8777-777777777777",
        suppressionOutcome,
        triageLockVersion: 5,
        wasReplayed: false,
      });
      expect(
        await closeTriageThreadNotInterestedAction(notInterestedInput),
      ).toEqual({ status: "closed_not_interested", triageLockVersion: 5 });
      expect(mocks.closeTriageThreadNotInterested).toHaveBeenCalledWith({
        actor,
        chips: ["happy_where_they_are"],
        conversationId,
        correlationId: uuid,
        expectedLockVersion: 4,
        idempotencyKey,
        text: null,
      });
      expect(mocks.declineTriageThread).not.toHaveBeenCalled();
      expectRefreshed();
    },
  );

  it.each([
    ["thread_closed", { status: "stale" }, true],
    ["thread_unmatched", { status: "stale" }, true],
    ["not_found", { code: "not_found", status: "error" }, true],
    [
      "no_suppression_identifier",
      { code: "no_suppression_identifier", status: "error" },
      false,
    ],
    ["unknown_chip", { code: "invalid", status: "error" }, false],
    ["text_too_long", { code: "text_too_long", status: "error" }, false],
    ["actor_forbidden", { code: "unavailable", status: "error" }, false],
  ])("maps %s", async (outcome, state, refreshes) => {
    mocks.closeTriageThreadNotInterested.mockResolvedValue({ outcome });
    expect(
      await closeTriageThreadNotInterestedAction(notInterestedInput),
    ).toEqual(state);
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });

  it("names the operation when the command throws", async () => {
    mocks.closeTriageThreadNotInterested.mockRejectedValue(new Error("boom"));
    expect(
      await closeTriageThreadNotInterestedAction(notInterestedInput),
    ).toEqual({ code: "unavailable", status: "error" });
    expect(mocks.logError).toHaveBeenCalledWith(
      { correlation_id: uuid, operation: "close_not_interested" },
      "triage_command_failed",
    );
  });
});

it("reports incomplete LinkedIn scope without closing or refreshing the thread", async () => {
  mocks.closeTriageThreadNotInterested.mockRejectedValue(
    new LinkedInControlInventoryIncompleteError(),
  );
  expect(
    await closeTriageThreadNotInterestedAction(notInterestedInput),
  ).toEqual({ status: "error", code: "linkedin_control_incomplete" });
  expectNotRefreshed();
});
