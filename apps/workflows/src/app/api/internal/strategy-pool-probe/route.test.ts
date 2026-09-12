// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  loadConfig: vi.fn(),
  createDatabase: vi.fn(),
  close: vi.fn(),
  estimate: vi.fn(),
  createProvider: vi.fn(),
}));
vi.mock("@provena/config/workflows", () => ({
  loadWorkflowsConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/application", () => ({
  estimateStrategyPoolSize: mocks.estimate,
}));
vi.mock("@provena/integrations/crust", () => ({
  createCrustStrategyPoolProbe: mocks.createProvider,
}));
import { POST } from "./route";
const id = (n: number) =>
  `a5160000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const input = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  strategyVersionId: id(4),
  correlationId: id(5),
};
const config = {
  a4StrategyPoolProbeEnabled: true,
  a5SourcingSearchEnabled: false,
  crustDataApiKey: "synthetic-key",
  internalServiceToken: "synthetic-internal",
  workerDatabaseUrl: "postgresql://synthetic",
};
function request(
  body: unknown = input,
  authorization = "Bearer synthetic-internal",
) {
  return new Request("http://127.0.0.1/api/internal/strategy-pool-probe", {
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
  mocks.createProvider.mockReturnValue({ probe: vi.fn() });
  mocks.estimate.mockResolvedValue({
    outcome: "estimated",
    totalCount: 4210,
    observedAt: "2026-09-11T12:00:00.000Z",
  });
});
it("authenticates before reading a body or constructing a database/provider", async () => {
  expect(
    (await POST(request({ private: "x".repeat(3000) }, "Bearer wrong"))).status,
  ).toBe(401);
  expect(mocks.createDatabase).not.toHaveBeenCalled();
  expect(mocks.createProvider).not.toHaveBeenCalled();
  expect(mocks.estimate).not.toHaveBeenCalled();
});
it("retains its own exact default-off gate independent of Search", async () => {
  mocks.loadConfig.mockReturnValue({
    ...config,
    a4StrategyPoolProbeEnabled: false,
    a5SourcingSearchEnabled: true,
  });
  expect((await POST(request())).status).toBe(503);
  mocks.loadConfig.mockReturnValue({ ...config, crustDataApiKey: undefined });
  expect((await POST(request())).status).toBe(503);
  expect(mocks.createDatabase).not.toHaveBeenCalled();
  expect(mocks.estimate).not.toHaveBeenCalled();
});
it("rejects client filters, forged fields and oversized input before any request", async () => {
  expect(
    (await POST(request({ ...input, filters: { op: "and", conditions: [] } })))
      .status,
  ).toBe(400);
  expect(
    (await POST(request({ ...input, private: "x".repeat(3000) }))).status,
  ).toBe(503);
  expect(mocks.estimate).not.toHaveBeenCalled();
});
it("uses the worker runtime and returns only the bounded estimate", async () => {
  const response = await POST(request());
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    outcome: "estimated",
    totalCount: 4210,
    observedAt: "2026-09-11T12:00:00.000Z",
  });
  expect(mocks.createDatabase).toHaveBeenCalledWith(config.workerDatabaseUrl, {
    runtime: "worker",
  });
  expect(mocks.createProvider).toHaveBeenCalledWith({
    apiKey: "synthetic-key",
    fetchApi: fetch,
  });
  expect(mocks.estimate).toHaveBeenCalledWith(
    input,
    expect.objectContaining({ newClaimToken: expect.anything() }),
  );
  expect(typeof mocks.estimate.mock.calls[0]?.[1].newClaimToken).toBe(
    "function",
  );
  expect(mocks.close).toHaveBeenCalledTimes(1);
});
it("a private failure closes the handle and never escapes into the response", async () => {
  mocks.estimate.mockRejectedValue(new Error("PRIVATE_PROVIDER_ERROR"));
  const response = await POST(request());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    outcome: "unavailable",
    totalCount: null,
    observedAt: null,
    routes: [],
  });
  expect(mocks.close).toHaveBeenCalledTimes(1);
});
