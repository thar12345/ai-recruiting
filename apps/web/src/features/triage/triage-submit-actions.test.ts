// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  inboxEnabled: vi.fn(),
  loadMessageDraftState: vi.fn(),
  checkImage: vi.fn(),
  loadTriageSubmissionCardPreview: vi.fn(),
  logError: vi.fn(),
  refresh: vi.fn(),
  requestMessageDraft: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleWake: vi.fn(),
  submitFromTriage: vi.fn(),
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
vi.mock("@/server/slack-card-image-check", () => ({
  slackCardImageChecker: { check: mocks.checkImage },
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleWake,
}));
vi.mock("./triage-runtime-availability.server", () => ({
  triageClassifierEnabled: () => false,
  triageInboxEnabled: mocks.inboxEnabled,
}));

import {
  loadSubmitCardPreviewAction,
  loadSubmitNoteDraftStateAction,
  requestSubmitNoteDraftAction,
  submitFromTriageAction,
} from "./triage-submit-actions";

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
const draftId = "55555555-5555-4555-8555-555555555555";
const outboxEventId = "66666666-6666-4666-8666-666666666666";
const uuid = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

const firstDraftInput = Object.freeze({
  complaint: null,
  conversationId,
  idempotencyKey,
  previousDraftId: null,
});
const regenerateInput = Object.freeze({
  complaint: {
    chips: ["too_generic", "inaccurate"],
    text: "  Reads like any SDR.  ",
    wanted: "  Lead with the quota history.  ",
  },
  conversationId,
  idempotencyKey,
  previousDraftId: draftId,
});
const submitInput = Object.freeze({
  conversationId,
  expectedLockVersion: 4,
  idempotencyKey,
  noteText: "  Dana ran outbound at Plaid and asked for times next week.  ",
  removeEmployerLogo: true,
  sourceDraftId: draftId,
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

describe("the Submit gate and guard", () => {
  it("refuses every action before the guard or any database call while the tab is off", async () => {
    mocks.inboxEnabled.mockReturnValue(false);
    const refused = { code: "not_enabled", status: "error" };
    expect(await loadSubmitCardPreviewAction(conversationId)).toEqual(refused);
    expect(await loadSubmitNoteDraftStateAction(conversationId)).toEqual(
      refused,
    );
    expect(await requestSubmitNoteDraftAction(firstDraftInput)).toEqual(
      refused,
    );
    expect(await submitFromTriageAction(submitInput)).toEqual(refused);
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("leaves the Member guard's redirect uncaught", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    await expect(loadSubmitNoteDraftStateAction(conversationId)).rejects.toBe(
      redirect,
    );
    await expect(requestSubmitNoteDraftAction(firstDraftInput)).rejects.toBe(
      redirect,
    );
    await expect(submitFromTriageAction(submitInput)).rejects.toBe(redirect);
    await expect(loadSubmitCardPreviewAction(conversationId)).rejects.toBe(
      redirect,
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});

describe("loadSubmitNoteDraftStateAction", () => {
  it("reads the note draft for the server's actor and maps it", async () => {
    mocks.loadMessageDraftState.mockResolvedValue({
      draft: {
        draftId,
        regeneratedFromDraftId: null,
        sources: [
          { label: "profile", type: "profile_snapshot" },
          { label: "reply", type: "message" },
          { label: "reply", type: "message" },
        ],
        status: "suggested",
        text: "Dana ran outbound at Plaid.",
        unverifiedProperNouns: [],
      },
      generatedAt: "2026-09-17T10:00:00.000Z",
      included: {
        clientReviewEnabled: false,
        linkedinUrl: "https://linkedin.com/in/danafox",
        profileSnapshotAvailable: true,
        transcriptMessageCount: 4,
      },
      job: {
        attemptNumber: 1,
        createdAt: "2026-09-17T09:59:00.000Z",
        errorCode: null,
        jobId: "77777777-7777-4777-8777-777777777777",
        status: "succeeded",
        triggerKind: "first_draft",
      },
      outcome: "loaded",
    });
    expect(await loadSubmitNoteDraftStateAction(conversationId)).toEqual({
      draft: {
        draft: {
          draftId,
          sources: ["profile", "reply"],
          text: "Dana ran outbound at Plaid.",
        },
        kind: "idle",
      },
      included: {
        clientReviewEnabled: false,
        linkedinUrl: "https://linkedin.com/in/danafox",
        profileSnapshotAvailable: true,
        transcriptMessageCount: 4,
      },
      status: "loaded",
    });
    expect(mocks.loadMessageDraftState).toHaveBeenCalledWith({
      actor,
      conversationId,
      draftKind: "submission_note",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expectNotRefreshed();
  });

  it.each([
    ["thread_unmatched", { status: "stale" }],
    ["not_found", { code: "not_found", status: "error" }],
    ["actor_forbidden", { code: "unavailable", status: "error" }],
    ["invalid_request", { code: "unavailable", status: "error" }],
  ])("maps %s without a refresh", async (outcome, state) => {
    mocks.loadMessageDraftState.mockResolvedValue({ outcome });
    expect(await loadSubmitNoteDraftStateAction(conversationId)).toEqual(state);
    expectNotRefreshed();
  });

  it("refuses a malformed id without a database call", async () => {
    expect(await loadSubmitNoteDraftStateAction("thread")).toEqual({
      code: "not_found",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("logs a thrown read with its operation only", async () => {
    mocks.loadMessageDraftState.mockRejectedValue(new Error("reset"));
    expect(await loadSubmitNoteDraftStateAction(conversationId)).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      { correlation_id: uuid, operation: "load_note_draft" },
      "triage_command_failed",
    );
  });
});

describe("requestSubmitNoteDraftAction", () => {
  const created = Object.freeze({
    aiRunId: "88888888-8888-4888-8888-888888888888",
    feedbackEventId: null,
    jobId: "77777777-7777-4777-8777-777777777777",
    outboxEventId,
    outcome: "created",
  });

  it("asks for a first draft and wakes the outbox after commit", async () => {
    mocks.requestMessageDraft.mockResolvedValue(created);
    expect(await requestSubmitNoteDraftAction(firstDraftInput)).toEqual({
      status: "drafting",
    });
    expect(mocks.requestMessageDraft).toHaveBeenCalledWith({
      actor,
      complaint: null,
      conversationId,
      correlationId: uuid,
      draftKind: "submission_note",
      idempotencyKey,
      previousDraftId: null,
    });
    const correlationId =
      mocks.requestMessageDraft.mock.calls[0]?.[0].correlationId;
    expect(mocks.scheduleWake).toHaveBeenCalledWith({
      correlationId,
      outboxEventId,
    });
    expectNotRefreshed();
  });

  it("records a regeneration's complaint as the domain normalised it", async () => {
    mocks.requestMessageDraft.mockResolvedValue({
      ...created,
      feedbackEventId: "99999999-9999-4999-8999-999999999999",
    });
    expect(await requestSubmitNoteDraftAction(regenerateInput)).toEqual({
      status: "drafting",
    });
    expect(mocks.requestMessageDraft).toHaveBeenCalledWith({
      actor,
      complaint: {
        structuredFeedback: {
          complaints: ["too_generic", "inaccurate"],
          draftKind: "submission_note",
          wantedInstead: "Lead with the quota history.",
        },
        text: "Reads like any SDR.",
      },
      conversationId,
      correlationId: uuid,
      draftKind: "submission_note",
      idempotencyKey,
      previousDraftId: draftId,
    });
  });

  it.each([
    [
      "what they want instead alone",
      { ...regenerateInput.complaint, chips: [], text: " " },
      "reason_required",
    ],
    [
      "a reply draft's complaint",
      { ...regenerateInput.complaint, chips: ["wrong_tone"] },
      "invalid",
    ],
    [
      "a duplicate complaint",
      { ...regenerateInput.complaint, chips: ["too_long", "too_long"] },
      "invalid",
    ],
    [
      "an overlong wish",
      { ...regenerateInput.complaint, wanted: "x".repeat(2_001) },
      "text_too_long",
    ],
  ])("pre-validates %s as %s", async (_, complaint, code) => {
    expect(
      await requestSubmitNoteDraftAction({ ...regenerateInput, complaint }),
    ).toEqual({ code, status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a complaint without the draft",
      { ...regenerateInput, previousDraftId: null },
    ],
    [
      "a draft without a complaint",
      { ...firstDraftInput, previousDraftId: draftId },
    ],
    ["an extra field", { ...firstDraftInput, draftKind: "candidate_reply" }],
    ["a malformed id", { ...firstDraftInput, conversationId: "thread" }],
  ])("refuses %s without a database call", async (_, input) => {
    expect(await requestSubmitNoteDraftAction(input)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["replayed", { status: "drafting" }, false],
    ["draft_in_progress", { status: "drafting" }, false],
    [
      "content_unavailable",
      { reason: "could_not_finish", status: "failed" },
      false,
    ],
    ["no_profile_snapshot", { reason: "no_profile", status: "failed" }, false],
    [
      "prompt_unavailable",
      { reason: "not_configured", status: "failed" },
      false,
    ],
    ["thread_closed", { status: "stale" }, true],
    ["thread_unmatched", { status: "stale" }, true],
    ["not_found", { code: "not_found", status: "error" }, true],
    [
      "idempotency_conflict",
      { code: "idempotency_conflict", status: "error" },
      false,
    ],
    ["invalid_request", { code: "invalid", status: "error" }, false],
    ["actor_forbidden", { code: "unavailable", status: "error" }, false],
  ])("maps %s and wakes nothing", async (outcome, state, refreshes) => {
    mocks.requestMessageDraft.mockResolvedValue(
      outcome === "replayed" ? { ...created, outcome } : { outcome },
    );
    expect(await requestSubmitNoteDraftAction(firstDraftInput)).toEqual(state);
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });

  it("logs a thrown request without the complaint", async () => {
    mocks.requestMessageDraft.mockRejectedValue(new Error("reset"));
    expect(await requestSubmitNoteDraftAction(regenerateInput)).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      { correlation_id: uuid, operation: "request_note_draft" },
      "triage_command_failed",
    );
    expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain("SDR");
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });
});

describe("submitFromTriageAction", () => {
  it("submits the trimmed note with its source draft and refreshes", async () => {
    mocks.submitFromTriage.mockResolvedValue({
      outcome: "submitted",
      submissionId: "99999999-9999-4999-8999-999999999999",
      triageLockVersion: 5,
      wasReplayed: false,
    });
    expect(await submitFromTriageAction(submitInput)).toEqual({
      status: "submitted",
      triageLockVersion: 5,
    });
    expect(mocks.submitFromTriage).toHaveBeenCalledWith({
      actor,
      conversationId,
      correlationId: uuid,
      expectedLockVersion: 4,
      idempotencyKey,
      noteText: "Dana ran outbound at Plaid and asked for times next week.",
      removeEmployerLogo: true,
      sourceDraftId: draftId,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expectRefreshed();
  });

  it("keeps the logo for a page that posts no logo choice", async () => {
    mocks.submitFromTriage.mockResolvedValue({
      outcome: "submitted",
      submissionId: "99999999-9999-4999-8999-999999999999",
      triageLockVersion: 5,
      wasReplayed: false,
    });
    const legacy = Object.fromEntries(
      Object.entries(submitInput).filter(
        ([key]) => key !== "removeEmployerLogo",
      ),
    );
    expect(await submitFromTriageAction(legacy)).toEqual({
      status: "submitted",
      triageLockVersion: 5,
    });
    expect(mocks.submitFromTriage).toHaveBeenCalledWith(
      expect.objectContaining({ removeEmployerLogo: false }),
    );
  });

  it("draws a conflict with its actor and refreshes nothing", async () => {
    mocks.submitFromTriage.mockResolvedValue({
      lastActorDisplayName: "Omar",
      outcome: "triage_conflict",
      triageLockVersion: 6,
    });
    expect(await submitFromTriageAction(submitInput)).toEqual({
      lastActorDisplayName: "Omar",
      status: "conflict",
      triageLockVersion: 6,
    });
    expectNotRefreshed();
  });

  it.each([
    ["a blank note", { ...submitInput, noteText: "   " }],
    ["an overlong note", { ...submitInput, noteText: "x".repeat(4_001) }],
    ["a malformed draft id", { ...submitInput, sourceDraftId: "draft" }],
    ["a negative version", { ...submitInput, expectedLockVersion: -1 }],
    ["an extra field", { ...submitInput, status: "awaiting_delivery" }],
    [
      "a logo choice that is not a boolean",
      { ...submitInput, removeEmployerLogo: "yes" },
    ],
  ])("refuses %s without a database call", async (_, input) => {
    expect(await submitFromTriageAction(input)).toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    [
      "submission_in_flight",
      { code: "submission_in_flight", status: "error" },
      true,
    ],
    [
      "client_passed_for_role",
      { code: "client_passed_for_role", status: "error" },
      false,
    ],
    [
      "intro_already_sent",
      { code: "intro_already_sent", status: "error" },
      false,
    ],
    ["thread_closed", { status: "stale" }, true],
    ["thread_unmatched", { status: "stale" }, true],
    ["not_found", { code: "not_found", status: "error" }, true],
    [
      "role_brain_unapproved",
      { code: "role_brain_unapproved", status: "error" },
      false,
    ],
    [
      "channel_unsupported",
      { code: "channel_unsupported", status: "error" },
      false,
    ],
    ["draft_not_usable", { code: "draft_not_usable", status: "error" }, false],
    [
      "draft_already_submitted",
      { code: "draft_not_usable", status: "error" },
      false,
    ],
    [
      "idempotency_conflict",
      { code: "idempotency_conflict", status: "error" },
      false,
    ],
    ["invalid_request", { code: "invalid", status: "error" }, false],
    ["actor_forbidden", { code: "unavailable", status: "error" }, false],
  ])("maps %s", async (outcome, state, refreshes) => {
    mocks.submitFromTriage.mockResolvedValue({ outcome });
    expect(await submitFromTriageAction(submitInput)).toEqual(state);
    if (refreshes) expectRefreshed();
    else expectNotRefreshed();
  });

  it("logs a thrown submission without the note", async () => {
    mocks.submitFromTriage.mockRejectedValue(new Error("reset"));
    expect(await submitFromTriageAction(submitInput)).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      { correlation_id: uuid, operation: "submit" },
      "triage_command_failed",
    );
    expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain("Plaid");
    expectNotRefreshed();
  });
});

describe("loadSubmitCardPreviewAction", () => {
  const card = Object.freeze({
    candidateName: "Dana Fox",
    cplFirstName: "Sam",
    headline: "SDR II",
    linkedinUrl: "https://linkedin.com/in/danafox",
    presentation: Object.freeze({
      employerLogoUrl: "https://plaid.example.test/favicon.ico",
      employerName: "Plaid",
      photoUrl: "https://media.example.test/dana.jpg",
    }),
    roleTitle: "Sr SDR",
  });

  const transcript = Object.freeze({
    formatterVersion: 2,
    lines: [
      {
        at: "2026-11-02T09:00:00+00:00",
        author: "Dana Fox",
        body: "Sounds good.",
        direction: "inbound",
      },
    ],
  });

  it("reads the card and thread for the server's actor, then checks its images", async () => {
    mocks.loadTriageSubmissionCardPreview.mockResolvedValue({
      card,
      outcome: "loaded",
      transcript,
    });
    mocks.checkImage.mockImplementation(async (imageUrl: string) => {
      // The database handle is closed before any image is fetched.
      expect(mocks.close).toHaveBeenCalledOnce();
      return imageUrl === card.presentation.photoUrl ? "accepted" : "refused";
    });
    expect(await loadSubmitCardPreviewAction(conversationId)).toEqual({
      card,
      imageChecks: { logo: "refused", photo: "accepted" },
      status: "loaded",
      transcript,
    });
    expect(mocks.loadTriageSubmissionCardPreview).toHaveBeenCalledWith({
      actor,
      conversationId,
    });
    expect(mocks.checkImage.mock.calls).toEqual([
      [card.presentation.photoUrl],
      [card.presentation.employerLogoUrl],
    ]);
    expectNotRefreshed();
  });

  it("checks no image a card does not have, and reads a thrown check as unverified", async () => {
    mocks.loadTriageSubmissionCardPreview.mockResolvedValue({
      card: {
        ...card,
        presentation: { ...card.presentation, employerLogoUrl: null },
      },
      outcome: "loaded",
      transcript,
    });
    mocks.checkImage.mockRejectedValue(new Error("socket hang up"));
    expect(await loadSubmitCardPreviewAction(conversationId)).toMatchObject({
      imageChecks: { logo: null, photo: "unverified" },
      status: "loaded",
    });
    expect(mocks.checkImage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["thread_unmatched", { status: "stale" }],
    ["not_found", { code: "not_found", status: "error" }],
    ["actor_forbidden", { code: "unavailable", status: "error" }],
    ["invalid_request", { code: "unavailable", status: "error" }],
  ])("maps %s and fails closed", async (outcome, state) => {
    mocks.loadTriageSubmissionCardPreview.mockResolvedValue({ outcome });
    expect(await loadSubmitCardPreviewAction(conversationId)).toEqual(state);
    expectNotRefreshed();
    expect(mocks.checkImage).not.toHaveBeenCalled();
  });

  it.each([["thread"], [null], [{ conversationId }]])(
    "refuses %j without a database call",
    async (input) => {
      expect(await loadSubmitCardPreviewAction(input)).toEqual({
        code: "not_found",
        status: "error",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("logs a thrown read with its operation only", async () => {
    mocks.loadTriageSubmissionCardPreview.mockRejectedValue(
      new Error("Dana Fox at Plaid"),
    );
    expect(await loadSubmitCardPreviewAction(conversationId)).toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      { correlation_id: uuid, operation: "load_card_preview" },
      "triage_command_failed",
    );
    expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain("Plaid");
  });
});
