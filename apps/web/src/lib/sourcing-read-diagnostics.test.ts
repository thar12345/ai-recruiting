// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  headers: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@/observability", () => ({
  webLogger: { error: mocks.error, info: mocks.info },
  sourcingReadSuccessSampleRate: 1,
}));
import { sourcingReadReporter } from "./sourcing-read-diagnostics";
beforeEach(() => {
  vi.clearAllMocks();
  mocks.headers.mockResolvedValue(
    new Headers({
      "x-request-id": "10000000-0000-4000-8000-000000000001",
      "x-correlation-id": "10000000-0000-4000-8000-000000000002",
    }),
  );
});
describe("Sourcing backend joins", () => {
  it("joins safe stage evidence with the request and hidden loader reference", async () => {
    const reporter = await sourcingReadReporter(
      "10000000-0000-4000-8000-000000000003",
    );
    reporter?.({
      operation: "load_sourcing_run_results_page",
      stage: "mapping",
      category: "schema_validation",
      outcome: "failure",
      elapsedMs: 3,
    });
    expect(mocks.error).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        request_id: "10000000-0000-4000-8000-000000000001",
        correlation_id: "10000000-0000-4000-8000-000000000002",
        loader_correlation_id: "10000000-0000-4000-8000-000000000003",
        stage: "mapping",
        category: "schema_validation",
      }),
      "sourcing_read",
    );
  });
  it("makes unavailable telemetry request context optional", async () => {
    mocks.headers.mockRejectedValue(new Error("PRIVATE_SENTINEL"));
    await expect(sourcingReadReporter()).resolves.toBeUndefined();
    expect(mocks.error).not.toHaveBeenCalled();
  });
});

it("keeps intentional cancellations silent in backend logs", async () => {
  const reporter = await sourcingReadReporter();
  reporter?.({
    operation: "results",
    stage: "loader",
    elapsedMs: 2,
    outcome: "cancelled",
  });
  expect(mocks.error).not.toHaveBeenCalled();
  expect(mocks.info).not.toHaveBeenCalled();
});
