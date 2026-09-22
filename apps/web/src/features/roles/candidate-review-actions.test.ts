// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approveReviewedCandidate: vi.fn(),
  rejectReviewedCandidate: vi.fn(),
  skipReviewedCandidate: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCandidateReviewQueue: vi.fn(),
  loadCandidateReviewDetail: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  approveReviewedCandidateAction,
  rejectReviewedCandidateAction,
  skipReviewedCandidateAction,
} from "./candidate-review-actions";

const actor = {
  id: "00000000-0000-4000-8000-000000000101",
  authUserId: "00000000-0000-4000-8000-000000000102",
};
const fields = {
  roleId: "00000000-0000-4000-8000-000000000201",
  runId: "00000000-0000-4000-8000-000000000202",
  resultId: "00000000-0000-4000-8000-000000000203",
  candidacyId: "00000000-0000-4000-8000-000000000204",
  profileSnapshotId: "00000000-0000-4000-8000-000000000205",
  strategyVersionId: "00000000-0000-4000-8000-000000000206",
  expectedLockVersion: "9007199254740993",
  expectedReviewDisposition: "pending",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
};
const nextResultId = "00000000-0000-4000-8000-000000000208";
const receipt = {
  roleId: fields.roleId,
  runId: fields.runId,
  resultId: fields.resultId,
  candidacyId: fields.candidacyId,
  profileSnapshotId: fields.profileSnapshotId,
  strategyVersionId: fields.strategyVersionId,
  reviewActionId: "00000000-0000-4000-8000-000000000301",
  stateEventId: "00000000-0000-4000-8000-000000000302",
  auditEventId: "00000000-0000-4000-8000-000000000303",
  actorMemberId: actor.id,
  occurredAt: new Date("2026-09-21T00:00:00Z"),
  resultingLockVersion: "9007199254740994",
};
function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({
    ...fields,
    pass: "pending",
    afterResultId: "",
    ...overrides,
  }))
    submitted.set(key, value);
  return submitted;
}
const idle = { status: "idle" } as const;

