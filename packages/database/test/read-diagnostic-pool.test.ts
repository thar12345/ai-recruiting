import { describe, expect, it, vi } from "vitest";
import { DiagnosedReadError } from "@provena/application";
import type { PoolClient } from "pg";

import { ReadDiagnosticPool } from "../src/read-diagnostic-pool.ts";

const config = {
  connectionString:
    "postgresql://provena_web_login:test-only@127.0.0.1:54322/postgres",
};

function poolWithCheckout(
  checkout: () => Promise<PoolClient> = async () => ({}) as PoolClient,
) {
  const pool = new ReadDiagnosticPool(config);
  const connect = vi
    .spyOn(Object.getPrototypeOf(ReadDiagnosticPool.prototype), "connect")
    .mockImplementation(checkout);
  return { connect, pool };
}

describe("read diagnostic pool", () => {
  it("reports each query's checkout to that query's own reporter", async () => {
    const { connect, pool } = poolWithCheckout();
    const first = vi.fn();
    const second = vi.fn();

    await Promise.all([
      pool.withOperation("first_read", first, () => pool.connect()),
      pool.withOperation("second_read", second, () => pool.connect()),
    ]);

    for (const report of [first, second]) {
      expect(report).toHaveBeenCalledOnce();
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({
          operation: "database_connection",
          stage: "acquisition",
          outcome: "success",
        }),
      );
    }
    connect.mockRestore();
    await pool.end();
  });

  it("passes the checkout through without a reporter or an operation", async () => {
    const checkedOut = {} as PoolClient;
    const { connect, pool } = poolWithCheckout(async () => checkedOut);

    await expect(
      pool.withOperation("silent_read", undefined, () => pool.connect()),
    ).resolves.toBe(checkedOut);
    await expect(pool.connect()).resolves.toBe(checkedOut);

    expect(connect).toHaveBeenCalledTimes(2);
    connect.mockRestore();
    await pool.end();
  });

  it("reports a failed checkout under the operation name and rethrows it", async () => {
    const { connect, pool } = poolWithCheckout(async () => {
      throw new Error("connection refused");
    });
    const report = vi.fn();

    await expect(
      pool.withOperation("approve_candidate", report, () => pool.connect()),
    ).rejects.toBeInstanceOf(DiagnosedReadError);

    expect(report).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "approve_candidate",
        stage: "acquisition",
        outcome: "failure",
      }),
    );
    connect.mockRestore();
    await pool.end();
  });

  it("rethrows a failed checkout unchanged outside an operation", async () => {
    const { connect, pool } = poolWithCheckout(async () => {
      throw new Error("connection refused");
    });

    await expect(pool.connect()).rejects.toThrow("connection refused");
    connect.mockRestore();
    await pool.end();
  });

  it("reports the callback form of checkout to the query's reporter", async () => {
    const pool = new ReadDiagnosticPool(config);
    const checkedOut = {} as PoolClient;
    const release = vi.fn();
    const connect = vi
      .spyOn(Object.getPrototypeOf(ReadDiagnosticPool.prototype), "connect")
      .mockImplementation(((callback: (...args: unknown[]) => void) =>
        callback(undefined, checkedOut, release)) as never);
    const report = vi.fn();
    const callback = vi.fn();

    pool.withOperation("callback_read", report, async () => {
      pool.connect(callback);
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(callback).toHaveBeenCalledWith(undefined, checkedOut, release);
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "database_connection",
        outcome: "success",
      }),
    );
    connect.mockRestore();
    await pool.end();
  });
});
