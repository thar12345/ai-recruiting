import { describe, expect, it } from "vitest";

import { parseWorkflowsEnv } from "../src/internal/runtime-env.js";
import {
  hostedWorkflowsEnv,
  localWorkflowsEnv,
  omitEnvironmentKey,
} from "./fixtures.js";

const workflowsConfigKeys = [
  "appEnv",
  "appOrigin",
  "appVersion",
  "healthcheckToken",
  "inngestDev",
  "inngestEventKey",
  "inngestSigningKey",
  "inngestSigningKeyFallback",
  "logLevel",
  "otelExporterOtlpTracesEndpoint",
  "otelExporterOtlpHeaders",
  "otelServiceName",
  "openAiApiKey",
  "sentryDsn",
  "workerDatabaseUrl",
].sort();

describe("workflows environment", () => {
  it("returns the exact frozen workflows configuration", () => {
    const config = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      PATH: "/usr/bin",
    });

    expect(Object.keys(config).sort()).toEqual(workflowsConfigKeys);
    expect(config).toMatchObject({
      appEnv: "staging",
      appOrigin: "https://staging.provena.example",
      appVersion: "0123456789abcdef0123456789abcdef01234567",
      inngestDev: false,
      inngestSigningKeyFallback: "test-only-inngest-fallback-key",
      logLevel: "info",
      otelServiceName: "provena-workflows",
      openAiApiKey: "test-only-openai-key",
      workerDatabaseUrl: hostedWorkflowsEnv.WORKER_DATABASE_URL,
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it("allows the optional signing-key fallback to be absent", () => {
    const config = parseWorkflowsEnv(
      omitEnvironmentKey(hostedWorkflowsEnv, "INNGEST_SIGNING_KEY_FALLBACK"),
    );

    expect(config.inngestSigningKeyFallback).toBeUndefined();
  });

  it("allows Role Brain extraction to be disabled without a key", () => {
    const config = parseWorkflowsEnv(
      omitEnvironmentKey(hostedWorkflowsEnv, "OPENAI_API_KEY"),
    );
    expect(config.openAiApiKey).toBeUndefined();
  });

  it("allows telemetry to be absent locally", () => {
    const config = parseWorkflowsEnv(
      omitEnvironmentKey(
        omitEnvironmentKey(
          omitEnvironmentKey(localWorkflowsEnv, "SENTRY_DSN"),
          "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
        ),
        "OTEL_EXPORTER_OTLP_HEADERS",
      ),
    );

    expect(config.sentryDsn).toBeUndefined();
    expect(config.otelExporterOtlpTracesEndpoint).toBeUndefined();
    expect(config.otelExporterOtlpHeaders).toBeUndefined();
  });

  it("parses exact local Inngest development settings", () => {
    const config = parseWorkflowsEnv(localWorkflowsEnv);

    expect(config.inngestDev).toBe(true);
    expect(config.inngestBaseUrl).toBe("http://127.0.0.1:8288");
  });

  it.each([
    "APP_ENV",
    "APP_ORIGIN",
    "APP_VERSION",
    "HEALTHCHECK_TOKEN",
    "INNGEST_EVENT_KEY",
    "INNGEST_SIGNING_KEY",
    "LOG_LEVEL",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "OTEL_SERVICE_NAME",
    "SENTRY_DSN",
    "WORKER_DATABASE_URL",
  ])("requires %s", (key) => {
    expect(() =>
      parseWorkflowsEnv(omitEnvironmentKey(hostedWorkflowsEnv, key)),
    ).toThrow();
  });

  it("requires the OTel endpoint and headers together when configured", () => {
    expect(() =>
      parseWorkflowsEnv(
        omitEnvironmentKey(hostedWorkflowsEnv, "OTEL_EXPORTER_OTLP_HEADERS"),
      ),
    ).toThrow(/OTEL_EXPORTER_OTLP_TRACES_ENDPOINT/);
  });

  it("requires the workflows OTel service identity", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        OTEL_SERVICE_NAME: "provena-web",
      }),
    ).toThrow();
  });

  it.each([
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
    "postgresql://provena_worker_login:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
    "postgresql://provena_worker_login_green.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
    "postgresql://provena_worker_login_green.abcdefghijklmnopqrst:test-only@127.0.0.1:6543/postgres?sslmode=require",
    "postgresql://provena_worker_login_green.abcdefghijklmnopqrst:fake%2Dlocal%2Donly@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
    "postgresql://provena_worker_login_green.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require&ssl=false",
    "postgresql://provena_worker_login_green.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require&sslmode=disable",
  ])(
    "rejects an invalid hosted worker database URL: %s",
    (workerDatabaseUrl) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          WORKER_DATABASE_URL: workerDatabaseUrl,
        }),
      ).toThrow();
    },
  );

  it.each([
    "postgresql://provena_web_login:test-only@127.0.0.1:54322/postgres",
    "postgresql://provena_worker_login:test-only@db.example.invalid:5432/postgres",
    "postgresql://provena_worker_login_green:test-only@127.0.0.1:54322/postgres",
    "postgresql://provena_worker_login.evil:test-only@127.0.0.1:54322/postgres",
  ])(
    "rejects an invalid local worker database URL: %s",
    (workerDatabaseUrl) => {
      expect(() =>
        parseWorkflowsEnv({
          ...localWorkflowsEnv,
          WORKER_DATABASE_URL: workerDatabaseUrl,
        }),
      ).toThrow();
    },
  );

  it("rejects hosted debug logging and non-SHA versions", () => {
    expect(() =>
      parseWorkflowsEnv({ ...hostedWorkflowsEnv, LOG_LEVEL: "debug" }),
    ).toThrow();
    expect(() =>
      parseWorkflowsEnv({ ...hostedWorkflowsEnv, APP_VERSION: "main" }),
    ).toThrow();
  });

  it("requires a long readiness token when hosted", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        HEALTHCHECK_TOKEN: "short-hosted-token",
      }),
    ).toThrow(/HEALTHCHECK_TOKEN/);
  });

  it("rejects non-loopback local origins and telemetry endpoints", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...localWorkflowsEnv,
        APP_ORIGIN: "http://web.example.invalid",
      }),
    ).toThrow();
    expect(() =>
      parseWorkflowsEnv({
        ...localWorkflowsEnv,
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT:
          "http://otel.example.invalid/v1/traces",
      }),
    ).toThrow();
    expect(() =>
      parseWorkflowsEnv({
        ...localWorkflowsEnv,
        SENTRY_DSN: "not-a-url",
      }),
    ).toThrow(/SENTRY_DSN/);
  });

  it("rejects hosted loopback telemetry endpoints", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://127.0.0.2/v1/traces",
      }),
    ).toThrow(/OTEL_EXPORTER_OTLP_TRACES_ENDPOINT/);
  });
});
