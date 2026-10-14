import { describe, expect, it } from "vitest";
import {
  createDatabasePoolConfig,
  RuntimeDatabaseError,
} from "../src/client.ts";

const url =
  "postgresql://provena_web_login:synthetic@127.0.0.1:55922/postgres?sslmode=disable";
describe("Slack synchronous database profile", () => {
  it("bounds connection, locks, statements and transactions on the server", () => {
    expect(
      createDatabasePoolConfig(url, "web", "slack-interaction"),
    ).toMatchObject({
      application_name: "provena_web_slack_interaction",
      max: 1,
      connectionTimeoutMillis: 500,
      lock_timeout: 500,
      statement_timeout: 1_000,
      query_timeout: 1_250,
      idle_in_transaction_session_timeout: 1_000,
      options: "-c transaction_timeout=1500",
    });
  });
  it.each(["worker", "worker-readiness", "web-readiness"] as const)(
    "refuses the profile on %s",
    (runtime) => {
      expect(() =>
        createDatabasePoolConfig(url, runtime, "slack-interaction"),
      ).toThrow(RuntimeDatabaseError);
    },
  );
  it("preserves ordinary web and worker execution bounds", () => {
    expect(createDatabasePoolConfig(url, "web")).toMatchObject({
      statement_timeout: 10_000,
      max: 10,
    });
    expect(createDatabasePoolConfig(url, "worker")).toMatchObject({
      statement_timeout: 60_000,
      max: 5,
    });
    expect(createDatabasePoolConfig(url, "web")).not.toHaveProperty("options");
  });
});
