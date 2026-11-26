// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingActivity: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadAutonomousSourcingActivityData } from "./autonomous-sourcing-activity-data";
import {
  activityRoleId,
  applicationActivityView,
  screenActivityView,
} from "./autonomous-sourcing-activity-test-fixtures";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};

describe("loadAutonomousSourcingActivityData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadAutonomousSourcingActivity: mocks.loadAutonomousSourcingActivity,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
  });

  it("reads the activity as the authenticated Member and projects it", async () => {
    mocks.loadAutonomousSourcingActivity.mockResolvedValue({
      outcome: "loaded",
      view: applicationActivityView,
    });

    await expect(
      loadAutonomousSourcingActivityData(activityRoleId),
    ).resolves.toEqual({ status: "ready", view: screenActivityView });
    expect(
      mocks.loadAutonomousSourcingActivity,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      activityRoleId,
    );
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a Role that does not exist as not found", async () => {
    mocks.loadAutonomousSourcingActivity.mockResolvedValue({
      outcome: "role_not_found",
    });

    await expect(
      loadAutonomousSourcingActivityData(activityRoleId),
    ).resolves.toEqual({ status: "not_found" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an id that is not a UUID as not found without opening a database", async () => {
    await expect(loadAutonomousSourcingActivityData("nope")).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database refuses, after closing the handle", async () => {
    mocks.loadAutonomousSourcingActivity.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(
      loadAutonomousSourcingActivityData(activityRoleId),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a thrown read as unavailable, never as an empty table, and still closes", async () => {
    mocks.loadAutonomousSourcingActivity.mockRejectedValue(new Error("down"));
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(
      loadAutonomousSourcingActivityData(activityRoleId),
    ).resolves.toEqual({ status: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing",
    async (failure) => {
      if (failure === "configuration") {
        mocks.loadWebServerConfig.mockImplementation(() => {
          throw new Error("missing");
        });
      } else {
        mocks.createDatabase.mockImplementation(() => {
          throw new Error("refused");
        });
      }

      await expect(
        loadAutonomousSourcingActivityData(activityRoleId),
      ).resolves.toEqual({ status: "unavailable" });
    },
  );

  it("lets the authentication redirect through before any read", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/login"));

    await expect(
      loadAutonomousSourcingActivityData(activityRoleId),
    ).rejects.toThrow("REDIRECT:/login");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
