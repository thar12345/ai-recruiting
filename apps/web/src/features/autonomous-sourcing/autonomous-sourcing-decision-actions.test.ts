// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  decideAutonomousSourcingResult: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  undoAutonomousSourcingReviewDecision: vi.fn(),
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
  autonomousSourcingDecideOutcomes,
  autonomousSourcingUndoOutcomes,
} from "@provena/domain";

import {
  decideAutonomousSourcingResultAction,
  undoAutonomousSourcingReviewDecisionAction,
} from "./autonomous-sourcing-decision-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const resultId = "00000000-0000-4000-8000-000000000301";
const judgementId = "00000000-0000-4000-8000-000000000501";
const willingnessReadId = "00000000-0000-4000-8000-000000000601";
const decisionId = "00000000-0000-4000-8000-000000000401";
const undoId = "00000000-0000-4000-8000-000000000402";
const candidacyId = "00000000-0000-4000-8000-000000000801";
const key = "00000000-0000-4000-8000-000000000207";
const decideFields = {
  decision: "approved",
  dwellMs: "4200",
  idempotencyKey: key,
  judgementId,
  willingnessReadId,
  note: "",
  queueSort: "willingness",
  quickPicks: "",
  resultId,
  roleId,
};
const undoFields = { decisionId, idempotencyKey: key, roleId };
const idle = { status: "idle" } as const;
const approved = {
  candidacyId,
  decisionId,
  outcome: "approved",
  wasReplayed: false,
};
const rejected = {
  candidacyId: null,
  decisionId,
  outcome: "rejected",
  wasReplayed: false,
};
const refused = (outcome: string, held: string | null = null) => ({
  candidacyId: null,
  decisionId: held,
  outcome,
  wasReplayed: false,
});
const undone = {
  outcome: "undone",
  undoDecisionId: undoId,
  wasReplayed: false,
};
const undoRefused = (outcome: string) => ({
  outcome,
  undoDecisionId: null,
  wasReplayed: false,
});
const pages = [
  ["/v2/sourcing"],
  [`/beta/autonomous-sourcing/${roleId}`, "layout"],
  [`/roles/${roleId}`, "layout"],
];

function form(fields: Readonly<Record<string, string>>) {
  const submitted = new FormData();
  for (const [name, value] of Object.entries(fields))
    submitted.set(name, value);
  return submitted;
}
const decideForm = (overrides: Readonly<Record<string, string>> = {}) =>
  form({ ...decideFields, ...overrides });
const rejectForm = (overrides: Readonly<Record<string, string>> = {}) =>
  decideForm({ decision: "rejected", quickPicks: "wrong_level", ...overrides });
const undoForm = (overrides: Readonly<Record<string, string>> = {}) =>
  form({ ...undoFields, ...overrides });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue({
    close: mocks.close,
    decideAutonomousSourcingResult: mocks.decideAutonomousSourcingResult,
    undoAutonomousSourcingReviewDecision:
      mocks.undoAutonomousSourcingReviewDecision,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.redirect.mockImplementation((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  });
  mocks.decideAutonomousSourcingResult.mockResolvedValue(approved);
  mocks.undoAutonomousSourcingReviewDecision.mockResolvedValue(undone);
});