describe("approveReviewedCandidateAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      approveReviewedCandidate: mocks.approveReviewedCandidate,
      rejectReviewedCandidate: mocks.rejectReviewedCandidate,
      loadCandidateReviewQueue: mocks.loadCandidateReviewQueue,
      loadCandidateReviewDetail: mocks.loadCandidateReviewDetail,
      close: mocks.close,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.approveReviewedCandidate.mockResolvedValue({
      outcome: "approved",
      receipt,
    });
    mocks.loadCandidateReviewQueue.mockResolvedValue({
      outcome: "no_pending_candidates",
      queue: { selectedResultId: null, nextResultId: null },
    });
    mocks.redirect.mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });
  });

  it("uses the authenticated Member pair and exact viewed evidence in one command", async () => {
    await expect(approveReviewedCandidateAction(idle, form())).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledExactlyOnceWith({
      ...fields,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: expect.any(String),
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${fields.roleId}`,
      "layout",
    );
    expect(mocks.redirect).toHaveBeenCalledWith(
      `/roles/${fields.roleId}/review?run=${fields.runId}&pass=pending&candidate=${fields.resultId}`,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    { roleId: "invalid" },
    { runId: "invalid" },
    { resultId: "invalid" },
    { candidacyId: "invalid" },
    { profileSnapshotId: "invalid" },
    { strategyVersionId: "invalid" },
    { idempotencyKey: "invalid" },
    { expectedLockVersion: "-1" },
    { expectedLockVersion: "01" },
    { expectedLockVersion: "1.5" },
    { expectedReviewDisposition: "approved" },
  ])(
    "rejects invalid form values %# without opening a database",
    async (overrides) => {
      await expect(
        approveReviewedCandidateAction(idle, form(overrides)),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["duplicate", "missing", "actor", "decision"])(
    "rejects a %s field attack",
    async (kind) => {
      const submitted = form();
      if (kind === "duplicate") submitted.append("resultId", fields.resultId);
      if (kind === "missing") submitted.delete("profileSnapshotId");
      if (kind === "actor") submitted.set("actorMemberId", actor.id);
      if (kind === "decision") submitted.set("action", "reject");
      await expect(
        approveReviewedCandidateAction(idle, submitted),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("accepts framework action fields without forwarding them to the database", async () => {
    const submitted = form();
    submitted.set("$ACTION_REF_synthetic", "synthetic");
    await expect(
      approveReviewedCandidateAction(idle, submitted),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(
      mocks.approveReviewedCandidate.mock.calls[0]?.[0],
    ).not.toHaveProperty("$ACTION_REF_synthetic");
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(approveReviewedCandidateAction(idle, form())).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["idempotency_conflict", "conflict"],
    ["state_conflict", "conflict"],
    ["evidence_conflict", "conflict"],
    ["role_inactive", "unavailable"],
    ["role_brain_not_approved", "unavailable"],
    ["run_not_finished", "unavailable"],
    ["not_found", "unavailable"],
    ["ineligible", "unavailable"],
    ["suppressed", "unavailable"],
  ])("keeps the current candidate after %s", async (outcome, code) => {
    mocks.approveReviewedCandidate.mockResolvedValueOnce({ outcome });
    await expect(approveReviewedCandidateAction(idle, form())).resolves.toEqual(
      { status: "error", code },
    );
    expect(mocks.loadCandidateReviewQueue).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("advances only after a confirmed save and a fresh queue for the same run", async () => {
    mocks.loadCandidateReviewQueue.mockResolvedValueOnce({
      outcome: "selected_not_reviewable",
      queue: { selectedResultId: nextResultId, nextResultId },
    });
    await expect(approveReviewedCandidateAction(idle, form())).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mocks.loadCandidateReviewQueue).toHaveBeenCalledExactlyOnceWith({
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      roleId: fields.roleId,
      runId: fields.runId,
      resultId: fields.resultId,
      pass: "pending",
      afterResultId: null,
    });
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(
      `/roles/${fields.roleId}/review?run=${fields.runId}&pass=pending&candidate=${nextResultId}`,
    );
    expect(mocks.close.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.redirect.mock.invocationCallOrder[0]!,
    );
  });

  it("retries an uncertain response with the same key and frozen expected state", async () => {
    mocks.approveReviewedCandidate.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );
    const uncertain = await approveReviewedCandidateAction(idle, form());
    expect(uncertain).toEqual({ status: "error", code: "unavailable" });
    expect(mocks.redirect).not.toHaveBeenCalled();
    mocks.approveReviewedCandidate.mockResolvedValueOnce({
      outcome: "replayed",
      receipt,
    });
    await expect(
      approveReviewedCandidateAction(uncertain, form()),
    ).rejects.toThrow("NEXT_REDIRECT");
    for (const [submitted] of mocks.approveReviewedCandidate.mock.calls)
      expect(submitted).toMatchObject(fields);
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledTimes(2);
  });

  it.each(["queue_exception", "queue_refusal", "revalidation"])(
    "preserves saved truth after a %s failure",
    async (failure) => {
      if (failure === "queue_exception")
        mocks.loadCandidateReviewQueue.mockRejectedValueOnce(
          new Error("read unavailable"),
        );
      if (failure === "queue_refusal")
        mocks.loadCandidateReviewQueue.mockResolvedValueOnce({
          outcome: "actor_forbidden",
        });
      if (failure === "revalidation")
        mocks.revalidatePath.mockImplementationOnce(() => {
          throw new Error("revalidation unavailable");
        });
      await expect(
        approveReviewedCandidateAction(idle, form()),
      ).resolves.toMatchObject({
        status: "success",
        navigationUnavailable: true,
      });
      expect(mocks.redirect).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
      if (failure !== "revalidation") {
        expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
          `/roles/${fields.roleId}`,
          "layout",
        );
        expect(mocks.revalidatePath.mock.invocationCallOrder[0]).toBeLessThan(
          mocks.loadCandidateReviewQueue.mock.invocationCallOrder[0]!,
        );
      }
    },
  );

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing raw errors",
    async (failure) => {
      const failingMock =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failingMock.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });
      await expect(
        approveReviewedCandidateAction(idle, form()),
      ).resolves.toEqual({ status: "error", code: "unavailable" });
      expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
      expect(mocks.redirect).not.toHaveBeenCalled();
    },
  );

  it("does not report a confirmed write as failed when closing the handle fails", async () => {
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(approveReviewedCandidateAction(idle, form())).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledOnce();
  });
});

describe("skipReviewedCandidateAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      skipReviewedCandidate: mocks.skipReviewedCandidate,
      loadCandidateReviewQueue: mocks.loadCandidateReviewQueue,
      loadCandidateReviewDetail: mocks.loadCandidateReviewDetail,
      close: mocks.close,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.skipReviewedCandidate.mockResolvedValue({
      outcome: "skipped",
      receipt: {
        ...receipt,
        stateEventId: null,
        feedbackEventId: null,
        resultingLockVersion: fields.expectedLockVersion,
      },
    });
    mocks.loadCandidateReviewQueue.mockResolvedValue({
      outcome: "loaded",
      queue: { selectedResultId: nextResultId, nextResultId },
    });
    mocks.redirect.mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });
  });

  it("records Skip without terminal fields and advances through the pending queue", async () => {
    await expect(skipReviewedCandidateAction(idle, form())).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mocks.skipReviewedCandidate).toHaveBeenCalledExactlyOnceWith({
      ...fields,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: expect.any(String),
    });
    expect(mocks.loadCandidateReviewQueue).toHaveBeenCalledExactlyOnceWith({
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      roleId: fields.roleId,
      runId: fields.runId,
      resultId: fields.resultId,
      pass: "pending",
      afterResultId: null,
    });
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(
      `/roles/${fields.roleId}/review?run=${fields.runId}&pass=pending&candidate=${nextResultId}`,
    );
  });

  it("keeps a skipped pass bounded by the current result after a re-Skip", async () => {
    const submitted = form({
      expectedReviewDisposition: "skipped",
      pass: "skipped",
      afterResultId: "00000000-0000-4000-8000-000000000199",
    });
    await expect(skipReviewedCandidateAction(idle, submitted)).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mocks.loadCandidateReviewQueue).toHaveBeenCalledExactlyOnceWith({
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      roleId: fields.roleId,
      runId: fields.runId,
      resultId: null,
      pass: "skipped",
      afterResultId: fields.resultId,
    });
    expect(mocks.redirect).toHaveBeenCalledWith(
      `/roles/${fields.roleId}/review?run=${fields.runId}&pass=skipped&after=${fields.resultId}&candidate=${nextResultId}`,
    );
  });

  it.each([
    { pass: "unknown" },
    { pass: "pending", afterResultId: fields.resultId },
    { pass: "skipped", afterResultId: "not-a-uuid" },
  ])(
    "rejects malformed navigation context %# before database access",
    async (overrides) => {
      await expect(
        skipReviewedCandidateAction(idle, form(overrides)),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.skipReviewedCandidate).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["actor_forbidden", "forbidden"],
    ["invalid_request", "invalid"],
    ["role_inactive", "refused"],
    ["role_brain_not_approved", "refused"],
    ["suppressed", "refused"],
  ])("reports %s as a definitive %s response", async (outcome, code) => {
    mocks.skipReviewedCandidate.mockResolvedValueOnce({ outcome });
    await expect(skipReviewedCandidateAction(idle, form())).resolves.toEqual({
      status: "error",
      code,
    });
    expect(mocks.loadCandidateReviewQueue).not.toHaveBeenCalled();
  });

  it("reserves unavailable for an uncertain command exception", async () => {
    mocks.skipReviewedCandidate.mockRejectedValueOnce(
      new Error("synthetic transport loss"),
    );
    await expect(skipReviewedCandidateAction(idle, form())).resolves.toEqual({
      status: "error",
      code: "unavailable",
    });
  });

  it("preserves confirmed Skip truth when the navigation read fails", async () => {
    mocks.loadCandidateReviewQueue.mockRejectedValueOnce(
      new Error("synthetic queue failure"),
    );
    await expect(skipReviewedCandidateAction(idle, form())).resolves.toEqual({
      status: "success",
      navigationUnavailable: true,
    });
    expect(mocks.skipReviewedCandidate).toHaveBeenCalledOnce();
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});

function rejectionForm(
  reason:
    | Readonly<{ kind: "standard"; code: string; note?: string }>
    | Readonly<{
        kind: "brain";
        itemId: string;
        versionId: string;
        note?: string;
      }>
    | Readonly<{ kind: "custom"; text: string }>,
) {
  const submitted = form();
  submitted.set("reasonKind", reason.kind);
  if (reason.kind === "standard") {
    submitted.set("reasonCode", reason.code);
    submitted.set("reasonCatalogVersion", "1");
    submitted.set("reasonText", reason.note ?? "");
  } else if (reason.kind === "brain") {
    submitted.set("reasonItemId", reason.itemId);
    submitted.set("reasonVersionId", reason.versionId);
    submitted.set("reasonText", reason.note ?? "");
  } else submitted.set("reasonText", reason.text);
  return submitted;
}

describe("rejectReviewedCandidateAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      approveReviewedCandidate: mocks.approveReviewedCandidate,
      rejectReviewedCandidate: mocks.rejectReviewedCandidate,
      loadCandidateReviewQueue: mocks.loadCandidateReviewQueue,
      loadCandidateReviewDetail: mocks.loadCandidateReviewDetail,
      close: mocks.close,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.rejectReviewedCandidate.mockResolvedValue({
      outcome: "rejected",
      receipt: { ...receipt, feedbackEventId: nextResultId },
    });
    mocks.loadCandidateReviewQueue.mockResolvedValue({
      outcome: "selected_not_reviewable",
      queue: { selectedResultId: nextResultId, nextResultId },
    });
    mocks.redirect.mockImplementation(() => {
      throw new Error("NEXT_REDIRECT");
    });
  });

  it.each([
    [
      "standard",
      rejectionForm({ kind: "standard", code: "too_senior", note: "Context" }),
      {
        kind: "standard",
        code: "too_senior",
        catalogVersion: 1,
        note: "Context",
      },
    ],
    [
      "Brain",
      rejectionForm({
        kind: "brain",
        itemId: "00000000-0000-4000-8000-000000000401",
        versionId: "00000000-0000-4000-8000-000000000402",
      }),
      {
        kind: "brain",
        itemId: "00000000-0000-4000-8000-000000000401",
        versionId: "00000000-0000-4000-8000-000000000402",
        note: null,
      },
    ],
  ])(
    "submits a strict %s quick pick and advances only after save",
    async (_label, submitted, reason) => {
      await expect(
        rejectReviewedCandidateAction(idle, submitted),
      ).rejects.toThrow("NEXT_REDIRECT");
      expect(mocks.rejectReviewedCandidate).toHaveBeenCalledExactlyOnceWith({
        ...fields,
        actorMemberId: actor.id,
        actorAuthUserId: actor.authUserId,
        correlationId: expect.any(String),
        reason,
      });
      expect(mocks.redirect).toHaveBeenCalledWith(
        `/roles/${fields.roleId}/review?run=${fields.runId}&pass=pending&candidate=${nextResultId}`,
      );
    },
  );

  it.each([
    rejectionForm({ kind: "custom", text: "\u00a0\u2003" }),
    rejectionForm({ kind: "standard", code: "wrong_location" }),
  ])(
    "refuses invalid reasons before authentication or database access",
    async (submitted) => {
      await expect(
        rejectReviewedCandidateAction(idle, submitted),
      ).resolves.toEqual({
        status: "error",
        code: "reason",
      });
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("fresh-reads and reports an existing rejection when Approve loses the race", async () => {
    mocks.approveReviewedCandidate.mockResolvedValueOnce({
      outcome: "state_conflict",
    });
    mocks.loadCandidateReviewDetail.mockResolvedValueOnce({
      outcome: "loaded",
      detail: {
        decision: {
          action: "reject",
          feedback: { sourceText: "Too senior", note: "Context" },
        },
      },
    });
    await expect(approveReviewedCandidateAction(idle, form())).resolves.toEqual(
      {
        status: "error",
        code: "conflict",
        existingDecision: {
          action: "reject",
          reason: "Too senior — Context",
        },
      },
    );
  });

  it("fresh-reads and reports an existing approval when Reject loses the race", async () => {
    mocks.rejectReviewedCandidate.mockResolvedValueOnce({
      outcome: "state_conflict",
    });
    mocks.loadCandidateReviewDetail.mockResolvedValueOnce({
      outcome: "loaded",
      detail: { decision: { action: "approve", feedback: null } },
    });
    await expect(
      rejectReviewedCandidateAction(
        idle,
        rejectionForm({ kind: "standard", code: "too_junior" }),
      ),
    ).resolves.toEqual({
      status: "error",
      code: "conflict",
      existingDecision: { action: "approve", reason: null },
    });
  });

  it("keeps a stale Brain refusal distinct and revalidates the Role", async () => {
    mocks.rejectReviewedCandidate.mockResolvedValueOnce({
      outcome: "reason_stale",
    });
    await expect(
      rejectReviewedCandidateAction(
        idle,
        rejectionForm({
          kind: "brain",
          itemId: "00000000-0000-4000-8000-000000000401",
          versionId: "00000000-0000-4000-8000-000000000402",
          note: "Keep me",
        }),
      ),
    ).resolves.toEqual({ status: "error", code: "stale_reason" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${fields.roleId}`,
      "layout",
    );
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("returns a definitive refusal without treating it as an uncertain write", async () => {
    mocks.rejectReviewedCandidate.mockResolvedValueOnce({
      outcome: "role_inactive",
    });
    await expect(
      rejectReviewedCandidateAction(
        idle,
        rejectionForm({ kind: "standard", code: "too_senior" }),
      ),
    ).resolves.toEqual({ status: "error", code: "refused" });
    expect(mocks.loadCandidateReviewQueue).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("preserves an authentication redirect before database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(
      rejectReviewedCandidateAction(
        idle,
        rejectionForm({ kind: "standard", code: "too_senior" }),
      ),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reserves unavailable for an uncertain command exception", async () => {
    mocks.rejectReviewedCandidate.mockRejectedValueOnce(
      new Error("synthetic transport failure"),
    );
    await expect(
      rejectReviewedCandidateAction(
        idle,
        rejectionForm({ kind: "custom", text: "Wrong problem space" }),
      ),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
  });
});
