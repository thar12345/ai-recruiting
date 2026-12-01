// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  close: vi.fn(),
  config: vi.fn(),
  create: vi.fn(),
  disconnect: vi.fn(),
  narrow: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));

import {
  disconnectClientConnectionAction,
  narrowClientConnectionSourcesAction,
} from "./client-connection-actions";

const memberId = "00000000-0000-4000-8000-000000000001";
const authId = "00000000-0000-4000-8000-000000000002";
const companyId = "00000000-0000-4000-8000-000000000003";
const connectionId = "00000000-0000-4000-8000-000000000004";
const idle = { status: "idle" } as const;
const disconnectFields = {
  companyId,
  connectionId,
  reason: "person_left",
  expectedLockVersion: "2",
};
const narrowFields = { companyId, connectionId, expectedLockVersion: "2" };

function form(
  value: Record<string, string | undefined>,
  sources: readonly string[] = [],
) {
  const data = new FormData();
  for (const [name, item] of Object.entries(value))
    if (item !== undefined) data.set(name, item);
  for (const source of sources) data.append("source", source);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id: memberId, authUserId: authId });
  mocks.config.mockReturnValue({ databaseUrl: "postgresql://test-only" });
  mocks.close.mockResolvedValue(undefined);
  mocks.create.mockReturnValue({
    close: mocks.close,
    disconnectClientConnection: mocks.disconnect,
    narrowClientConnectionSources: mocks.narrow,
  });
  mocks.disconnect.mockResolvedValue({
    outcome: "disconnected",
    connectionId,
    endedAt: "2026-12-01T12:00:00.000Z",
    lockVersion: 3,
  });
  mocks.narrow.mockResolvedValue({
    outcome: "narrowed",
    allowedSourceGroups: ["slack"],
    lockVersion: 3,
  });
});

