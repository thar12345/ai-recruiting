// @vitest-environment node
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

class RedirectSignal extends Error {
  constructor(readonly url: string) {
    super("NEXT_REDIRECT");
  }
}

const mocks = vi.hoisted(() => ({
  cookieDelete: vi.fn(),
  cookieGet: vi.fn(),
  close: vi.fn(),
  config: vi.fn(),
  create: vi.fn(),
  accept: vi.fn(),
  decline: vi.fn(),
  wake: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: mocks.cookieGet, delete: mocks.cookieDelete }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.wake,
}));

import {
  acceptClientConnectConsentAction,
  declineClientConnectConsentAction,
} from "./client-connect-consent-actions";

const idle = { status: "idle" } as const;
const handle = "h".repeat(43);
const inviteToken = "i".repeat(43);
const eventId = "00000000-0000-4000-8000-000000000009";
const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const connected = {
  outcome: "connected",
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  state: "a b&c=d",
  outboxEventId: null,
};

function form(
  fields: Record<string, string> = {},
  sources: readonly string[] = ["slack", "gmail"],
) {
  const data = new FormData();
  const all = {
    handle,
    contactName: "Pat Contact",
    contactTitle: "Head of People",
    ...fields,
  };
  for (const [name, value] of Object.entries(all)) data.set(name, value);
  for (const source of sources) data.append("source", source);
  return data;
}

async function redirected(promise: Promise<unknown>): Promise<URL> {
  const signal = await promise.then(
    () => {
      throw new Error("expected a redirect");
    },
    (error: unknown) => error,
  );
  expect(signal).toBeInstanceOf(RedirectSignal);
  return new URL((signal as RedirectSignal).url);
}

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
    acceptClientConnection: mocks.accept,
    declineClientConnectConsent: mocks.decline,
  });
  mocks.accept.mockResolvedValue(connected);
  mocks.decline.mockResolvedValue({
    outcome: "declined",
    redirectUri: "http://localhost:53682/callback",
    state: "state-1",
  });
});

