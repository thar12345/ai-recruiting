// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  config: vi.fn(),
  create: vi.fn(),
  open: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(function_: T) => function_,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));

import { loadPublicClientConnectInvitationData } from "./client-connect-data";

const token = "x".repeat(43);
const loaded = {
  outcome: "loaded",
  invitationId: "00000000-0000-4000-8000-000000000001",
  invitedByName: "Ivy Inviter",
  companyName: "Acme Client",
  contactName: null,
  expiresAt: "2026-12-06T00:00:00Z",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({
    databaseUrl: "postgresql://test-only",
    mcpPublicOrigin: "https://mcp.example.test",
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.create.mockReturnValue({
    close: mocks.close,
    openClientConnectInvitation: mocks.open,
  });
  mocks.open.mockResolvedValue(loaded);
});

describe("public client connect data", () => {
  it("opens the link by the token hash and returns the public view with the connector address", async () => {
    const data = await loadPublicClientConnectInvitationData(token);
    expect(mocks.open).toHaveBeenCalledExactlyOnceWith(
      createHash("sha256").update(token).digest("hex"),
    );
    expect(data).toEqual({
      status: "ready",
      view: {
        invitedByName: "Ivy Inviter",
        companyName: "Acme Client",
        contactName: null,
        expiresAt: "2026-12-06T00:00:00Z",
        connectorUrl: "https://mcp.example.test/mcp",
      },
    });
    expect(JSON.stringify(data)).not.toContain(token);
    expect(JSON.stringify(data)).not.toContain(loaded.invitationId);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["", "short", "x".repeat(42), "x".repeat(44), `${"x".repeat(42)}!`])(
    "answers a malformed token %j without opening a database",
    async (malformed) => {
      await expect(
        loadPublicClientConnectInvitationData(malformed),
      ).resolves.toEqual({ status: "unavailable" });
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );

  it("answers unavailable when the origin is unset, without opening a database", async () => {
    mocks.config.mockReturnValue({ databaseUrl: "postgresql://test-only" });
    await expect(loadPublicClientConnectInvitationData(token)).resolves.toEqual(
      { status: "unavailable" },
    );
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("answers unavailable when the config cannot be read", async () => {
    mocks.config.mockImplementation(() => {
      throw new Error("bad config");
    });
    await expect(loadPublicClientConnectInvitationData(token)).resolves.toEqual(
      { status: "unavailable" },
    );
  });

  it("answers unavailable for an unavailable link and carries no detail", async () => {
    mocks.open.mockResolvedValue({ outcome: "unavailable" });
    await expect(loadPublicClientConnectInvitationData(token)).resolves.toEqual(
      { status: "unavailable" },
    );
  });

  it("answers unavailable when the database throws, and still closes", async () => {
    mocks.open.mockRejectedValue(new Error("down"));
    await expect(loadPublicClientConnectInvitationData(token)).resolves.toEqual(
      { status: "unavailable" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps the view when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close"));
    await expect(
      loadPublicClientConnectInvitationData(token),
    ).resolves.toMatchObject({ status: "ready" });
  });
});
