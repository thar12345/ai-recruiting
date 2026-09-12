// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  require: vi.fn(),
  request: vi.fn(),
  random: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("node:crypto", () => ({ randomUUID: mocks.random }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.require,
}));
vi.mock("@/lib/workflows/strategy-pool-probe-client", () => ({
  requestStrategyPoolProbe: mocks.request,
}));
import { estimateStrategyPoolSizeAction } from "./strategy-pool-probe-actions";
const id = (n: number) =>
  `a5160000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function form() {
  const value = new FormData();
  value.set("roleId", id(3));
  value.set("strategyVersionId", id(4));
  value.set("actorMemberId", id(99));
  value.set("filters", '{"op":"or","conditions":[]}');
  return value;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.require.mockResolvedValue({ id: id(1), authUserId: id(2) });
  mocks.random.mockReturnValue(id(5));
  mocks.request.mockResolvedValue({
    outcome: "estimated",
    totalCount: 12,
    observedAt: "2026-09-11T12:00:00.000Z",
  });
});
it("derives the Member pair and sends identifiers only after authentication", async () => {
  expect(await estimateStrategyPoolSizeAction(null, form())).toEqual({
    outcome: "estimated",
    totalCount: 12,
    observedAt: "2026-09-11T12:00:00.000Z",
  });
  expect(mocks.request).toHaveBeenCalledWith({
    actorMemberId: id(1),
    actorAuthUserId: id(2),
    roleId: id(3),
    strategyVersionId: id(4),
    correlationId: id(5),
  });
});
it("unauthorized and malformed requests make no internal request", async () => {
  mocks.require.mockRejectedValueOnce(new Error("unauthorized"));
  await expect(estimateStrategyPoolSizeAction(null, form())).rejects.toThrow(
    "unauthorized",
  );
  expect(mocks.request).not.toHaveBeenCalled();
  const invalid = form();
  invalid.set("strategyVersionId", "invalid");
  expect(await estimateStrategyPoolSizeAction(null, invalid)).toEqual({
    outcome: "unavailable",
    totalCount: null,
    observedAt: null,
    routes: [],
  });
  expect(mocks.request).not.toHaveBeenCalled();
});