describe("acceptClientConnectConsentAction", () => {
  it("allows with the two capabilities and redirects with the code, state and issuer", async () => {
    const url = await redirected(
      acceptClientConnectConsentAction(idle, form()),
    );
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://claude.ai/api/mcp/auth_callback",
    );
    const code = url.searchParams.get("code");
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(url.searchParams.get("state")).toBe("a b&c=d");
    expect(url.searchParams.get("iss")).toBe("https://mcp.example.test");
    expect(mocks.accept).toHaveBeenCalledExactlyOnceWith({
      handleHash: sha256(handle),
      inviteTokenHash: sha256(inviteToken),
      contactName: "Pat Contact",
      contactTitle: "Head of People",
      companyName: null,
      companyDomain: null,
      sourceGroups: ["slack", "gmail"],
      codeHash: sha256(code ?? ""),
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
    });
    expect(mocks.cookieDelete).not.toHaveBeenCalled();
    expect(mocks.wake).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps the invite cookie after Allow, so a retry from the same client can resume", async () => {
    await redirected(acceptClientConnectConsentAction(idle, form()));
    expect(mocks.cookieDelete).not.toHaveBeenCalled();
  });

  it("never sends the code, handle or invite token anywhere but the hash and the redirect", async () => {
    await redirected(acceptClientConnectConsentAction(idle, form()));
    const sent = JSON.stringify(mocks.accept.mock.calls);
    expect(sent).not.toContain(handle);
    expect(sent).not.toContain(inviteToken);
  });

  it("creates a new company with the confirmed fields and wakes research after the commit", async () => {
    mocks.accept.mockResolvedValue({ ...connected, outboxEventId: eventId });
    await redirected(
      acceptClientConnectConsentAction(
        idle,
        form({ companyName: "Nova Labs", companyDomain: "" }),
      ),
    );
    expect(mocks.accept).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: "Nova Labs",
        companyDomain: null,
      }),
    );
    const correlationId = mocks.accept.mock.calls[0]?.[0].correlationId;
    expect(mocks.wake).toHaveBeenCalledExactlyOnceWith({
      correlationId,
      outboxEventId: eventId,
    });
  });

  it("still redirects when the wake fails after the commit", async () => {
    mocks.accept.mockResolvedValue({ ...connected, outboxEventId: eventId });
    mocks.wake.mockImplementation(() => {
      throw new Error("wake down");
    });
    mocks.close.mockRejectedValue(new Error("close down"));
    await redirected(
      acceptClientConnectConsentAction(
        idle,
        form({ companyName: "Nova Labs" }),
      ),
    );
  });

  it("stops for review, forgets the invite and does not redirect", async () => {
    mocks.accept.mockResolvedValue({ outcome: "needs_review" });
    await expect(
      acceptClientConnectConsentAction(idle, form()),
    ).resolves.toEqual({ status: "needs_review" });
    expect(mocks.cookieDelete).toHaveBeenCalledOnce();
    expect(mocks.wake).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid_request", "invalid"],
    ["invite_required", "invite_required"],
    ["unavailable", "unavailable"],
  ])("maps %s to %s and keeps the cookie", async (outcome, code) => {
    mocks.accept.mockResolvedValue({ outcome });
    await expect(
      acceptClientConnectConsentAction(idle, form()),
    ).resolves.toEqual({ status: "error", code });
    expect(mocks.cookieDelete).not.toHaveBeenCalled();
  });

  it("treats an unknown outcome as unavailable, never as success", async () => {
    mocks.accept.mockResolvedValue({ outcome: "done" });
    await expect(
      acceptClientConnectConsentAction(idle, form()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
  });

  it("answers a thrown door as unavailable and closes the database", async () => {
    mocks.accept.mockRejectedValue(new Error("connection string leaked"));
    const result = await acceptClientConnectConsentAction(idle, form());
    expect(result).toEqual({ status: "error", code: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("leaked");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers a database that cannot be opened as unavailable", async () => {
    mocks.create.mockImplementation(() => {
      throw new Error("no pool");
    });
    await expect(
      acceptClientConnectConsentAction(idle, form()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
  });

  it("answers invite_required without a database when the browser has no invite cookie", async () => {
    for (const value of [undefined, { value: "short" }, { value: "" }]) {
      mocks.cookieGet.mockReturnValue(value);
      await expect(
        acceptClientConnectConsentAction(idle, form()),
      ).resolves.toEqual({ status: "error", code: "invite_required" });
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("asks for a source before touching the database or the cookie", async () => {
    await expect(
      acceptClientConnectConsentAction(idle, form({}, [])),
    ).resolves.toEqual({ status: "error", code: "no_source" });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.cookieGet).not.toHaveBeenCalled();
  });

  it.each([
    ["an extra field", () => form({ role: "admin" })],
    ["a company id", () => form({ companyId: "x" })],
    [
      "a missing name",
      () => {
        const data = form();
        data.delete("contactName");
        return data;
      },
    ],
    [
      "a missing handle",
      () => {
        const data = form();
        data.delete("handle");
        return data;
      },
    ],
    [
      "a repeated scalar",
      () => {
        const data = form();
        data.append("contactTitle", "CEO");
        return data;
      },
    ],
    [
      "a file instead of text",
      () => {
        const data = form();
        data.set("contactName", new File(["x"], "x.txt"));
        return data;
      },
    ],
    [
      "a file as a source",
      () => {
        const data = form();
        data.append("source", new File(["x"], "x.txt"));
        return data;
      },
    ],
    ["an over-long name", () => form({ contactName: "n".repeat(401) })],
    ["an over-long company", () => form({ companyName: "n".repeat(401) })],
    ["an over-long domain", () => form({ companyDomain: "d".repeat(513) })],
  ])("refuses %s without a database call", async (_label, build) => {
    await expect(
      acceptClientConnectConsentAction(idle, build()),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("ignores the framework's own action keys", async () => {
    const data = form();
    data.set("$ACTION_ID_abc", "x");
    data.set("$ACTION_REF_1", "");
    await redirected(acceptClientConnectConsentAction(idle, data));
  });

  it.each(["short", "h".repeat(44), `${"h".repeat(42)}!`, ""])(
    "answers a malformed handle %j as unavailable without a database call",
    async (bad) => {
      await expect(
        acceptClientConnectConsentAction(idle, form({ handle: bad })),
      ).resolves.toEqual({ status: "error", code: "unavailable" });
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );

  it("fails closed when the connector origin is unset", async () => {
    mocks.config.mockReturnValue({ databaseUrl: "postgresql://test-only" });
    await expect(
      acceptClientConnectConsentAction(idle, form()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("refuses unknown or repeated sources through the command, not the database", async () => {
    await expect(
      acceptClientConnectConsentAction(idle, form({}, ["slack", "dropbox"])),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    await expect(
      acceptClientConnectConsentAction(idle, form({}, ["slack", "slack"])),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.accept).not.toHaveBeenCalled();
  });
});

describe("declineClientConnectConsentAction", () => {
  const decline = (fields: Record<string, string> = { handle }) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };

  it("consumes the handle and redirects with access_denied, the state and the issuer", async () => {
    const url = await redirected(
      declineClientConnectConsentAction(idle, decline()),
    );
    expect(`${url.origin}${url.pathname}`).toBe(
      "http://localhost:53682/callback",
    );
    expect(url.searchParams.get("error")).toBe("access_denied");
    expect(url.searchParams.get("code")).toBeNull();
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("iss")).toBe("https://mcp.example.test");
    expect(mocks.decline).toHaveBeenCalledExactlyOnceWith(sha256(handle));
    expect(mocks.cookieDelete).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers unavailable for a handle that is gone", async () => {
    mocks.decline.mockResolvedValue({ outcome: "unavailable" });
    await expect(
      declineClientConnectConsentAction(idle, decline()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
  });

  it("answers a thrown door as unavailable and closes the database", async () => {
    mocks.decline.mockRejectedValue(new Error("leaked"));
    mocks.close.mockRejectedValue(new Error("close down"));
    await expect(
      declineClientConnectConsentAction(idle, decline()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["an extra field", { handle, contactName: "x" }],
    ["no handle", {}],
  ])("refuses %s without a database call", async (_label, fields) => {
    await expect(
      declineClientConnectConsentAction(idle, decline(fields)),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("refuses a repeated handle and a malformed one without a database call", async () => {
    const twice = decline();
    twice.append("handle", handle);
    await expect(
      declineClientConnectConsentAction(idle, twice),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    await expect(
      declineClientConnectConsentAction(idle, decline({ handle: "short" })),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("fails closed when the connector origin is unset", async () => {
    mocks.config.mockReturnValue({ databaseUrl: "postgresql://test-only" });
    await expect(
      declineClientConnectConsentAction(idle, decline()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
