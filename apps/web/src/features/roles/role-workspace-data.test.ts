// @vitest-environment node

vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleBrainApproval: vi.fn(),
  loadRoleIdentity: vi.fn(),
  loadRoleOutreachSetup: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: (await import("@/test/memoising-react-cache")).memoisingReactCache
    .cache,
}));
vi.mock("@provena/application", () => ({
  loadRoleBrainApproval: mocks.loadRoleBrainApproval,
  loadRoleIdentity: mocks.loadRoleIdentity,
  loadRoleOutreachSetup: mocks.loadRoleOutreachSetup,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
      databaseUrl: "postgresql://test-only",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
    }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { memoisingReactCache } from "@/test/memoising-react-cache";

import { loadRoleWorkspaceData } from "./role-workspace-data";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000201",
  id: "00000000-0000-4000-8000-000000000101",
});
const roleId = "00000000-0000-4000-8000-000000000301";
const database = Object.freeze({ close: mocks.close });

describe("loadRoleWorkspaceData", () => {
  beforeEach(() => {
    memoisingReactCache.reset();
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadRoleIdentity.mockReset().mockResolvedValue({
      identity: {
        company: {
          companyId: "00000000-0000-4000-8000-000000000401",
          name: "Acme",
          slug: "acme",
        },
        setup: {
          hiringManagerEmail: "hm@acme.example",
          hiringManagerName: "Hiring Manager",
          jobDescription: {
            sourceKind: "url",
            sourceUrl: "https://acme.example/jobs/ae",
            versionId: "00000000-0000-4000-8000-000000000601",
          },
          schedulingUrl: "https://cal.example/hm",
          slackChannelConfigured: false,
          weeklyApprovalTarget: 3,
        },
        roleId,
        status: "draft",
        title: "Account Executive",
      },
      ok: true,
    });
    mocks.loadRoleBrainApproval.mockReset().mockResolvedValue({
      approval: {
        currentVersionId: null,
        latestApprovedVersionId: null,
        lockVersion: 0,
        roleId,
      },
      ok: true,
    });
    mocks.loadRoleOutreachSetup.mockReset().mockResolvedValue({
      ok: true,
      setup: { inboxes: [] },
    });
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
  });

  it("maps the persisted Role and Company identity without fixture fallback", async () => {
    await expect(loadRoleWorkspaceData(roleId)).resolves.toEqual({
      status: "ready",
      view: {
        companyId: "00000000-0000-4000-8000-000000000401",
        companyName: "Acme",
        companySlug: "acme",
        setup: expect.any(Object),
        readiness: {
          checklist: [
            { id: "job_description", state: "met" },
            { id: "slack_channel", state: "unmet" },
            { id: "warmed_inbox", state: "unmet" },
          ],
          tabGate: { reason: "brain_not_approved", state: "locked" },
        },
        roleId,
        status: "draft",
        title: "Account Executive",
      },
    });
    expect(mocks.loadRoleIdentity).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    expect(mocks.loadRoleIdentity).toHaveBeenCalledOnce();
    expect(mocks.loadRoleBrainApproval).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("publishes persisted intake readiness with the A2 approval operand", async () => {
    const result = await loadRoleWorkspaceData(roleId);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;

    expect(result.view.readiness).toEqual({
      checklist: [
        { id: "job_description", state: "met" },
        { id: "slack_channel", state: "unmet" },
        { id: "warmed_inbox", state: "unmet" },
      ],
      tabGate: { reason: "brain_not_approved", state: "locked" },
    });
    expect(Object.isFrozen(result.view)).toBe(true);
    expect(Object.isFrozen(result.view.readiness)).toBe(true);
    expect(Object.isFrozen(result.view.readiness.checklist)).toBe(true);
    expect(result.view.readiness.checklist.every(Object.isFrozen)).toBe(true);
    expect(Object.isFrozen(result.view.readiness.tabGate)).toBe(true);
  });

  it.each([
    { label: "two ready mailboxes", sendable: [true, true], state: "met" },
    { label: "one ready mailbox", sendable: [false, true], state: "met" },
    { label: "no ready mailboxes", sendable: [false, false], state: "unmet" },
    { label: "no sending setup", sendable: [], state: "unmet" },
  ])(
    "projects the warmed-mailbox checklist for $label",
    async ({ sendable, state }) => {
      mocks.loadRoleOutreachSetup.mockResolvedValueOnce({
        ok: true,
        setup: { inboxes: sendable.map((ready) => ({ sendable: ready })) },
      });

      await expect(loadRoleWorkspaceData(roleId)).resolves.toMatchObject({
        status: "ready",
        view: {
          readiness: {
            checklist: expect.arrayContaining([{ id: "warmed_inbox", state }]),
            tabGate: { reason: "brain_not_approved", state: "locked" },
          },
        },
      });
      expect(mocks.loadRoleOutreachSetup).toHaveBeenCalledWith(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        roleId,
        expect.any(Date),
        expect.anything(),
      );
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it.each(["not_found", "query"] as const)(
    "keeps the Role readable with mailbox readiness unavailable after a %s result",
    async (failure) => {
      if (failure === "query") {
        mocks.loadRoleOutreachSetup.mockRejectedValueOnce(
          new Error("private query detail"),
        );
      } else {
        mocks.loadRoleOutreachSetup.mockResolvedValueOnce({
          ok: false,
          error: { kind: "not_found", code: "outreach_role_not_found" },
        });
      }

      await expect(loadRoleWorkspaceData(roleId)).resolves.toMatchObject({
        status: "ready",
        view: {
          readiness: {
            checklist: [
              { id: "job_description", state: "met" },
              { id: "slack_channel", state: "unmet" },
              { id: "warmed_inbox", state: "unavailable" },
            ],
          },
        },
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("unlocks the existing tab gate only for the exact approved current version", async () => {
    const versionId = "00000000-0000-4000-8000-000000000501";
    mocks.loadRoleBrainApproval.mockResolvedValueOnce({
      approval: {
        currentVersionId: versionId,
        latestApprovedVersionId: versionId,
        lockVersion: 2,
        roleId,
      },
      ok: true,
    });

    const result = await loadRoleWorkspaceData(roleId);
    expect(result).toMatchObject({
      status: "ready",
      view: { readiness: { tabGate: { state: "unlocked" } } },
    });
  });

  it("keeps an inactive persisted Role shell available with downstream tabs locked", async () => {
    mocks.loadRoleIdentity.mockResolvedValueOnce({
      identity: {
        company: {
          companyId: "00000000-0000-4000-8000-000000000401",
          name: "Acme",
          slug: "acme",
        },
        setup: {
          hiringManagerEmail: "hm@acme.example",
          hiringManagerName: "Hiring Manager",
          jobDescription: null,
          schedulingUrl: null,
          slackChannelConfigured: false,
          weeklyApprovalTarget: 3,
        },
        roleId,
        status: "archived",
        title: "Account Executive",
      },
      ok: true,
    });
    mocks.loadRoleBrainApproval.mockResolvedValueOnce({
      error: {
        code: "role_brain_approval_role_not_found",
        kind: "not_found",
      },
      ok: false,
    });

    await expect(loadRoleWorkspaceData(roleId)).resolves.toMatchObject({
      status: "ready",
      view: {
        readiness: {
          tabGate: { reason: "brain_unavailable", state: "locked" },
        },
        status: "archived",
      },
    });
  });

  it("preserves not-found and redirects a forbidden actor only after close", async () => {
    mocks.loadRoleIdentity.mockResolvedValueOnce({
      error: { code: "role_not_found", kind: "not_found" },
      ok: false,
    });
    await expect(loadRoleWorkspaceData(roleId)).resolves.toEqual({
      status: "not_found",
    });

    memoisingReactCache.reset();
    mocks.loadRoleIdentity.mockResolvedValueOnce({
      error: { code: "roles_dashboard_forbidden", kind: "forbidden" },
      ok: false,
    });
    await expect(loadRoleWorkspaceData(roleId)).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });

  it.each(["query", "close"] as const)(
    "degrades a %s failure to unavailable",
    async (failure) => {
      if (failure === "query") {
        mocks.loadRoleIdentity.mockRejectedValue(
          new Error("private query detail"),
        );
      } else {
        mocks.close.mockRejectedValue(new Error("private close detail"));
      }

      await expect(loadRoleWorkspaceData(roleId)).resolves.toEqual({
        status: "unavailable",
      });
    },
  );

  it("redirects an actor the Role Brain approval door refuses", async () => {
    mocks.loadRoleBrainApproval.mockResolvedValueOnce({
      error: { code: "role_brain_approval_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(loadRoleWorkspaceData(roleId)).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  describe("one read per request (PRO-427)", () => {
    it("reads a Role once however many callers ask for it", async () => {
      const [first, second] = await Promise.all([
        loadRoleWorkspaceData(roleId),
        loadRoleWorkspaceData(roleId),
      ]);
      const third = await loadRoleWorkspaceData(roleId);

      expect(second).toBe(first);
      expect(third).toBe(first);
      expect(mocks.loadRoleIdentity).toHaveBeenCalledOnce();
      expect(mocks.loadRoleBrainApproval).toHaveBeenCalledOnce();
      expect(mocks.loadRoleOutreachSetup).toHaveBeenCalledOnce();
      expect(mocks.createDatabase).toHaveBeenCalledOnce();
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("reads each Role on its own", async () => {
      const otherRoleId = "00000000-0000-4000-8000-000000000302";
      await loadRoleWorkspaceData(roleId);
      await loadRoleWorkspaceData(otherRoleId);

      expect(mocks.loadRoleIdentity).toHaveBeenCalledTimes(2);
      expect(mocks.loadRoleIdentity).toHaveBeenLastCalledWith(
        database,
        expect.objectContaining({ roleId: otherRoleId }),
      );
    });

    it("asks both doors before either answers", async () => {
      let answerIdentity: (value: unknown) => void = () => undefined;
      let answerApproval: (value: unknown) => void = () => undefined;
      mocks.loadRoleIdentity.mockReturnValueOnce(
        new Promise((resolve) => {
          answerIdentity = resolve;
        }),
      );
      mocks.loadRoleBrainApproval.mockReturnValueOnce(
        new Promise((resolve) => {
          answerApproval = resolve;
        }),
      );
      const read = loadRoleWorkspaceData(roleId);

      await vi.waitFor(() => {
        expect(mocks.loadRoleIdentity).toHaveBeenCalledOnce();
        expect(mocks.loadRoleBrainApproval).toHaveBeenCalledOnce();
      });
      expect(mocks.close).not.toHaveBeenCalled();

      answerIdentity({
        error: { code: "role_not_found", kind: "not_found" },
        ok: false,
      });
      answerApproval({
        error: {
          code: "role_brain_approval_role_not_found",
          kind: "not_found",
        },
        ok: false,
      });
      await expect(read).resolves.toEqual({ status: "not_found" });
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("degrades to unavailable when either door throws after both were asked", async () => {
      mocks.loadRoleBrainApproval.mockRejectedValueOnce(
        new Error("private query detail"),
      );

      await expect(loadRoleWorkspaceData(roleId)).resolves.toEqual({
        status: "unavailable",
      });
      expect(mocks.loadRoleIdentity).toHaveBeenCalledOnce();
      expect(mocks.close).toHaveBeenCalledOnce();
    });
  });
});
