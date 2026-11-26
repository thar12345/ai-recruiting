// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approveAutonomousSourcingResult: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  recordAutonomousSourcingResultShown: vi.fn(),
  redirect: vi.fn(),
  rejectAutonomousSourcingResult: vi.fn(),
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
  approveAutonomousSourcingResultAction,
  recordAutonomousSourcingResultShownAction,
  rejectAutonomousSourcingResultAction,
} from "./autonomous-sourcing-review-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const resultId = "00000000-0000-4000-8000-000000000301";
const decisionId = "00000000-0000-4000-8000-000000000401";
const sharedFields = {
  dwellMs: "4200",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
  note: "",
  quickPicks: "",
  resultId,
  roleId,
};
const approveFields = { ...sharedFields, expectedDecisionId: "" };
const rejectFields = sharedFields;
const idle = { status: "idle" } as const;
const approved = {
  candidacyId: "00000000-0000-4000-8000-000000000801",
  decisionId,
  outcome: "approved",
  wasReplayed: false,
};
const rejected = { decisionId, outcome: "rejected", wasReplayed: false };
const refusedApproval = (outcome: string) => ({
  candidacyId: null,
  decisionId: null,
  outcome,
  wasReplayed: false,
});
const refusedRejection = (outcome: string) => ({
  decisionId: null,
  outcome,
  wasReplayed: false,
});
const reviewPage = `/beta/autonomous-sourcing/${roleId}`;

function form(fields: Readonly<Record<string, string>>) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries(fields)) submitted.set(key, value);
  return submitted;
}
const approveForm = (overrides: Readonly<Record<string, string>> = {}) =>
  form({ ...approveFields, ...overrides });
const rejectForm = (overrides: Readonly<Record<string, string>> = {}) =>
  form({ ...rejectFields, quickPicks: "wrong_level", ...overrides });

