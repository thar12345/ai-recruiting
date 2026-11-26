// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingRoleBrainSuggestions: vi.fn(),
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

import { loadAutonomousSourcingRoleBrainSuggestionsData } from "./autonomous-sourcing-role-brain-suggestions-data";
import {
  applicationSuggestionsView,
  suggestionsRoleId,
  screenSuggestionsView,
} from "./autonomous-sourcing-role-brain-suggestions-test-fixtures";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};

describe("loadAutonomousSourcingRoleBrainSuggestionsData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadAutonomousSourcingRoleBrainSuggestions:
        mocks.loadAutonomousSourcingRoleBrainSuggestions,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
  });

  it("reads the suggestions as the authenticated Member and projects them", async () => {
    mocks.loadAutonomousSourcingRoleBrainSuggestions.mockResolvedValue({
      outcome: "loaded",
      view: applicationSuggestionsView,
    });

    await expect(
      loadAutonomousSourcingRoleBrainSuggestionsData(suggestionsRoleId),
    ).resolves.toEqual({ status: "ready", view: screenSuggestionsView });
    expect(
      mocks.loadAutonomousSourcingRoleBrainSuggestions,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      suggestionsRoleId,
    );
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a Role that does not exist as not found", async () => {
    mocks.loadAutonomousSourcingRoleBrainSuggestions.mockResolvedValue({
      outcome: "role_not_found",
    });

    await expect(
      loadAutonomousSourcingRoleBrainSuggestionsData(suggestionsRoleId),
    ).resolves.toEqual({ status: "not_found" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an id that is not a UUID as not found without opening a database", async () => {
    await expect(
      loadAutonomousSourcingRoleBrainSuggestionsData("nope"),
    ).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database refuses, after closing the handle", async () => {
    mocks.loadAutonomousSourcingRoleBrainSuggestions.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(
      loadAutonomousSourcingRoleBrainSuggestionsData(suggestionsRoleId),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a thrown read as unavailable, never as an empty list, and still closes", async () => {
    mocks.loadAutonomousSourcingRoleBrainSuggestions.mockRejectedValue(
      new Error("down"),
    );
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(
      loadAutonomousSourcingRoleBrainSuggestionsData(suggestionsRoleId),
    ).resolves.toEqual({ status: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });

      await expect(
        loadAutonomousSourcingRoleBrainSuggestionsData(suggestionsRoleId),
      ).resolves.toEqual({ status: "unavailable" });
      expect(
        mocks.loadAutonomousSourcingRoleBrainSuggestions,
      ).not.toHaveBeenCalled();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(
      loadAutonomousSourcingRoleBrainSuggestionsData(suggestionsRoleId),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
