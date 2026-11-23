// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  database: vi.fn(),
  claim: vi.fn(),
  settle: vi.fn(),
  load: vi.fn(),
  close: vi.fn(),
  adapter: vi.fn(),
  connect: vi.fn(),
  pin: vi.fn(),
  observe: vi.fn(),
  reconnect: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.database }));
vi.mock("@/server/heyreach-connection", () => ({
  heyReachConnectionAdapter: mocks.adapter,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
import { requestPublicLinkedInAction } from "./public-linkedin-actions";
const token = "a".repeat(43);
const attemptId = "00000000-0000-4000-8000-000000000301";
const view = {
  outcome: "loaded",
  companyName: "Example",
  roleTitle: "Engineer",
  expectedProfileUrl: "https://www.linkedin.com/in/synthetic-sender/",
  expiresAt: "2026-12-01T00:00:00Z",
  status: "connecting",
  attemptId,
  canConnect: false,
  canSubmitPin: true,
  canReconnect: false,
  lockVersion: 2,
};
function form(operation: "connect" | "pin" | "poll" = "connect") {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    token,
    operation,
    attemptId,
    lockVersion: "1",
    ...(operation === "connect"
      ? { username: "synthetic@example.test", password: "synthetic-password" }
      : operation === "pin"
        ? { pin: "123456" }
        : {}),
  }))
    form.set(key, value);
  return form;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({
    databaseUrl: "postgresql://test-only",
    heyReachConnectionEnabled: true,
  });
  mocks.database.mockReturnValue({
    claimClientLinkedInAttempt: mocks.claim,
    settleClientLinkedInAttempt: mocks.settle,
    loadClientLinkedInInvitation: mocks.load,
    close: mocks.close,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.settle.mockResolvedValue({ outcome: "settled" });
  mocks.load.mockResolvedValue(view);
  mocks.claim.mockResolvedValue({
    outcome: "claimed",
    attemptId,
    claimToken: "synthetic-lease",
    generation: 1,
    providerWorkspaceId: "42",
    providerConnectionId: "connection",
    providerAccountId: "123",
    proxyCountryCode: "CA",
  });
  mocks.adapter.mockReturnValue({
    connect: mocks.connect,
    submitPin: mocks.pin,
    observe: mocks.observe,
    reconnect: mocks.reconnect,
  });
  mocks.connect.mockResolvedValue({
    outcome: "accepted",
    providerAccountId: "123",
  });
});
describe("public LinkedIn synchronous connection boundary", () => {
  it("rejects browser-selected account/tenant and duplicate fields without a database", async () => {
    const attack = form();
    attack.set("providerAccountId", "999");
    expect(
      await requestPublicLinkedInAction({ status: "idle" }, attack),
    ).toEqual({ status: "unavailable" });
    const duplicate = form();
    duplicate.append("token", token);
    expect(
      await requestPublicLinkedInAction({ status: "idle" }, duplicate),
    ).toEqual({ status: "unavailable" });
    expect(mocks.database).not.toHaveBeenCalled();
  });
  it("passes credentials only to the adapter after durable scoped admission", async () => {
    const result = await requestPublicLinkedInAction(
      { status: "idle" },
      form(),
    );
    expect(mocks.connect).toHaveBeenCalledWith({
      username: "synthetic@example.test",
      password: "synthetic-password",
      proxyCountryCode: "CA",
    });
    expect(mocks.claim.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.connect.mock.invocationCallOrder[0]!,
    );
    expect(mocks.adapter).toHaveBeenCalledWith("42", true);
    expect(
      JSON.stringify([mocks.claim.mock.calls, mocks.settle.mock.calls, result]),
    ).not.toContain("synthetic-password");
    expect(result).toMatchObject({
      status: "pending",
      connectionStatus: "connecting",
    });
  });
  it("never dispatches when the claim is busy or uncertain", async () => {
    mocks.claim.mockResolvedValue({ outcome: "uncertain" });
    expect(
      await requestPublicLinkedInAction({ status: "idle" }, form()),
    ).toEqual({ status: "unavailable" });
    expect(mocks.connect).not.toHaveBeenCalled();
  });
  it("persists mutation ambiguity and never retries Connect", async () => {
    mocks.connect.mockResolvedValue({
      outcome: "ambiguous",
      errorCode: "provider_unavailable",
    });
    await requestPublicLinkedInAction({ status: "idle" }, form());
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect(mocks.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        observation: { status: "unknown", failureCode: "outcome_unknown" },
      }),
    );
  });
  it("submits PIN against the trusted account and safely handles a409", async () => {
    mocks.pin.mockResolvedValue({
      outcome: "rejected",
      errorCode: "state_conflict",
    });
    const result = await requestPublicLinkedInAction(
      { status: "idle" },
      form("pin"),
    );
    expect(mocks.pin).toHaveBeenCalledWith({
      providerAccountId: "123",
      pin: "123456",
    });
    expect(result).toMatchObject({
      status: "pending",
      notice: "pin_not_pending",
    });
  });
  it("keeps status reconciliation available after the positive gate closes", async () => {
    mocks.config.mockReturnValue({
      databaseUrl: "postgresql://test-only",
      heyReachConnectionEnabled: false,
    });
    expect(
      await requestPublicLinkedInAction({ status: "idle" }, form()),
    ).toEqual({ status: "unavailable" });
    expect(mocks.claim).not.toHaveBeenCalled();
    mocks.observe.mockResolvedValue({
      outcome: "observed",
      observation: {
        status: "disconnected",
        providerAccountId: "123",
        profile: null,
      },
    });
    await requestPublicLinkedInAction({ status: "idle" }, form("poll"));
    expect(mocks.adapter).toHaveBeenCalledWith("42", false);
    expect(mocks.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        observation: { status: "disconnected", providerAccountId: "123" },
      }),
    );
  });
});
