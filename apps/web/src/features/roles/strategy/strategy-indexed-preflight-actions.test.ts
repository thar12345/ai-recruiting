// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  require: vi.fn(),
  request: vi.fn(),
  revalidate: vi.fn(),
  random: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("node:crypto", () => ({ randomUUID: mocks.random }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.require,
}));
vi.mock("@/lib/workflows/strategy-preflight-client", () => ({
  requestStrategyIndexedPreflight: mocks.request,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
import { checkStrategyIndexedValuesAction } from "./strategy-indexed-preflight-actions";
const id = (n: number) =>
  `a5150000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function form() {
  const value = new FormData();
  value.set("roleId", id(3));
  value.set("strategyVersionId", id(4));
  value.set("actorMemberId", id(99));
  value.set("requestedValue", "PRIVATE_FORGED_LITERAL");
  return value;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.require.mockResolvedValue({ id: id(1), authUserId: id(2) });
  mocks.random.mockReturnValue(id(5));
  mocks.request.mockResolvedValue({
    outcome: "complete",
    checkedCount: 1,
    remainingCount: 0,
    retryAfterSeconds: null,
  });
});
it("derives the Member pair and sends identifiers only after authentication", async () => {
  expect(await checkStrategyIndexedValuesAction(null, form())).toEqual({
    outcome: "complete",
    checkedCount: 1,
    remainingCount: 0,
    retryAfterSeconds: null,
  });
  expect(mocks.request).toHaveBeenCalledWith({
    actorMemberId: id(1),
    actorAuthUserId: id(2),
    roleId: id(3),
    strategyVersionId: id(4),
    correlationId: id(5),
  });
  expect(mocks.revalidate).toHaveBeenCalledWith(`/roles/${id(3)}/sourcing`);
});
it("returns cooldown progress and refreshes readiness so the next action continues", async () => {
  mocks.request.mockResolvedValue({
    outcome: "waiting",
    checkedCount: 3,
    remainingCount: 2,
    retryAfterSeconds: 60,
  });
  expect(await checkStrategyIndexedValuesAction(null, form())).toEqual({
    outcome: "waiting",
    checkedCount: 3,
    remainingCount: 2,
    retryAfterSeconds: 60,
  });
  expect(mocks.revalidate).toHaveBeenCalledWith(`/roles/${id(3)}/sourcing`);
});
it("unauthorized and malformed requests make no internal request", async () => {
  mocks.require.mockRejectedValueOnce(new Error("unauthorized"));
  await expect(checkStrategyIndexedValuesAction(null, form())).rejects.toThrow(
    "unauthorized",
  );
  expect(mocks.request).not.toHaveBeenCalled();
  const invalid = form();
  invalid.set("roleId", "invalid");
  expect(await checkStrategyIndexedValuesAction(null, invalid)).toEqual({
    outcome: "unavailable",
    checkedCount: 0,
    remainingCount: null,
    retryAfterSeconds: null,
  });
  expect(mocks.request).not.toHaveBeenCalled();
});