describe("disconnectClientConnectionAction", () => {
  it("disconnects with the session Member and the posted version", async () => {
    await expect(
      disconnectClientConnectionAction(idle, form(disconnectFields)),
    ).resolves.toEqual({ status: "success" });
    expect(mocks.disconnect).toHaveBeenCalledExactlyOnceWith(
      { actorMemberId: memberId, actorAuthUserId: authId },
      {
        companyId,
        connectionId,
        reason: "person_left",
        expectedLockVersion: 2,
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      },
    );
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("accepts every disconnect reason and a version of zero", async () => {
    for (const reason of [
      "client_request",
      "person_left",
      "wrong_person",
      "security_concern",
      "engagement_ended",
      "other",
    ]) {
      await expect(
        disconnectClientConnectionAction(
          idle,
          form({ ...disconnectFields, reason, expectedLockVersion: "0" }),
        ),
      ).resolves.toEqual({ status: "success" });
    }
  });

  it.each([
    ["a malformed Company id", { companyId: "x" }],
    ["a malformed connection id", { connectionId: "x" }],
    ["a reason outside the closed list", { reason: "because" }],
    ["free text as the reason", { reason: "They left the company" }],
    ["a missing reason", { reason: undefined }],
    ["a negative version", { expectedLockVersion: "-1" }],
    ["a fractional version", { expectedLockVersion: "1.5" }],
    ["a version with a leading zero", { expectedLockVersion: "02" }],
    ["a version in exponent form", { expectedLockVersion: "1e3" }],
    ["a version that is not a number", { expectedLockVersion: "two" }],
    ["a blank version", { expectedLockVersion: "" }],
    ["a missing version", { expectedLockVersion: undefined }],
    [
      "a version beyond a safe integer",
      { expectedLockVersion: "9".repeat(17) },
    ],
    ["a missing Company id", { companyId: undefined }],
  ])("refuses %s without opening a database", async (_label, override) => {
    await expect(
      disconnectClientConnectionAction(
        idle,
        form({ ...disconnectFields, ...override }),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["an actor field", { actorMemberId: memberId }],
    ["an auth user field", { actorAuthUserId: authId }],
    ["a status field", { status: "inactive" }],
    ["an end reason field", { endReason: "member_disconnect" }],
    ["a source field", { source: "slack" }],
  ])("rejects %s as a field attack", async (_label, extra) => {
    await expect(
      disconnectClientConnectionAction(
        idle,
        form({ ...disconnectFields, ...extra }),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each(["companyId", "connectionId", "reason", "expectedLockVersion"])(
    "rejects a repeated %s",
    async (name) => {
      const data = form(disconnectFields);
      data.append(
        name,
        disconnectFields[name as keyof typeof disconnectFields],
      );
      await expect(
        disconnectClientConnectionAction(idle, data),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );

  it("rejects a posted file in place of text", async () => {
    const data = form(disconnectFields);
    data.set("reason", new File(["other"], "reason.txt"));
    await expect(disconnectClientConnectionAction(idle, data)).resolves.toEqual(
      { status: "error", code: "invalid" },
    );
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("ignores the framework's own action fields", async () => {
    const data = form(disconnectFields);
    data.set("$ACTION_ID_abc", "x");
    await expect(disconnectClientConnectionAction(idle, data)).resolves.toEqual(
      { status: "success" },
    );
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.actor.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(
      disconnectClientConnectionAction(idle, form(disconnectFields)),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["not_found", "not_found"],
    ["stale", "stale"],
    ["already_inactive", "already_inactive"],
    ["invalid_request", "invalid"],
    ["something_new", "unavailable"],
  ])("maps the %s outcome to %s", async (outcome, code) => {
    mocks.disconnect.mockResolvedValue({ outcome });
    await expect(
      disconnectClientConnectionAction(idle, form(disconnectFields)),
    ).resolves.toEqual({ status: "error", code });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns unavailable when the config cannot be read", async () => {
    mocks.config.mockImplementation(() => {
      throw new Error("bad config");
    });
    await expect(
      disconnectClientConnectionAction(idle, form(disconnectFields)),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("returns unavailable when the command throws, and still closes", async () => {
    mocks.disconnect.mockRejectedValue(new Error("down"));
    await expect(
      disconnectClientConnectionAction(idle, form(disconnectFields)),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns success when closing the database fails after the write", async () => {
    mocks.close.mockRejectedValue(new Error("close"));
    await expect(
      disconnectClientConnectionAction(idle, form(disconnectFields)),
    ).resolves.toEqual({ status: "success" });
  });
});

describe("narrowClientConnectionSourcesAction", () => {
  it("narrows with the session Member and the posted groups", async () => {
    await expect(
      narrowClientConnectionSourcesAction(
        idle,
        form(narrowFields, ["gmail", "slack"]),
      ),
    ).resolves.toEqual({ status: "success", changed: true });
    expect(mocks.narrow).toHaveBeenCalledExactlyOnceWith(
      { actorMemberId: memberId, actorAuthUserId: authId },
      {
        companyId,
        connectionId,
        sourceGroups: ["slack", "gmail"],
        expectedLockVersion: 2,
        correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      },
    );
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an unchanged set as a success that changed nothing", async () => {
    mocks.narrow.mockResolvedValue({ outcome: "unchanged", lockVersion: 2 });
    await expect(
      narrowClientConnectionSourcesAction(idle, form(narrowFields, ["slack"])),
    ).resolves.toEqual({ status: "success", changed: false });
  });

  it.each([
    ["no source", []],
    ["an unknown source", ["slack", "dropbox"]],
    ["an empty source", [""]],
  ])("refuses %s without opening a database", async (_label, sources) => {
    await expect(
      narrowClientConnectionSourcesAction(idle, form(narrowFields, sources)),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("refuses a repeated source without opening a database", async () => {
    await expect(
      narrowClientConnectionSourcesAction(
        idle,
        form(narrowFields, ["slack", "slack"]),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["a malformed Company id", { companyId: "x" }],
    ["a malformed connection id", { connectionId: "x" }],
    ["a negative version", { expectedLockVersion: "-1" }],
    ["a fractional version", { expectedLockVersion: "1.5" }],
    ["a missing version", { expectedLockVersion: undefined }],
  ])("refuses %s without opening a database", async (_label, override) => {
    await expect(
      narrowClientConnectionSourcesAction(
        idle,
        form({ ...narrowFields, ...override }, ["slack"]),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["an actor field", { actorMemberId: memberId }],
    ["a reason field", { reason: "other" }],
    ["a groups field", { sourceGroups: "slack" }],
  ])("rejects %s as a field attack", async (_label, extra) => {
    await expect(
      narrowClientConnectionSourcesAction(
        idle,
        form({ ...narrowFields, ...extra }, ["slack"]),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each(["companyId", "connectionId", "expectedLockVersion"])(
    "rejects a repeated %s",
    async (name) => {
      const data = form(narrowFields, ["slack"]);
      data.append(name, narrowFields[name as keyof typeof narrowFields]);
      await expect(
        narrowClientConnectionSourcesAction(idle, data),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.create).not.toHaveBeenCalled();
    },
  );

  it("rejects a posted file in place of a source", async () => {
    const data = form(narrowFields);
    data.append("source", new File(["slack"], "source.txt"));
    await expect(
      narrowClientConnectionSourcesAction(idle, data),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.actor.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(
      narrowClientConnectionSourcesAction(idle, form(narrowFields, ["slack"])),
    ).rejects.toThrow("AUTH_REDIRECT");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["not_found", "not_found"],
    ["stale", "stale"],
    ["inactive", "inactive"],
    ["cannot_widen", "cannot_widen"],
    ["invalid_request", "invalid"],
    ["something_new", "unavailable"],
  ])("maps the %s outcome to %s", async (outcome, code) => {
    mocks.narrow.mockResolvedValue({ outcome });
    await expect(
      narrowClientConnectionSourcesAction(idle, form(narrowFields, ["slack"])),
    ).resolves.toEqual({ status: "error", code });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns unavailable when the config cannot be read", async () => {
    mocks.config.mockImplementation(() => {
      throw new Error("bad config");
    });
    await expect(
      narrowClientConnectionSourcesAction(idle, form(narrowFields, ["slack"])),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("returns unavailable when the command throws, and still closes", async () => {
    mocks.narrow.mockRejectedValue(new Error("down"));
    await expect(
      narrowClientConnectionSourcesAction(idle, form(narrowFields, ["slack"])),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("returns success when closing the database fails after the write", async () => {
    mocks.close.mockRejectedValue(new Error("close"));
    await expect(
      narrowClientConnectionSourcesAction(idle, form(narrowFields, ["slack"])),
    ).resolves.toEqual({ status: "success", changed: true });
  });
});
