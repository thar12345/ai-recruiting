// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  loadConfig: vi.fn(),
  createDatabase: vi.fn(),
  close: vi.fn(),
  check: vi.fn(),
  createProvider: vi.fn(),
}));
vi.mock("@provena/config/workflows", () => ({
  loadWorkflowsConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/application", () => ({
  checkStrategyIndexedValues: mocks.check,
}));
vi.mock("@provena/integrations/crust", () => ({
  createCrustStrategyAutocomplete: mocks.createProvider,
}));
import { POST } from "./route";
const id = (n: number) =>
  `a5150000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const input = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  strategyVersionId: id(4),
  correlationId: id(5),
};
const config = {
  a5SourcingSearchEnabled: true,
  crustDataApiKey: "synthetic-key",
  internalServiceToken: "synthetic-internal",
  workerDatabaseUrl: "postgresql://synthetic",
};
function request(
  body: unknown = input,
  authorization = "Bearer synthetic-internal",
) {
  return new Request("http://127.0.0.1/api/internal/strategy-preflight", {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.loadConfig.mockReturnValue(config);
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.close.mockResolvedValue(undefined);
  mocks.createProvider.mockReturnValue({ check: vi.fn() });
  mocks.check.mockResolvedValue({ outcome: "complete", checkedCount: 2 });
});
it("authenticates before reading a body or constructing a database/provider", async () => {
  expect(
    (await POST(request({ private: "x".repeat(3000) }, "Bearer wrong"))).status,
  ).toBe(401);
  expect(mocks.createDatabase).not.toHaveBeenCalled();
  expect(mocks.createProvider).not.toHaveBeenCalled();
  expect(mocks.check).not.toHaveBeenCalled();
});
it("retains the exact default-off Search capability gate", async () => {
  mocks.loadConfig.mockReturnValue({
    ...config,
    a5SourcingSearchEnabled: false,
  });
  expect((await POST(request())).status).toBe(503);
  expect(mocks.createDatabase).not.toHaveBeenCalled();
  mocks.loadConfig.mockReturnValue({ ...config, crustDataApiKey: undefined });
  expect((await POST(request())).status).toBe(503);
  expect(mocks.check).not.toHaveBeenCalled();
});
it("rejects client literals, forged extra fields and oversized input before any request", async () => {
  expect(
    (await POST(request({ ...input, requestedValue: "PRIVATE_LITERAL" })))
      .status,
  ).toBe(400);
  expect(
    (await POST(request({ ...input, private: "x".repeat(3000) }))).status,
  ).toBe(503);
  expect(mocks.check).not.toHaveBeenCalled();
});
it("uses the worker runtime and returns bounded uncached metadata only", async () => {
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    outcome: "complete",
    checkedCount: 2,
  });
  expect(mocks.createDatabase).toHaveBeenCalledWith(config.workerDatabaseUrl, {
    runtime: "worker",
  });
  expect(mocks.check).toHaveBeenCalledWith(
    input,
    expect.objectContaining({
      newClaimToken: expect.anything(),
      now: expect.anything(),
      wait: expect.anything(),
    }),
  );
  const ports = mocks.check.mock.calls[0]?.[1];
  expect(typeof ports.newClaimToken).toBe("function");
  expect(typeof ports.wait).toBe("function");
  expect(typeof ports.now()).toBe("number");
  expect(mocks.close).toHaveBeenCalledTimes(1);
});
it("allows the route longer than the action's cooldown budget", async () => {
  const { maxDuration } = await import("./route");
  expect(maxDuration).toBeGreaterThan(150);
});
it("a private failure closes the handle and never escapes into the response", async () => {
  mocks.check.mockRejectedValue(new Error("PRIVATE_PROVIDER_ERROR"));
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    outcome: "unavailable",
    checkedCount: 0,
    remainingCount: null,
    retryAfterSeconds: null,
  });
  expect(mocks.close).toHaveBeenCalledTimes(1);
});