describe("decideAutonomousSourcingResultAction", () => {
  it("approves with no reason, sending what was on screen with the authenticated pair", async () => {
    await expect(
      decideAutonomousSourcingResultAction(idle, decideForm()),
    ).resolves.toEqual({
      candidacyId,
      decision: "approved",
      decisionId,
      status: "success",
      wasReplayed: false,
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.decideAutonomousSourcingResult).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      decision: "approved",
      dwellMs: 4200,
      idempotencyKey: key,
      judgementId,
      willingnessReadId,
      note: null,
      queueSort: "willingness",
      quickPicks: [],
      resultId,
      roleId,
    });
    expect(mocks.revalidatePath.mock.calls).toEqual(pages);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("rejects with one reason, and sends no read and no sort when the card had none", async () => {
    mocks.decideAutonomousSourcingResult.mockResolvedValue(rejected);
    await expect(
      decideAutonomousSourcingResultAction(
        idle,
        rejectForm({ dwellMs: "", willingnessReadId: "", queueSort: "" }),
      ),
    ).resolves.toEqual({
      candidacyId: null,
      decision: "rejected",
      decisionId,
      status: "success",
      wasReplayed: false,
    });
    expect(mocks.decideAutonomousSourcingResult).toHaveBeenCalledWith(
      expect.objectContaining({
        decision: "rejected",
        dwellMs: null,
        willingnessReadId: null,
        queueSort: null,
        quickPicks: ["wrong_level"],
      }),
    );
  });

  it("sends other with its note", async () => {
    mocks.decideAutonomousSourcingResult.mockResolvedValue(rejected);
    await decideAutonomousSourcingResultAction(
      idle,
      rejectForm({ note: "Moved to a rival", quickPicks: "other" }),
    );
    expect(mocks.decideAutonomousSourcingResult).toHaveBeenCalledWith(
      expect.objectContaining({
        note: "Moved to a rival",
        quickPicks: ["other"],
      }),
    );
  });

  it("reports a repeat of a finished request as a success that was replayed", async () => {
    mocks.decideAutonomousSourcingResult.mockResolvedValue({
      ...approved,
      wasReplayed: true,
    });
    await expect(
      decideAutonomousSourcingResultAction(idle, decideForm()),
    ).resolves.toMatchObject({ status: "success", wasReplayed: true });
  });

  it.each([
    [
      "two picks",
      { decision: "rejected", quickPicks: "wrong_level,location" },
      "reason_invalid",
    ],
    ["no pick", { decision: "rejected" }, "reason_required"],
    [
      "a note alone",
      { decision: "rejected", note: "Not for us" },
      "reason_required",
    ],
    [
      "other with no note",
      { decision: "rejected", quickPicks: "other" },
      "reason_required",
    ],
    [
      "an approval that picks a rejection reason",
      { quickPicks: "wrong_level" },
      "reason_invalid",
    ],
    [
      "a note over the limit",
      { decision: "rejected", note: "x".repeat(2001), quickPicks: "location" },
      "note_too_long",
    ],
  ])(
    "refuses %s without reaching the database",
    async (_name, overrides, code) => {
      await expect(
        decideAutonomousSourcingResultAction(idle, decideForm(overrides)),
      ).resolves.toEqual({ cardLeaves: false, code, status: "error" });
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("refuses a form with a missing, extra or repeated field and a value outside the contract", async () => {
    const extra = decideForm();
    extra.set("actorMemberId", actor.id);
    const repeated = decideForm();
    repeated.append("roleId", roleId);
    const missing = decideForm();
    missing.delete("judgementId");
    for (const submitted of [
      extra,
      repeated,
      missing,
      decideForm({ roleId: "not-a-uuid" }),
      decideForm({ judgementId: "" }),
      decideForm({ willingnessReadId: "x" }),
      decideForm({ queueSort: "newest" }),
      decideForm({ decision: "approval_undone" }),
      decideForm({ decision: "" }),
      decideForm({ dwellMs: "3600001" }),
      decideForm({ dwellMs: "-1" }),
      decideForm({ quickPicks: "salary" }),
      decideForm({ idempotencyKey: "x" }),
      decideForm({ note: "x".repeat(20_001) }),
    ]) {
      await expect(
        decideAutonomousSourcingResultAction(idle, submitted),
      ).resolves.toEqual({
        cardLeaves: false,
        code: "invalid",
        status: "error",
      });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("ignores the framework's own fields", async () => {
    const submitted = decideForm();
    submitted.set("$ACTION_ID_abc", "");
    await expect(
      decideAutonomousSourcingResultAction(idle, submitted),
    ).resolves.toMatchObject({ status: "success" });
  });

  it.each([
    ["suppressed", "suppressed", true],
    ["already_in_pipeline", "already_in_pipeline", true],
    ["employer_excluded", "employer_excluded", true],
    ["not_reviewable", "not_reviewable", true],
    ["stale_card", "stale_card", false],
    ["idempotency_conflict", "state_conflict", false],
    ["state_conflict", "state_conflict", false],
    ["mode_mismatch", "mode_mismatch", false],
    ["role_inactive", "role_inactive", false],
    ["not_found", "not_found", false],
    ["invalid_request", "invalid", false],
  ])(
    "maps the answer %s to %s, the card leaving the queue: %s",
    async (outcome, code, leaves) => {
      mocks.decideAutonomousSourcingResult.mockResolvedValue(refused(outcome));
      await expect(
        decideAutonomousSourcingResultAction(idle, decideForm()),
      ).resolves.toEqual({ cardLeaves: leaves, code, status: "error" });
    },
  );

  it("names the decision that holds a card somebody else decided, and the card leaves", async () => {
    mocks.decideAutonomousSourcingResult.mockResolvedValue(
      refused("already_decided", decisionId),
    );
    await expect(
      decideAutonomousSourcingResultAction(idle, decideForm()),
    ).resolves.toEqual({
      cardLeaves: true,
      code: "already_decided",
      decisionId,
      status: "error",
    });
    expect(mocks.revalidatePath.mock.calls).toEqual(pages);
  });

  it("maps every outcome the domain names to a state, a redirect or an unavailable answer", async () => {
    for (const outcome of autonomousSourcingDecideOutcomes) {
      mocks.decideAutonomousSourcingResult.mockResolvedValue(
        outcome === "approved"
          ? approved
          : outcome === "rejected"
            ? rejected
            : refused(
                outcome,
                outcome === "already_decided" ? decisionId : null,
              ),
      );
      const submitted = outcome === "rejected" ? rejectForm() : decideForm();
      if (outcome === "actor_forbidden") {
        await expect(
          decideAutonomousSourcingResultAction(idle, submitted),
        ).rejects.toThrow("REDIRECT:/not-authorized");
        continue;
      }
      const state = await decideAutonomousSourcingResultAction(idle, submitted);
      expect(state.status === "success" || state.status === "error").toBe(true);
      if (state.status === "error") {
        expect(state.code).not.toBe("unavailable");
      }
    }
  });

  it("sends a Member the database does not know to the not-authorized page", async () => {
    mocks.decideAutonomousSourcingResult.mockResolvedValue(
      refused("actor_forbidden"),
    );
    await expect(
      decideAutonomousSourcingResultAction(idle, decideForm()),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("does not catch the redirect of a Member who is not signed in", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/sign-in"));
    await expect(
      decideAutonomousSourcingResultAction(idle, decideForm()),
    ).rejects.toThrow("REDIRECT:/sign-in");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("answers unavailable when the database cannot be reached or the answer does not fit the request", async () => {
    mocks.decideAutonomousSourcingResult.mockRejectedValue(new Error("down"));
    await expect(
      decideAutonomousSourcingResultAction(idle, decideForm()),
    ).resolves.toEqual({
      cardLeaves: false,
      code: "unavailable",
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no config");
    });
    await expect(
      decideAutonomousSourcingResultAction(idle, decideForm()),
    ).resolves.toMatchObject({ code: "unavailable" });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      decideAutonomousSourcingResult: mocks.decideAutonomousSourcingResult,
    });
    for (const answer of [
      { ...approved, candidacyId: null },
      { ...approved, decisionId: null },
      rejected,
      { ...rejected, candidacyId },
    ]) {
      mocks.decideAutonomousSourcingResult.mockResolvedValue(answer);
      await expect(
        decideAutonomousSourcingResultAction(idle, decideForm()),
      ).resolves.toMatchObject({ code: "unavailable", status: "error" });
    }
  });

  it("does not hide a stored write when a page cannot be refreshed", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("no cache");
    });
    await expect(
      decideAutonomousSourcingResultAction(idle, decideForm()),
    ).resolves.toMatchObject({ status: "success" });
    expect(mocks.revalidatePath).toHaveBeenCalledTimes(3);
  });
});

describe("undoAutonomousSourcingReviewDecisionAction", () => {
  it("takes a decision back with the authenticated pair", async () => {
    await expect(
      undoAutonomousSourcingReviewDecisionAction(idle, undoForm()),
    ).resolves.toEqual({
      status: "success",
      undoDecisionId: undoId,
      wasReplayed: false,
    });
    expect(mocks.undoAutonomousSourcingReviewDecision).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      decisionId,
      idempotencyKey: key,
      roleId,
    });
    expect(mocks.revalidatePath.mock.calls).toEqual(pages);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("refuses a form with a missing, extra or repeated field and a value outside the contract", async () => {
    const extra = undoForm();
    extra.set("actorMemberId", actor.id);
    const repeated = undoForm();
    repeated.append("decisionId", decisionId);
    for (const submitted of [
      extra,
      repeated,
      form({ decisionId, roleId }),
      undoForm({ decisionId: "" }),
      undoForm({ roleId: "x" }),
      undoForm({ idempotencyKey: "x" }),
    ]) {
      await expect(
        undoAutonomousSourcingReviewDecisionAction(idle, submitted),
      ).resolves.toEqual({ code: "invalid", status: "error" });
    }
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["not_undoable", "not_undoable", false],
    ["superseded", "superseded", true],
    ["not_decider", "not_decider", false],
    ["undo_window_closed", "undo_window_closed", true],
    ["candidate_published", "candidate_published", true],
    ["outreach_started", "outreach_started", true],
    ["state_conflict", "state_conflict", true],
    ["idempotency_conflict", "state_conflict", true],
    ["mode_mismatch", "mode_mismatch", false],
    ["role_inactive", "role_inactive", false],
    ["not_found", "not_found", false],
    ["invalid_request", "invalid", false],
  ])(
    "maps the answer %s to %s and refreshes the pages: %s",
    async (outcome, code, refreshes) => {
      mocks.undoAutonomousSourcingReviewDecision.mockResolvedValue(
        undoRefused(outcome),
      );
      await expect(
        undoAutonomousSourcingReviewDecisionAction(idle, undoForm()),
      ).resolves.toEqual({ code, status: "error" });
      expect(mocks.revalidatePath.mock.calls.length > 0).toBe(refreshes);
    },
  );

  it("maps every outcome the domain names", async () => {
    for (const outcome of autonomousSourcingUndoOutcomes) {
      mocks.undoAutonomousSourcingReviewDecision.mockResolvedValue(
        outcome === "undone" ? undone : undoRefused(outcome),
      );
      if (outcome === "actor_forbidden") {
        await expect(
          undoAutonomousSourcingReviewDecisionAction(idle, undoForm()),
        ).rejects.toThrow("REDIRECT:/not-authorized");
        continue;
      }
      const state = await undoAutonomousSourcingReviewDecisionAction(
        idle,
        undoForm(),
      );
      if (state.status === "error") expect(state.code).not.toBe("unavailable");
    }
  });

  it("answers unavailable when the database cannot be reached, and does not catch a sign-in redirect", async () => {
    mocks.undoAutonomousSourcingReviewDecision.mockRejectedValue(
      new Error("down"),
    );
    await expect(
      undoAutonomousSourcingReviewDecisionAction(idle, undoForm()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.close).toHaveBeenCalledOnce();
    mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/sign-in"));
    await expect(
      undoAutonomousSourcingReviewDecisionAction(idle, undoForm()),
    ).rejects.toThrow("REDIRECT:/sign-in");
  });

  it("answers unavailable when an undo comes back with no undo id, and keeps a stored undo when a page cannot be refreshed", async () => {
    mocks.undoAutonomousSourcingReviewDecision.mockResolvedValue({
      ...undone,
      undoDecisionId: null,
    });
    await expect(
      undoAutonomousSourcingReviewDecisionAction(idle, undoForm()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    mocks.undoAutonomousSourcingReviewDecision.mockResolvedValue(undone);
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("no cache");
    });
    await expect(
      undoAutonomousSourcingReviewDecisionAction(idle, undoForm()),
    ).resolves.toMatchObject({ status: "success" });
  });
});
