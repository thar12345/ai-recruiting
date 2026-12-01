// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cookieGet: vi.fn(),
  close: vi.fn(),
  config: vi.fn(),
  create: vi.fn(),
  load: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(function_: T) => function_,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: mocks.cookieGet }),
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));

import { loadClientConnectConsentData } from "./client-connect-consent-data";

const handle = "h".repeat(43);
const inviteToken = "i".repeat(43);
const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const ready = {
  outcome: "ready",
  clientKind: "dynamic",
  cimdClientId: null,
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  handleExpiresAt: "2026-11-29T08:10:00+00:00",
  contactEmail: "pat@nova.example",
  contactName: "Pat Contact",
  companyMode: "new",
  companyName: "Nova Labs",
  inviterName: "Ivy Inviter",
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({
    databaseUrl: "postgresql://test-only",
    mcpPublicOrigin: "https://mcp.example.test",
  });
  mocks.cookieGet.mockReturnValue({ value: inviteToken });
  mocks.close.mockResolvedValue(undefined);
  mocks.create.mockReturnValue({
    close: mocks.close,
    loadClientConnectConsent: mocks.load,
  });
  mocks.load.mockResolvedValue(ready);
});

describe("client connect consent data", () => {
  it("loads by the two hashes and returns only what the page draws", async () => {
    const data = await loadClientConnectConsentData(handle);
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
      sha256(handle),
      sha256(inviteToken),
    );
    expect(data).toEqual({
      status: "ready",
      view: {
        handle,
        requester: {
          identifiedByHost: null,
          returnsTo: { kind: "host", host: "claude.ai" },
        },
        contactEmail: "pat@nova.example",
        contactName: "Pat Contact",
        companyMode: "new",
        companyName: "Nova Labs",
        suggestedDomain: "nova.example",
        inviterName: "Ivy Inviter",
      },
    });
    const text = JSON.stringify(data);
    expect(text).not.toContain("auth_callback");
    expect(text).not.toContain(inviteToken);
    expect(text).not.toContain(sha256(handle));
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("names a metadata document client by its host and a loopback redirect as this device", async () => {
    mocks.load.mockResolvedValue({
      ...ready,
      clientKind: "cimd",
      cimdClientId: "https://claude.ai/oauth/claude-code-client-metadata",
      redirectUri: "http://localhost:53682/callback",
      contactEmail: "pat@gmail.com",
    });
    const data = await loadClientConnectConsentData(handle);
    expect(data).toMatchObject({
      status: "ready",
      view: {
        requester: {
          identifiedByHost: "claude.ai",
          returnsTo: { kind: "this_device" },
        },
        suggestedDomain: null,
      },
    });
  });

  it("asks the door about a browser with no invite cookie, so a dead handle stays unavailable", async () => {
    for (const value of [undefined, { value: "short" }, { value: "" }]) {
      mocks.cookieGet.mockReturnValue(value);
      mocks.load.mockClear();
      mocks.load.mockResolvedValue({ outcome: "invite_required" });
      await expect(loadClientConnectConsentData(handle)).resolves.toEqual({
        status: "invite_required",
      });
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(sha256(handle), null);
      mocks.load.mockResolvedValue({ outcome: "unavailable" });
      await expect(loadClientConnectConsentData(handle)).resolves.toEqual({
        status: "unavailable",
      });
    }
  });

  it("answers invite_required when the invite behind the cookie is dead", async () => {
    mocks.load.mockResolvedValue({ outcome: "invite_required" });
    await expect(loadClientConnectConsentData(handle)).resolves.toEqual({
      status: "invite_required",
    });
  });

  it("answers unavailable for a handle that is dead", async () => {
    mocks.load.mockResolvedValue({ outcome: "unavailable" });
    await expect(loadClientConnectConsentData(handle)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it.each(["", "short", "h".repeat(42), "h".repeat(44), `${"h".repeat(42)}!`])(
    "answers a malformed handle %j without opening a database",
    async (malformed) => {
      await expect(loadClientConnectConsentData(malformed)).resolves.toEqual({
        status: "unavailable",
      });
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );

  it("answers unavailable when the connector origin is unset", async () => {
    mocks.config.mockReturnValue({ databaseUrl: "postgresql://test-only" });
    await expect(loadClientConnectConsentData(handle)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("answers unavailable when the stored redirect is not a URL", async () => {
    mocks.load.mockResolvedValue({ ...ready, redirectUri: "not a url" });
    await expect(loadClientConnectConsentData(handle)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("answers unavailable on a thrown door and when closing fails", async () => {
    mocks.load.mockRejectedValue(new Error("connection string leaked"));
    mocks.close.mockRejectedValue(new Error("close down"));
    const data = await loadClientConnectConsentData(handle);
    expect(data).toEqual({ status: "unavailable" });
    expect(JSON.stringify(data)).not.toContain("leaked");
  });

  it("reads no Member session", async () => {
    const source = await import("node:fs").then((fs) =>
      fs.readFileSync(
        new URL("./client-connect-consent-data.ts", import.meta.url),
        "utf8",
      ),
    );
    expect(source).not.toContain("requireActiveMember");
    expect(source).not.toContain("requireMember");
  });
});
