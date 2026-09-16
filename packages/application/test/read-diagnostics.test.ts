import { describe, expect, it, vi } from "vitest";
import {
  classifyReadFailure,
  diagnoseReadFailure,
  observeRead,
  type ReadDiagnostic,
} from "../src/read-diagnostics.js";

const sentinel = "PRIVATE_PROFILE_CONTACT_STRATEGY_CREDENTIAL_SQL_SENTINEL";
describe("content-free read diagnostics", () => {
  it.each([
    [{ code: "57014", message: sentinel }, "query_cancellation", "57014"],
    [
      {
        code: "57014",
        message: "canceling statement due to statement timeout",
      },
      "statement_timeout",
      "57014",
    ],
    [
      { code: "ECONNREFUSED", message: sentinel },
      "connection_acquisition",
      "ECONNREFUSED",
    ],
    [{ message: "Query read timeout" }, "read_timeout", "QUERY_READ_TIMEOUT"],
    [{ code: "42501", detail: sentinel }, "permission", "42501"],
    [{ code: sentinel, cause: { message: sentinel } }, "unexpected", undefined],
    [
      {
        code: "P2010",
        meta: {
          driverAdapterError: {
            cause: {
              originalCode: "57014",
              originalMessage: "canceling statement due to statement timeout",
              detail: sentinel,
            },
          },
        },
      },
      "statement_timeout",
      "57014",
    ],
  ])("retains only the closed category/code", (error, category, code) => {
    const classified = classifyReadFailure(error);
    expect(classified).toEqual({
      category,
      ...(code === undefined ? {} : { code }),
    });
    expect(JSON.stringify(classified)).not.toContain(sentinel);
  });
  it("reports once before the same safe error crosses subsequent boundaries", async () => {
    const records: ReadDiagnostic[] = [];
    let caught: unknown;
    try {
      await observeRead(
        (record) => records.push(record),
        "load_sourcing_run_results_page",
        "sql",
        () => Promise.reject({ code: "57014", message: sentinel }),
      );
    } catch (error) {
      caught = error;
    }
    diagnoseReadFailure(
      caught,
      (record) => records.push(record),
      "results",
      "loader",
      performance.now(),
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      category: "query_cancellation",
      stage: "sql",
      outcome: "failure",
    });
    expect(JSON.stringify({ records, caught })).not.toContain(sentinel);
  });
  it("distinguishes intentional cancellation without a failure diagnostic", async () => {
    const report = vi.fn();
    await expect(
      observeRead(report, "results", "loader", () =>
        Promise.reject({ name: "AbortError", message: sentinel }),
      ),
    ).rejects.toThrow("The protected read is unavailable.");
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "cancelled" }),
    );
    expect(JSON.stringify(report.mock.calls)).not.toContain(sentinel);
  });
  it("retains only allowlisted configuration path names", () => {
    expect(
      classifyReadFailure({
        name: "ConfigValidationError",
        issues: [
          { path: "LOG_LEVEL", message: sentinel },
          { path: sentinel, message: sentinel },
        ],
      }),
    ).toEqual({
      category: "unexpected",
      code: "CONFIGURATION_INVALID",
      schemaPaths: ["LOG_LEVEL"],
    });
  });
  it("does not let a broken reporter alter successful or failed reads", async () => {
    const report = vi.fn(() => {
      throw new Error(sentinel);
    });
    await expect(
      observeRead(report, "results", "sql", () => Promise.resolve(42)),
    ).resolves.toBe(42);
    await expect(
      observeRead(report, "results", "sql", () =>
        Promise.reject({ code: "42501", message: sentinel }),
      ),
    ).rejects.toThrow("The protected read is unavailable.");
  });
});
