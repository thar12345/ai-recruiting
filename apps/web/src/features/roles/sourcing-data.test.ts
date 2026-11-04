// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleSourcingActivation: vi.fn(),
  loadSourcingRunResultsPage: vi.fn(),
  loadSourcingWorkspace: vi.fn(),
  loadUnfinishedCandidateReviewRuns: vi.fn(),
  requireActiveMember: vi.fn(),
  toSourcingWorkspaceView: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: (await import("@/test/memoising-react-cache")).memoisingReactCache
    .cache,
}));
vi.mock("@provena/application", () => ({
  loadRoleSourcingActivation: mocks.loadRoleSourcingActivation,
  loadSourcingRunResultsPage: mocks.loadSourcingRunResultsPage,
  loadSourcingWorkspace: mocks.loadSourcingWorkspace,
  loadUnfinishedCandidateReviewRuns: mocks.loadUnfinishedCandidateReviewRuns,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));
vi.mock("@/features/roles/sourcing-view-model", () => ({
  toSourcingWorkspaceView: mocks.toSourcingWorkspaceView,
}));

import { memoisingReactCache } from "@/test/memoising-react-cache";

import { loadSourcingActivationData } from "./sourcing-activation-data";
import {
  loadSourcingWorkspaceData,
  readSourcingWorkspace,
  readSourcingWorkspaceForThread,
} from "./sourcing-data";

const database = { close: mocks.close };
const actor = { id: "member-id", authUserId: "auth-id" };
const session = { actorAuthUserId: "auth-id", actorMemberId: "member-id" };
const chatId = "30000000-0000-4000-8000-000000000001";
const snapshot = Object.freeze({ strategyId: chatId });
const notFound = Object.freeze({
  error: { code: "sourcing_workspace_thread_not_found" },
  ok: false,
});

describe("reading a Role's workspace for one chat (PRO-327)", () => {
  beforeEach(() => {
    memoisingReactCache.reset();
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadRoleSourcingActivation.mockReset();
    mocks.loadSourcingRunResultsPage.mockReset();
    mocks.loadSourcingWorkspace.mockReset();
    mocks.loadUnfinishedCandidateReviewRuns
      .mockReset()
      .mockResolvedValue({ hasMore: false, outcome: "loaded", runs: [] });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.toSourcingWorkspaceView
      .mockReset()
      .mockImplementation((_snapshot, roleId, options) => ({
        options,
        roleId,
      }));
  });

  describe("readSourcingWorkspaceForThread", () => {
    it("reads exactly the chat it is given", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });

      const read = await readSourcingWorkspaceForThread(
        database as never,
        session,
        "role-id",
        chatId,
      );

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledOnce();
      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        chatId,
      );
      expect(read.threadNotFound).toBe(false);
    });

    it("reads the default chat for no chat at all, without a notice", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });

      const read = await readSourcingWorkspaceForThread(
        database as never,
        session,
        "role-id",
        null,
      );

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        null,
      );
      expect(read.threadNotFound).toBe(false);
    });

    it("falls back to the default chat and says so when the chat is not the Role's", async () => {
      mocks.loadSourcingWorkspace
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce({ ok: true, snapshot });

      const read = await readSourcingWorkspaceForThread(
        database as never,
        session,
        "role-id",
        chatId,
      );

      expect(mocks.loadSourcingWorkspace).toHaveBeenNthCalledWith(
        2,
        database,
        session,
        "role-id",
        null,
      );
      expect(read).toMatchObject({
        result: { ok: true },
        threadNotFound: true,
      });
    });

    it("does not retry a Role that cannot be seen", async () => {
      const forbidden = {
        error: { code: "sourcing_workspace_forbidden" },
        ok: false,
      };
      mocks.loadSourcingWorkspace.mockResolvedValue(forbidden);

      const read = await readSourcingWorkspaceForThread(
        database as never,
        session,
        "role-id",
        chatId,
      );

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledOnce();
      expect(read.result).toBe(forbidden);
    });
  });

  describe("readSourcingWorkspace (PRO-427)", () => {
    it("reads the workspace once for every loader that asks for the same chat", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });
      mocks.loadRoleSourcingActivation.mockResolvedValue({
        outcome: "not_found",
      });

      await Promise.all([
        loadSourcingWorkspaceData("role-id", chatId),
        loadSourcingActivationData("role-id", chatId),
        readSourcingWorkspace("role-id", chatId),
      ]);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledOnce();
      // The workspace once, the chat's earlier searches once and the activation
      // read once.
      expect(mocks.createDatabase).toHaveBeenCalledTimes(3);
      expect(mocks.loadUnfinishedCandidateReviewRuns).toHaveBeenCalledOnce();
    });

    it("shares the default chat between a call without a chat and one with null", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });

      await loadSourcingWorkspaceData("role-id");
      await readSourcingWorkspace("role-id", null);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledOnce();
    });

    it("reads each chat and each Role on its own", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });

      await readSourcingWorkspace("role-id", chatId);
      await readSourcingWorkspace("role-id", null);
      await readSourcingWorkspace("other-role-id", chatId);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledTimes(3);
    });

    it("re-reads the default chat once, for every loader, when the named chat is not the Role's", async () => {
      mocks.loadSourcingWorkspace
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce({ ok: true, snapshot });
      mocks.loadRoleSourcingActivation.mockResolvedValue({
        outcome: "not_found",
      });

      const [data] = await Promise.all([
        loadSourcingWorkspaceData("role-id", chatId),
        loadSourcingActivationData("role-id", chatId),
      ]);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledTimes(2);
      expect(data).toMatchObject({
        view: { options: { threadNotFound: true } },
      });
    });

    it("reports a database that cannot answer as failed, without throwing, and closes it", async () => {
      mocks.loadSourcingWorkspace.mockRejectedValue(new Error("down"));

      await expect(readSourcingWorkspace("role-id", chatId)).resolves.toEqual({
        status: "failed",
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("reads a database that cannot be opened as failed", async () => {
      mocks.createDatabase.mockImplementation(() => {
        throw new Error("no pool");
      });

      await expect(readSourcingWorkspace("role-id", null)).resolves.toEqual({
        status: "failed",
      });
    });

    it("lets the Member guard's redirect through, before any read", async () => {
      mocks.requireActiveMember.mockRejectedValue(new Error("NEXT_REDIRECT"));

      await expect(readSourcingWorkspace("role-id", null)).rejects.toThrow(
        "NEXT_REDIRECT",
      );
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.loadSourcingWorkspace).not.toHaveBeenCalled();
    });

    it("hands back one frozen answer", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });

      const read = await readSourcingWorkspace("role-id", null);

      expect(Object.isFrozen(read)).toBe(true);
      expect(read).toMatchObject({ status: "read", threadNotFound: false });
    });
  });

  describe("loadSourcingWorkspaceData", () => {
    it("builds the view for the named chat and carries the stale-link notice", async () => {
      mocks.loadSourcingWorkspace
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce({ ok: true, snapshot });

      const data = await loadSourcingWorkspaceData("role-id", chatId);

      expect(data).toEqual({
        status: "ready",
        view: {
          options: {
            earlierRuns: [],
            evaluationJobId: null,
            threadNotFound: true,
          },
          roleId: "role-id",
        },
      });
      expect(mocks.close).toHaveBeenCalled();
      expect(mocks.loadSourcingRunResultsPage).not.toHaveBeenCalled();
    });

    describe("the chat's earlier searches (PRO-489)", () => {
      const summary = (
        runNumber: number,
        strategyId: string,
        pendingCount: number,
        skippedCount = 0,
      ) => ({
        pendingCount,
        runId: `run-${String(runNumber)}`,
        runNumber,
        skippedCount,
        strategyId,
      });
      const otherChat = "30000000-0000-4000-8000-000000000002";

      it("hands the view this chat's searches with candidates to decide, and no other chat's", async () => {
        mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });
        mocks.loadUnfinishedCandidateReviewRuns.mockResolvedValue({
          hasMore: false,
          outcome: "loaded",
          runs: [
            summary(5, chatId, 2, 1),
            summary(4, otherChat, 9),
            summary(2, chatId, 4),
          ],
        });

        const data = await loadSourcingWorkspaceData("role-id", chatId);

        expect(data).toMatchObject({
          view: {
            options: {
              earlierRuns: [
                { runId: "run-5", runNumber: 5, undecidedCount: 3 },
                { runId: "run-2", runNumber: 2, undecidedCount: 4 },
              ],
            },
          },
        });
        expect(mocks.loadUnfinishedCandidateReviewRuns).toHaveBeenCalledWith(
          database,
          {
            actorAuthUserId: "auth-id",
            actorMemberId: "member-id",
            beforeRunNumber: null,
            limit: 25,
            roleId: "role-id",
          },
        );
      });

      it("walks the Role's later pages for this chat's older searches, up to four pages", async () => {
        mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });
        mocks.loadUnfinishedCandidateReviewRuns.mockImplementation(
          async (
            _database: unknown,
            command: { beforeRunNumber: number | null },
          ) => ({
            hasMore: true,
            outcome: "loaded",
            runs: [summary((command.beforeRunNumber ?? 100) - 1, otherChat, 1)],
          }),
        );

        await loadSourcingWorkspaceData("role-id", chatId);

        expect(mocks.loadUnfinishedCandidateReviewRuns).toHaveBeenCalledTimes(
          4,
        );
        expect(
          mocks.loadUnfinishedCandidateReviewRuns.mock.calls.map(
            ([, command]) => command.beforeRunNumber,
          ),
        ).toEqual([null, 99, 98, 97]);
      });

      it.each([
        [
          "a refusal",
          () =>
            mocks.loadUnfinishedCandidateReviewRuns.mockResolvedValue({
              outcome: "actor_forbidden",
            }),
        ],
        [
          "a read that throws",
          () =>
            mocks.loadUnfinishedCandidateReviewRuns.mockRejectedValue(
              new Error("db"),
            ),
        ],
      ])(
        "reads %s as no earlier searches and still builds the view",
        async (_name, arrange) => {
          mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });
          arrange();

          const data = await loadSourcingWorkspaceData("role-id", chatId);

          expect(data).toMatchObject({
            status: "ready",
            view: { options: { earlierRuns: [] } },
          });
          expect(mocks.close).toHaveBeenCalled();
        },
      );

      it("reads nothing for a Role with no chat", async () => {
        mocks.loadSourcingWorkspace.mockResolvedValue({
          ok: true,
          snapshot: { strategyId: null },
        });

        await loadSourcingWorkspaceData("role-id", null);

        expect(mocks.loadUnfinishedCandidateReviewRuns).not.toHaveBeenCalled();
      });
    });

    describe("the evaluation job a scoring repair names", () => {
      const runId = "40000000-0000-4000-8000-000000000001";
      const scoringIncomplete = Object.freeze({
        strategyId: chatId,
        latestRun: Object.freeze({
          failureCode: "sourcing_scoring_incomplete",
          id: runId,
        }),
      });

      it("reads it for a run that failed scoring, from that run's own results", async () => {
        mocks.loadSourcingWorkspace.mockResolvedValue({
          ok: true,
          snapshot: scoringIncomplete,
        });
        mocks.loadSourcingRunResultsPage.mockResolvedValue({
          ok: true,
          run: { evaluationJobId: "50000000-0000-4000-8000-000000000001" },
        });

        const data = await loadSourcingWorkspaceData("role-id", chatId);

        expect(mocks.loadSourcingRunResultsPage).toHaveBeenCalledWith(
          database,
          expect.objectContaining({
            actorAuthUserId: "auth-id",
            actorMemberId: "member-id",
            roleId: "role-id",
            runId,
            strategyId: chatId,
          }),
        );
        expect(data).toMatchObject({
          view: {
            options: {
              evaluationJobId: "50000000-0000-4000-8000-000000000001",
            },
          },
        });
      });

      it.each([
        ["a refused read", { ok: false, error: { code: "x" } }],
        ["a read that throws", new Error("down")],
      ])(
        "falls back to no job on %s, leaving the door to refuse the repair",
        async (_name, outcome) => {
          mocks.loadSourcingWorkspace.mockResolvedValue({
            ok: true,
            snapshot: scoringIncomplete,
          });
          if (outcome instanceof Error) {
            mocks.loadSourcingRunResultsPage.mockRejectedValue(outcome);
          } else {
            mocks.loadSourcingRunResultsPage.mockResolvedValue(outcome);
          }

          const data = await loadSourcingWorkspaceData("role-id", chatId);

          expect(data).toMatchObject({
            status: "ready",
            view: { options: { evaluationJobId: null } },
          });
          expect(mocks.close).toHaveBeenCalled();
        },
      );

      it("reads nothing for a run that failed another way", async () => {
        mocks.loadSourcingWorkspace.mockResolvedValue({
          ok: true,
          snapshot: {
            strategyId: chatId,
            latestRun: { failureCode: "provider_timeout", id: runId },
          },
        });
        await loadSourcingWorkspaceData("role-id", chatId);
        expect(mocks.loadSourcingRunResultsPage).not.toHaveBeenCalled();
      });
    });

    it("reads the default chat when none is named", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });

      await loadSourcingWorkspaceData("role-id");

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        null,
      );
    });

    it("reads a failed shared read as unavailable", async () => {
      mocks.loadSourcingWorkspace.mockRejectedValue(new Error("down"));

      expect(await loadSourcingWorkspaceData("role-id", chatId)).toEqual({
        status: "unavailable",
      });
      expect(mocks.toSourcingWorkspaceView).not.toHaveBeenCalled();
    });

    it("reads a view that cannot be built as unavailable", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });
      mocks.toSourcingWorkspaceView.mockImplementation(() => {
        throw new Error("unparseable spec");
      });

      expect(await loadSourcingWorkspaceData("role-id", chatId)).toEqual({
        status: "unavailable",
      });
    });

    it("reads a Role that cannot be named as not found and a failing database as unavailable", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({
        error: { code: "sourcing_workspace_role_not_found" },
        ok: false,
      });
      expect(await loadSourcingWorkspaceData("role-id", chatId)).toEqual({
        status: "not_found",
      });

      memoisingReactCache.reset();
      mocks.loadSourcingWorkspace.mockRejectedValue(new Error("down"));
      expect(await loadSourcingWorkspaceData("role-id", chatId)).toEqual({
        status: "unavailable",
      });
    });
  });

  describe("loadSourcingActivationData", () => {
    const loaded = {
      outcome: "loaded",
      snapshot: {
        companyBrainVersionId: null,
        companyId: "company-id",
        readiness: "strategy_not_approved",
        roleBrainVersionId: null,
        roleId: "role-id",
        roleLockVersion: BigInt(1),
        roleStatus: "draft",
        strategyId: chatId,
        strategyLockVersion: BigInt(2),
        strategyVersionId: null,
        timeZone: null,
      },
    };

    it("reads readiness for the chat the workspace resolved", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });
      mocks.loadRoleSourcingActivation.mockResolvedValue(loaded);

      const data = await loadSourcingActivationData("role-id", chatId);

      expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        chatId,
      );
      expect(mocks.loadRoleSourcingActivation).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        chatId,
      );
      expect(data).toMatchObject({
        status: "ready",
        view: { strategyId: chatId, strategyLockVersion: "2" },
      });
    });

    it("reads the default chat's readiness when the named chat is not the Role's", async () => {
      mocks.loadSourcingWorkspace
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce({
          ok: true,
          snapshot: { strategyId: "default-chat" },
        });
      mocks.loadRoleSourcingActivation.mockResolvedValue(loaded);

      await loadSourcingActivationData("role-id", chatId);

      expect(mocks.loadRoleSourcingActivation).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        "default-chat",
      );
    });

    it("is unavailable when the shared workspace read failed, and never reads readiness", async () => {
      mocks.loadSourcingWorkspace.mockRejectedValue(new Error("down"));

      expect(await loadSourcingActivationData("role-id", chatId)).toEqual({
        status: "unavailable",
      });
      expect(mocks.loadRoleSourcingActivation).not.toHaveBeenCalled();
    });

    it("is unavailable when the readiness read fails", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({ ok: true, snapshot });
      mocks.loadRoleSourcingActivation.mockRejectedValue(new Error("down"));

      expect(await loadSourcingActivationData("role-id", chatId)).toEqual({
        status: "unavailable",
      });
      expect(mocks.close).toHaveBeenCalledTimes(2);
    });

    it("reads a Role with no chat as having no strategy", async () => {
      mocks.loadSourcingWorkspace.mockResolvedValue({
        ok: true,
        snapshot: { strategyId: null },
      });
      mocks.loadRoleSourcingActivation.mockResolvedValue(loaded);

      await loadSourcingActivationData("role-id", null);

      expect(mocks.loadRoleSourcingActivation).toHaveBeenCalledWith(
        database,
        session,
        "role-id",
        null,
      );
    });
  });
});
