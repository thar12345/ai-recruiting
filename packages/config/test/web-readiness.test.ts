import { describe, expect, it } from "vitest";

import { parseWebReadinessEnv } from "../src/internal/web-readiness-env.js";
import {
  hostedWebEnv,
  localWebEnv,
  omitEnvironmentKey,
  renderThrownValue,
} from "./fixtures.js";

const readinessConfigKeys = [
  "appEnv",
  "appVersion",
  "databaseUrl",
  "healthcheckToken",
  "sendingReleaseEnabled",
  "slackClientApprovalEnabled",
].sort();

describe("web readiness environment", () => {
  it("returns the exact frozen readiness configuration", () => {
    const config = parseWebReadinessEnv({
      ...hostedWebEnv,
      UNRELATED_VALUE: "ignored",
    });

    expect(Object.keys(config).sort()).toEqual(readinessConfigKeys);
    expect(config).toEqual({
      appEnv: "staging",
      appVersion: hostedWebEnv.APP_VERSION,
      databaseUrl: hostedWebEnv.DATABASE_URL,
      healthcheckToken: hostedWebEnv.HEALTHCHECK_TOKEN,
      sendingReleaseEnabled: false,
      slackClientApprovalEnabled: false,
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it.each([
    "APP_ENV",
    "APP_VERSION",
    "DATABASE_URL",
    "HEALTHCHECK_TOKEN",
    "NEXT_PUBLIC_SENTRY_DSN",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "SENTRY_DSN",
  ])("requires %s", (key) => {
    expect(() =>
      parseWebReadinessEnv(omitEnvironmentKey(hostedWebEnv, key)),
    ).toThrow();
  });

  it("accepts the local web runtime projection", () => {
    const environment = omitEnvironmentKey(
      omitEnvironmentKey(
        omitEnvironmentKey(
          omitEnvironmentKey(localWebEnv, "NEXT_PUBLIC_SENTRY_DSN"),
          "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
        ),
        "OTEL_EXPORTER_OTLP_HEADERS",
      ),
      "SENTRY_DSN",
    );

    expect(parseWebReadinessEnv(environment)).toMatchObject({
      appEnv: "local",
      appVersion: "local",
      databaseUrl: localWebEnv.DATABASE_URL,
    });
  });

  it("enables sending release only for the exact value 1", () => {
    expect(
      parseWebReadinessEnv({
        ...hostedWebEnv,
        SENDING_RELEASE_ENABLED: "1",
      }).sendingReleaseEnabled,
    ).toBe(true);

    expect(
      parseWebReadinessEnv({
        ...hostedWebEnv,
        SENDING_RELEASE_ENABLED: "",
      }).sendingReleaseEnabled,
    ).toBe(false);

    for (const value of ["0", "true", "TRUE", " 1 "]) {
      expect(() =>
        parseWebReadinessEnv({
          ...hostedWebEnv,
          SENDING_RELEASE_ENABLED: value,
        }),
      ).toThrow(/SENDING_RELEASE_ENABLED/);
    }
  });

  it("enables Slack client approval only for the exact value 1", () => {
    expect(
      parseWebReadinessEnv({
        ...hostedWebEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "1",
      }).slackClientApprovalEnabled,
    ).toBe(true);

    expect(
      parseWebReadinessEnv({
        ...hostedWebEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "",
      }).slackClientApprovalEnabled,
    ).toBe(false);

    for (const value of ["0", "true", "TRUE", " 1 "]) {
      expect(() =>
        parseWebReadinessEnv({
          ...hostedWebEnv,
          SLACK_CLIENT_APPROVAL_ENABLED: value,
        }),
      ).toThrow(/SLACK_CLIENT_APPROVAL_ENABLED/);
    }
  });

  it("enforces the hosted version, web database, and token contracts", () => {
    expect(() =>
      parseWebReadinessEnv({ ...hostedWebEnv, APP_VERSION: "main" }),
    ).toThrow(/APP_VERSION/);
    expect(() =>
      parseWebReadinessEnv({
        ...hostedWebEnv,
        DATABASE_URL:
          "postgresql://provena_worker_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
      }),
    ).toThrow(/DATABASE_URL/);
    expect(() =>
      parseWebReadinessEnv({
        ...hostedWebEnv,
        HEALTHCHECK_TOKEN: "fake-local-only",
      }),
    ).toThrow(/HEALTHCHECK_TOKEN/);
    expect(() =>
      parseWebReadinessEnv({
        ...hostedWebEnv,
        HEALTHCHECK_TOKEN: "short-hosted-token",
      }),
    ).toThrow(/HEALTHCHECK_TOKEN/);
  });

  it("does not include runtime secret values in validation errors", () => {
    const databaseUrl =
      "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:database-secret@localhost:6543/postgres?sslmode=require";
    const healthcheckToken = "healthcheck-secret";

    const rendered = renderThrownValue(() =>
      parseWebReadinessEnv({
        ...hostedWebEnv,
        DATABASE_URL: databaseUrl,
        HEALTHCHECK_TOKEN: healthcheckToken,
      }),
    );

    expect(rendered).not.toContain("database-secret");
    expect(rendered).not.toContain(healthcheckToken);
  });
});
