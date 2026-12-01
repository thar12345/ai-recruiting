import { describe, expect, it } from "vitest";
import {
  createDatabasePoolConfig,
  RuntimeDatabaseError,
} from "../src/client.ts";

const url =
  "postgresql://provena_worker_login:synthetic@127.0.0.1:55922/postgres?sslmode=disable";

describe("connector request database profile", () => {
  it("bounds connection, locks, statements and transactions well inside a request", () => {
    expect(createDatabasePoolConfig(url, "worker", "mcp-call")).toMatchObject({
      application_name: "provena_workflows_mcp",
      max: 1,
      connectionTimeoutMillis: 5_000,
      lock_timeout: 2_000,
      statement_timeout: 5_000,
      query_timeout: 5_500,
      idle_in_transaction_session_timeout: 5_000,
    });
  });
  it.each(["web", "web-readiness", "worker-readiness"] as const)(
    "refuses the profile on %s",
    (runtime) => {
      expect(() => createDatabasePoolConfig(url, runtime, "mcp-call")).toThrow(
        RuntimeDatabaseError,
      );
    },
  );
  it("leaves the ordinary worker bounds alone", () => {
    expect(createDatabasePoolConfig(url, "worker")).toMatchObject({
      statement_timeout: 60_000,
      max: 5,
    });
    expect(createDatabasePoolConfig(url, "worker")).not.toHaveProperty(
      "lock_timeout",
    );
  });
});