describe("autonomous sourcing review actions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      approveAutonomousSourcingResult: mocks.approveAutonomousSourcingResult,
      close: mocks.close,
      recordAutonomousSourcingResultShown:
        mocks.recordAutonomousSourcingResultShown,
      rejectAutonomousSourcingResult: mocks.rejectAutonomousSourcingResult,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
    mocks.approveAutonomousSourcingResult.mockResolvedValue(approved);
    mocks.rejectAutonomousSourcingResult.mockResolvedValue(rejected);
    mocks.recordAutonomousSourcingResultShown.mockResolvedValue({
      outcome: "recorded",
      shownAt: new Date(),
    });
  });

  describe("approve", () => {
    it("sends the posted fields with the authenticated Member pair and a correlation id", async () => {
      await approveAutonomousSourcingResultAction(
        idle,
        approveForm({
          expectedDecisionId: decisionId,
          note: "Strong trajectory",
          quickPicks: "great_fit,strong_company",
        }),
      );

      expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
      expect(
        mocks.approveAutonomousSourcingResult,
      ).toHaveBeenCalledExactlyOnceWith({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
        dwellMs: 4_200,
        expectedDecisionId: decisionId,
        idempotencyKey: approveFields.idempotencyKey,
        note: "Strong trajectory",
        quickPicks: ["great_fit", "strong_company"],
        resultId,
        roleId,
      });
      expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
        "postgresql://synthetic-only",
        { runtime: "web" },
      );
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("sends no expected decision, note or dwell time as null, and accepts no reason", async () => {
      await approveAutonomousSourcingResultAction(
        idle,
        approveForm({ dwellMs: "" }),
      );

      expect(mocks.approveAutonomousSourcingResult).toHaveBeenCalledWith(
        expect.objectContaining({
          dwellMs: null,
          expectedDecisionId: null,
          note: null,
          quickPicks: [],
        }),
      );
    });

    it("stores the approval, refreshes the review pages and the Ready pool, and says approved", async () => {
      await expect(
        approveAutonomousSourcingResultAction(idle, approveForm()),
      ).resolves.toEqual({ decision: "approved", status: "success" });

      expect(mocks.revalidatePath).toHaveBeenCalledWith(reviewPage, "layout");
      expect(mocks.revalidatePath).toHaveBeenCalledWith(
        `/roles/${roleId}`,
        "layout",
      );
    });

    it("treats a replay as the same success", async () => {
      mocks.approveAutonomousSourcingResult.mockResolvedValue({
        ...approved,
        outcome: "replayed",
        wasReplayed: true,
      });

      await expect(
        approveAutonomousSourcingResultAction(idle, approveForm()),
      ).resolves.toEqual({ decision: "approved", status: "success" });
    });

    it("still succeeds when refreshing a page throws after the write", async () => {
      mocks.revalidatePath.mockImplementation(() => {
        throw new Error("revalidate failed");
      });

      await expect(
        approveAutonomousSourcingResultAction(idle, approveForm()),
      ).resolves.toEqual({ decision: "approved", status: "success" });
    });

    it.each([
      ["already_approved", "already_decided", true],
      ["already_in_pipeline", "already_in_pipeline", true],
      ["idempotency_conflict", "state_conflict", true],
      ["invalid_request", "invalid", false],
      ["not_found", "not_found", false],
      ["not_reviewable", "not_reviewable", true],
      ["note_too_long", "note_too_long", false],
      ["reason_invalid", "reason_invalid", false],
      ["reason_required", "reason_required", false],
      ["role_inactive", "role_inactive", true],
      ["state_conflict", "state_conflict", true],
      ["suppressed", "suppressed", true],
    ])(
      "maps %s to %s and refreshes the page only when it changed",
      async (outcome, code, refreshes) => {
        mocks.approveAutonomousSourcingResult.mockResolvedValue(
          refusedApproval(outcome),
        );

        await expect(
          approveAutonomousSourcingResultAction(idle, approveForm()),
        ).resolves.toEqual({ code, status: "error" });
        expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshes ? 1 : 0);
        if (refreshes) {
          expect(mocks.revalidatePath).toHaveBeenCalledWith(
            reviewPage,
            "layout",
          );
        }
      },
    );

    it("redirects a Member the database refuses", async () => {
      mocks.approveAutonomousSourcingResult.mockResolvedValue(
        refusedApproval("actor_forbidden"),
      );

      await expect(
        approveAutonomousSourcingResultAction(idle, approveForm()),
      ).rejects.toThrow("REDIRECT:/not-authorized");
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("never calls an unknown outcome a success", async () => {
      mocks.approveAutonomousSourcingResult.mockResolvedValue(
        refusedApproval("surprise"),
      );

      await expect(
        approveAutonomousSourcingResultAction(idle, approveForm()),
      ).resolves.toEqual({ code: "unavailable", status: "error" });
    });

    it("answers unavailable when the command throws, and still closes", async () => {
      mocks.approveAutonomousSourcingResult.mockRejectedValue(
        new Error("down"),
      );

      await expect(
        approveAutonomousSourcingResultAction(idle, approveForm()),
      ).resolves.toEqual({ code: "unavailable", status: "error" });
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("answers unavailable when the configuration cannot be read", async () => {
      mocks.loadWebServerConfig.mockImplementation(() => {
        throw new Error("no config");
      });

      await expect(
        approveAutonomousSourcingResultAction(idle, approveForm()),
      ).resolves.toEqual({ code: "unavailable", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });

    it("does not let a failing close hide a stored decision", async () => {
      mocks.close.mockRejectedValue(new Error("close failed"));

      await expect(
        approveAutonomousSourcingResultAction(idle, approveForm()),
      ).resolves.toEqual({ decision: "approved", status: "success" });
    });

    it("lets the guard's redirect stop the action before any database", async () => {
      mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/login"));

      await expect(
        approveAutonomousSourcingResultAction(idle, approveForm()),
      ).rejects.toThrow("REDIRECT:/login");
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });

    it("refuses an unusable reason before any database, as the database would", async () => {
      for (const [fields, code] of [
        [{ quickPicks: "wrong_level" }, "reason_invalid"],
        [{ quickPicks: "great_fit,great_fit" }, "reason_invalid"],
        [{ quickPicks: "other" }, "reason_required"],
        [{ quickPicks: "other", note: "   " }, "reason_required"],
        [{ note: "x".repeat(2_001) }, "note_too_long"],
      ] as const) {
        await expect(
          approveAutonomousSourcingResultAction(idle, approveForm(fields)),
        ).resolves.toEqual({ code, status: "error" });
      }
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });

    it.each([
      ["an extra field", { actorMemberId: actor.id }],
      ["a role that is not a UUID", { roleId: "nope" }],
      ["a result that is not a UUID", { resultId: "nope" }],
      [
        "an expected decision that is not a UUID",
        { expectedDecisionId: "nope" },
      ],
      ["a pick outside the closed list", { quickPicks: "too_old" }],
      ["a dwell time that is not a number", { dwellMs: "soon" }],
      ["a dwell time over an hour", { dwellMs: "3600001" }],
      ["a negative dwell time", { dwellMs: "-5" }],
      ["a key that is not a UUID", { idempotencyKey: "nope" }],
    ])(
      "refuses %s as invalid before any database",
      async (_name, overrides) => {
        await expect(
          approveAutonomousSourcingResultAction(idle, approveForm(overrides)),
        ).resolves.toEqual({ code: "invalid", status: "error" });
        expect(mocks.createDatabase).not.toHaveBeenCalled();
        expect(mocks.requireActiveMember).not.toHaveBeenCalled();
      },
    );

    it("refuses a missing, repeated or non-text field as invalid", async () => {
      const missing = approveForm();
      missing.delete("note");
      const repeated = approveForm();
      repeated.append("note", "again");
      const file = approveForm();
      file.set("note", new Blob(["x"]), "note.txt");

      for (const submitted of [missing, repeated, file]) {
        await expect(
          approveAutonomousSourcingResultAction(idle, submitted),
        ).resolves.toEqual({ code: "invalid", status: "error" });
      }
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });

    it("ignores the framework's own fields", async () => {
      const submitted = approveForm();
      submitted.set("$ACTION_ID_abc", "1");

      await approveAutonomousSourcingResultAction(idle, submitted);

      expect(mocks.approveAutonomousSourcingResult).toHaveBeenCalledOnce();
    });
  });

  describe("reject", () => {
    it("sends the posted fields with the authenticated Member pair and a correlation id", async () => {
      await rejectAutonomousSourcingResultAction(
        idle,
        rejectForm({
          note: "Not for this team",
          quickPicks: "wrong_level,location",
        }),
      );

      expect(
        mocks.rejectAutonomousSourcingResult,
      ).toHaveBeenCalledExactlyOnceWith({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
        dwellMs: 4_200,
        idempotencyKey: approveFields.idempotencyKey,
        note: "Not for this team",
        quickPicks: ["wrong_level", "location"],
        resultId,
        roleId,
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("stores the rejection, refreshes the review pages only, and says rejected", async () => {
      await expect(
        rejectAutonomousSourcingResultAction(idle, rejectForm()),
      ).resolves.toEqual({ decision: "rejected", status: "success" });

      expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
        reviewPage,
        "layout",
      );
    });

    it("refuses a rejection with no pick and no note before any database", async () => {
      for (const overrides of [
        { quickPicks: "" },
        { note: "  ", quickPicks: "" },
        { note: "", quickPicks: "other" },
      ]) {
        await expect(
          rejectAutonomousSourcingResultAction(idle, rejectForm(overrides)),
        ).resolves.toEqual({ code: "reason_required", status: "error" });
      }
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.rejectAutonomousSourcingResult).not.toHaveBeenCalled();
    });

    it("refuses an approval pick on a rejection", async () => {
      await expect(
        rejectAutonomousSourcingResultAction(
          idle,
          rejectForm({ quickPicks: "great_fit" }),
        ),
      ).resolves.toEqual({ code: "reason_invalid", status: "error" });
    });

    it("refuses a form that names an expected decision, which only an approval has", async () => {
      await expect(
        rejectAutonomousSourcingResultAction(
          idle,
          rejectForm({ expectedDecisionId: decisionId }),
        ),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });

    it.each([
      ["already_decided", "already_decided", true],
      ["idempotency_conflict", "state_conflict", true],
      ["invalid_request", "invalid", false],
      ["not_found", "not_found", false],
      ["not_reviewable", "not_reviewable", true],
      ["note_too_long", "note_too_long", false],
      ["reason_invalid", "reason_invalid", false],
      ["reason_required", "reason_required", false],
      ["role_inactive", "role_inactive", true],
    ])(
      "maps %s to %s and refreshes the page only when it changed",
      async (outcome, code, refreshes) => {
        mocks.rejectAutonomousSourcingResult.mockResolvedValue(
          refusedRejection(outcome),
        );

        await expect(
          rejectAutonomousSourcingResultAction(idle, rejectForm()),
        ).resolves.toEqual({ code, status: "error" });
        expect(mocks.revalidatePath).toHaveBeenCalledTimes(refreshes ? 1 : 0);
      },
    );

    it("redirects a Member the database refuses", async () => {
      mocks.rejectAutonomousSourcingResult.mockResolvedValue(
        refusedRejection("actor_forbidden"),
      );

      await expect(
        rejectAutonomousSourcingResultAction(idle, rejectForm()),
      ).rejects.toThrow("REDIRECT:/not-authorized");
    });

    it("answers unavailable for an unknown outcome and for a thrown command", async () => {
      mocks.rejectAutonomousSourcingResult.mockResolvedValueOnce(
        refusedRejection("surprise"),
      );
      await expect(
        rejectAutonomousSourcingResultAction(idle, rejectForm()),
      ).resolves.toEqual({ code: "unavailable", status: "error" });

      mocks.rejectAutonomousSourcingResult.mockRejectedValueOnce(
        new Error("down"),
      );
      await expect(
        rejectAutonomousSourcingResultAction(idle, rejectForm()),
      ).resolves.toEqual({ code: "unavailable", status: "error" });
    });
  });

  describe("record shown", () => {
    const shownForm = (overrides: Readonly<Record<string, string>> = {}) =>
      form({ resultId, roleId, ...overrides });

    it("records the first sight as the authenticated Member and refreshes nothing", async () => {
      await recordAutonomousSourcingResultShownAction(shownForm());

      expect(
        mocks.recordAutonomousSourcingResultShown,
      ).toHaveBeenCalledExactlyOnceWith(
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        roleId,
        resultId,
      );
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("refuses a malformed form without opening a database", async () => {
      for (const submitted of [
        shownForm({ extra: "x" }),
        shownForm({ roleId: "nope" }),
        shownForm({ resultId: "nope" }),
      ]) {
        await recordAutonomousSourcingResultShownAction(submitted);
      }
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });

    it("never fails a decision when recording throws", async () => {
      mocks.recordAutonomousSourcingResultShown.mockRejectedValue(
        new Error("down"),
      );

      await expect(
        recordAutonomousSourcingResultShownAction(shownForm()),
      ).resolves.toBeUndefined();
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("lets the guard's redirect stop it before any database", async () => {
      mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/login"));

      await expect(
        recordAutonomousSourcingResultShownAction(shownForm()),
      ).rejects.toThrow("REDIRECT:/login");
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    });
  });
});
