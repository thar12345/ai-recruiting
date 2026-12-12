import { describe, expect, it } from "vitest";

import { parseWebServerEnv } from "../src/internal/runtime-env.js";
import {
  hostedWebEnv,
  localWebEnv,
  omitEnvironmentKey,
  renderThrownValue,
} from "./fixtures.js";

const webServerConfigKeys = [
  "heyReachConnectionEnabled",
  "heyReachManualReplyEnabled",
  "appEnv",
  "appOrigin",
  "appVersion",
  "browserSentryDsn",
  "databaseUrl",
  "exaSearchAvailable",
  "healthcheckToken",
  "inngestDev",
  "inngestEventKey",
  "internalServiceToken",
  "logLevel",
  "otelExporterOtlpTracesEndpoint",
  "otelExporterOtlpHeaders",
  "otelServiceName",
  "sentryDsn",
  "sendingReleaseEnabled",
  "slackClientApprovalEnabled",
  "supabasePublishableKey",
  "supabaseUrl",
  "triageClassifierEnabled",
  "triageInboxEnabled",
  "triageReplySendEnabled",
  "autonomousSourcingRolePersonasEnabled",
  "workflowsInternalBaseUrl",
  "workflowsOrigin",
].sort();

describe("web server environment", () => {
  it("returns the exact frozen web-server configuration", () => {
    const config = parseWebServerEnv({ ...hostedWebEnv, PATH: "/usr/bin" });

    expect(Object.keys(config).sort()).toEqual(webServerConfigKeys);
    expect(config).toMatchObject({
      appEnv: "staging",
      appOrigin: "https://staging.provena.example",
      appVersion: "0123456789abcdef0123456789abcdef01234567",
      browserSentryDsn: "https://public@example.invalid/1",
      databaseUrl: hostedWebEnv.DATABASE_URL,
      exaSearchAvailable: false,
      inngestDev: false,
      logLevel: "info",
      otelServiceName: "provena-web",
      sendingReleaseEnabled: false,
      slackClientApprovalEnabled: false,
      supabasePublishableKey: "sb_publishable_0123456789abcdefghijklmnop",
      supabaseUrl: "https://staging-project.supabase.co",
      triageClassifierEnabled: false,
      triageInboxEnabled: false,
      triageReplySendEnabled: false,
      autonomousSourcingRolePersonasEnabled: false,
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
      workflowsOrigin: "https://workflows-staging.provena.example",
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it("reads the optional OpenAI key for the agent chat turn", () => {
    const config = parseWebServerEnv({
      ...hostedWebEnv,
      OPENAI_API_KEY: "test-only-openai-key",
    });
    expect(config.openAiApiKey).toBe("test-only-openai-key");
    expect(Object.keys(parseWebServerEnv(hostedWebEnv))).not.toContain(
      "openAiApiKey",
    );
    expect(
      Object.keys(parseWebServerEnv({ ...hostedWebEnv, OPENAI_API_KEY: "" })),
    ).not.toContain("openAiApiKey");
  });

  it("reads the Google Calendar key and OAuth pair, and refuses half a pair", () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    const unset = parseWebServerEnv(hostedWebEnv);
    expect(unset.googleCalendarTokenEncryptionKey).toBeUndefined();
    expect(unset.googleCalendarOAuth).toBeUndefined();
    const configured = parseWebServerEnv({
      ...hostedWebEnv,
      GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: key,
      GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "client",
      GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "secret",
    });
    expect(configured.googleCalendarTokenEncryptionKey).toBe(key);
    expect(configured.googleCalendarOAuth).toEqual({
      clientId: "client",
      clientSecret: "secret",
    });
    const halfSet = renderThrownValue(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: key,
        GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "secret-not-echoed",
      }),
    );
    expect(halfSet).toMatch(/GOOGLE_CALENDAR_OAUTH_CLIENT_ID/u);
    expect(halfSet).not.toContain("secret-not-echoed");
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "client",
        GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "secret",
      }),
    ).toThrow(/GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY/u);
  });

  it("rejects a placeholder OpenAI key on hosted web without echoing it", () => {
    const thrown = renderThrownValue(() =>
      parseWebServerEnv({ ...hostedWebEnv, OPENAI_API_KEY: "fake-local-only" }),
    );
    expect(thrown).toMatch(/OPENAI_API_KEY/u);
    expect(thrown).not.toContain("fake-local-only");
    expect(() =>
      parseWebServerEnv({ ...localWebEnv, OPENAI_API_KEY: "fake-local-only" }),
    ).not.toThrow();
  });

  it("reads the Calendly key and OAuth pair, and refuses half a pair or a malformed key", () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    const unset = parseWebServerEnv(hostedWebEnv);
    expect(unset.calendlyTokenEncryptionKey).toBeUndefined();
    expect(unset.calendlyOAuth).toBeUndefined();
    const configured = parseWebServerEnv({
      ...hostedWebEnv,
      CALENDLY_TOKEN_ENCRYPTION_KEY: key,
      CALENDLY_OAUTH_CLIENT_ID: "client",
      CALENDLY_OAUTH_CLIENT_SECRET: "secret",
    });
    expect(configured.calendlyTokenEncryptionKey).toBe(key);
    expect(configured.calendlyOAuth).toEqual({
      clientId: "client",
      clientSecret: "secret",
    });
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        CALENDLY_TOKEN_ENCRYPTION_KEY: "c2hvcnQ=",
      }),
    ).toThrow(/CALENDLY_TOKEN_ENCRYPTION_KEY/u);
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        CALENDLY_TOKEN_ENCRYPTION_KEY: key,
        CALENDLY_OAUTH_CLIENT_SECRET: "secret",
      }),
    ).toThrow(/CALENDLY_OAUTH_CLIENT_ID/u);
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        CALENDLY_OAUTH_CLIENT_ID: "client",
        CALENDLY_OAUTH_CLIENT_SECRET: "secret",
      }),
    ).toThrow(/CALENDLY_TOKEN_ENCRYPTION_KEY/u);
  });

  it("parses exact local Inngest development settings", () => {
    const config = parseWebServerEnv(localWebEnv);

    expect(config.inngestDev).toBe(true);
    expect(config.inngestBaseUrl).toBe("http://127.0.0.1:8288");
  });

  it("enables browser campaign controls only for the exact release value", () => {
    expect(
      parseWebServerEnv({
        ...hostedWebEnv,
        SENDING_RELEASE_ENABLED: "1",
      }).sendingReleaseEnabled,
    ).toBe(true);
    expect(parseWebServerEnv(hostedWebEnv).sendingReleaseEnabled).toBe(false);
    expect(
      parseWebServerEnv({
        ...hostedWebEnv,
        SENDING_RELEASE_ENABLED: "",
      }).sendingReleaseEnabled,
    ).toBe(false);
  });

  it.each(["0", "true", "TRUE", " 1", "1 "])(
    "rejects non-exact campaign-control gate %s",
    (value) => {
      expect(() =>
        parseWebServerEnv({
          ...hostedWebEnv,
          SENDING_RELEASE_ENABLED: value,
        }),
      ).toThrow(/SENDING_RELEASE_ENABLED/u);
    },
  );

  it.each([
    ["EXA_SEARCH_AVAILABLE", "exaSearchAvailable"],
    ["TRIAGE_INBOX_ENABLED", "triageInboxEnabled"],
    ["TRIAGE_CLASSIFIER_ENABLED", "triageClassifierEnabled"],
    ["TRIAGE_REPLY_SEND_ENABLED", "triageReplySendEnabled"],
    [
      "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
      "autonomousSourcingRolePersonasEnabled",
    ],
  ] as const)("opens %s only for the exact value 1", (name, field) => {
    expect(parseWebServerEnv({ ...hostedWebEnv, [name]: "1" })[field]).toBe(
      true,
    );
    expect(parseWebServerEnv(hostedWebEnv)[field]).toBe(false);
    expect(parseWebServerEnv({ ...hostedWebEnv, [name]: "" })[field]).toBe(
      false,
    );
  });

  it("opens the Slack client-approval gate only for the exact value 1 with both secrets", () => {
    const enabled = parseWebServerEnv({
      ...hostedWebEnv,
      SLACK_CLIENT_APPROVAL_ENABLED: "1",
      SLACK_SIGNING_SECRET: "test-only-slack-signing-secret",
      SLACK_BOT_TOKEN: "test-only-slack-bot-token",
    });

    expect(enabled.slackClientApprovalEnabled).toBe(true);
    expect(enabled.slackSigningSecret).toBe("test-only-slack-signing-secret");
    expect(enabled.slackBotToken).toBe("test-only-slack-bot-token");
    expect(enabled.sendingReleaseEnabled).toBe(false);
    expect(parseWebServerEnv(hostedWebEnv).slackClientApprovalEnabled).toBe(
      false,
    );
    expect(
      parseWebServerEnv({ ...hostedWebEnv, SLACK_CLIENT_APPROVAL_ENABLED: "" })
        .slackClientApprovalEnabled,
    ).toBe(false);
  });

  it.each(["0", "true", "TRUE", " 1", "1 "])(
    "rejects non-exact Slack client-approval gate %j",
    (value) => {
      expect(() =>
        parseWebServerEnv({
          ...hostedWebEnv,
          SLACK_CLIENT_APPROVAL_ENABLED: value,
          SLACK_SIGNING_SECRET: "test-only-slack-signing-secret",
          SLACK_BOT_TOKEN: "test-only-slack-bot-token",
        }),
      ).toThrow(/SLACK_CLIENT_APPROVAL_ENABLED/u);
    },
  );

  it("requires both Slack secrets by name once the gate is on", () => {
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "1",
        SLACK_BOT_TOKEN: "test-only-slack-bot-token",
      }),
    ).toThrow(/SLACK_SIGNING_SECRET/u);
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "1",
        SLACK_SIGNING_SECRET: "test-only-slack-signing-secret",
      }),
    ).toThrow(/SLACK_BOT_TOKEN/u);
    expect(
      renderThrownValue(() =>
        parseWebServerEnv({
          ...hostedWebEnv,
          SLACK_CLIENT_APPROVAL_ENABLED: "1",
        }),
      ),
    ).toMatch(/SLACK_SIGNING_SECRET[\s\S]*SLACK_BOT_TOKEN/u);
  });

  it("keeps Slack secrets optional and absent from the config while the gate is off", () => {
    const config = parseWebServerEnv({
      ...hostedWebEnv,
      SLACK_SIGNING_SECRET: "",
      SLACK_BOT_TOKEN: "test-only-slack-bot-token",
    });

    expect(config.slackClientApprovalEnabled).toBe(false);
    expect(Object.keys(config)).not.toContain("slackSigningSecret");
    expect(config.slackBotToken).toBe("test-only-slack-bot-token");
    expect(Object.keys(parseWebServerEnv(hostedWebEnv))).not.toContain(
      "slackBotToken",
    );
  });

  it.each(["SLACK_SIGNING_SECRET", "SLACK_BOT_TOKEN"])(
    "rejects a hosted placeholder %s without the gate",
    (name) => {
      expect(() =>
        parseWebServerEnv({ ...hostedWebEnv, [name]: "fake-local-only" }),
      ).toThrow(new RegExp(name, "u"));
      expect(() =>
        parseWebServerEnv({ ...localWebEnv, [name]: "fake-local-only" }),
      ).not.toThrow();
    },
  );

  it.each(
    [
      "EXA_SEARCH_AVAILABLE",
      "TRIAGE_INBOX_ENABLED",
      "TRIAGE_CLASSIFIER_ENABLED",
      "TRIAGE_REPLY_SEND_ENABLED",
      "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
    ].flatMap((name) =>
      ["0", "true", "TRUE", " 1", "1 "].map((value) => [name, value] as const),
    ),
  )("rejects non-exact gate %s=%j", (name, value) => {
    expect(() => parseWebServerEnv({ ...hostedWebEnv, [name]: value })).toThrow(
      new RegExp(name, "u"),
    );
  });

  it("allows telemetry to be absent locally", () => {
    const config = parseWebServerEnv(
      omitEnvironmentKey(
        omitEnvironmentKey(
          omitEnvironmentKey(
            omitEnvironmentKey(localWebEnv, "NEXT_PUBLIC_SENTRY_DSN"),
            "SENTRY_DSN",
          ),
          "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
        ),
        "OTEL_EXPORTER_OTLP_HEADERS",
      ),
    );

    expect(config.sentryDsn).toBeUndefined();
    expect(config.otelExporterOtlpTracesEndpoint).toBeUndefined();
    expect(config.otelExporterOtlpHeaders).toBeUndefined();
  });

  it.each([
    "APP_ENV",
    "APP_ORIGIN",
    "APP_VERSION",
    "DATABASE_URL",
    "HEALTHCHECK_TOKEN",
    "INNGEST_EVENT_KEY",
    "INTERNAL_SERVICE_TOKEN",
    "LOG_LEVEL",
    "NEXT_PUBLIC_SENTRY_DSN",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "OTEL_SERVICE_NAME",
    "SENTRY_DSN",
    "WORKFLOWS_INTERNAL_BASE_URL",
    "WORKFLOWS_ORIGIN",
    "NEXT_PUBLIC_APP_ENV",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "NEXT_PUBLIC_SUPABASE_URL",
  ])("requires %s", (key) => {
    expect(() =>
      parseWebServerEnv(omitEnvironmentKey(hostedWebEnv, key)),
    ).toThrow();
  });

  it("requires the OTel endpoint and headers together when configured", () => {
    expect(() =>
      parseWebServerEnv(
        omitEnvironmentKey(hostedWebEnv, "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"),
      ),
    ).toThrow(/OTEL_EXPORTER_OTLP_TRACES_ENDPOINT/);
  });

  it.each(["local", "test"])(
    "requires loopback HTTP origins in %s",
    (appEnv) => {
      expect(() =>
        parseWebServerEnv({
          ...localWebEnv,
          APP_ENV: appEnv,
          NEXT_PUBLIC_APP_ENV: appEnv,
          APP_ORIGIN: "https://local.example",
        }),
      ).toThrow();
    },
  );

  it.each(["local", "test"])(
    "accepts the exact browser-test origins in %s",
    (appEnv) => {
      for (const appOrigin of [
        "http://127.0.0.1:3100",
        "http://127.0.0.1:3101",
        "http://127.0.0.1:3102",
      ]) {
        expect(
          parseWebServerEnv({
            ...localWebEnv,
            APP_ENV: appEnv,
            NEXT_PUBLIC_APP_ENV: appEnv,
            APP_ORIGIN: appOrigin,
          }).appOrigin,
        ).toBe(appOrigin);
      }
    },
  );

  it.each(["local", "test"])(
    "rejects near browser-test origin variants in %s",
    (appEnv) => {
      for (const appOrigin of [
        "http://127.0.0.1:3099",
        "http://127.0.0.1:3103",
        "http://localhost:3101",
        "http://127.0.0.2:3101",
        "https://127.0.0.1:3100",
        "http://127.0.0.1:3100/",
      ]) {
        expect(() =>
          parseWebServerEnv({
            ...localWebEnv,
            APP_ENV: appEnv,
            NEXT_PUBLIC_APP_ENV: appEnv,
            APP_ORIGIN: appOrigin,
          }),
        ).toThrow(/APP_ORIGIN/);
      }
    },
  );

  it.each(["staging", "production"])(
    "requires canonical HTTPS origins in %s",
    (appEnv) => {
      for (const appOrigin of [
        "http://staging.provena.example",
        "https://staging.provena.example/",
        "https://staging.provena.example/.",
        "https://staging.provena.example:443",
        "https://staging.provena.example.",
        "https://staging.provena.example/path",
      ]) {
        expect(() =>
          parseWebServerEnv({
            ...hostedWebEnv,
            APP_ENV: appEnv,
            NEXT_PUBLIC_APP_ENV: appEnv,
            APP_ORIGIN: appOrigin,
          }),
        ).toThrow();
      }
    },
  );

  it("requires a full lowercase Git SHA in hosted environments", () => {
    for (const appVersion of [
      "main",
      "0123456",
      "0123456789ABCDEF0123456789ABCDEF01234567",
    ]) {
      expect(() =>
        parseWebServerEnv({ ...hostedWebEnv, APP_VERSION: appVersion }),
      ).toThrow();
    }
  });

  it("allows a human-readable version marker locally", () => {
    expect(parseWebServerEnv(localWebEnv).appVersion).toBe("local");
  });

  it("requires a long readiness token when hosted", () => {
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        HEALTHCHECK_TOKEN: "short-hosted-token",
      }),
    ).toThrow(/HEALTHCHECK_TOKEN/);
  });

  it("names a missing internal service token", () => {
    expect(() =>
      parseWebServerEnv(
        omitEnvironmentKey(hostedWebEnv, "INTERNAL_SERVICE_TOKEN"),
      ),
    ).toThrow(/INTERNAL_SERVICE_TOKEN/);
  });

  it.each(["fake-local-only", "fake-local-only-internal-token"])(
    "rejects the internal service token placeholder %s when hosted",
    (token) => {
      expect(() =>
        parseWebServerEnv({ ...hostedWebEnv, INTERNAL_SERVICE_TOKEN: token }),
      ).toThrow(/INTERNAL_SERVICE_TOKEN/);
    },
  );

  it("requires a long internal service token when hosted", () => {
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        INTERNAL_SERVICE_TOKEN: "short-hosted-internal-token",
      }),
    ).toThrow(/INTERNAL_SERVICE_TOKEN/);
  });

  it("allows the local internal service token placeholder", () => {
    expect(
      parseWebServerEnv({
        ...localWebEnv,
        INTERNAL_SERVICE_TOKEN: "fake-local-only-internal-token",
      }).internalServiceToken,
    ).toBe("fake-local-only-internal-token");
  });

  it.each([
    "http://workflows-staging.provena.example",
    "https://workflows-staging.provena.example/",
    "https://workflows-staging.provena.example/api",
    "https://127.0.0.1:3001",
    "https://user:secret@workflows-staging.provena.example",
    "not-a-url",
  ])("rejects hosted WORKFLOWS_INTERNAL_BASE_URL %s", (baseUrl) => {
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        WORKFLOWS_INTERNAL_BASE_URL: baseUrl,
      }),
    ).toThrow(/WORKFLOWS_INTERNAL_BASE_URL/);
  });

  it.each([
    "https://127.0.0.1:3001",
    "http://127.0.0.1:3000",
    "http://workflows.example.invalid:3001",
    "http://127.0.0.1:3001/",
  ])("rejects local WORKFLOWS_INTERNAL_BASE_URL %s", (baseUrl) => {
    expect(() =>
      parseWebServerEnv({
        ...localWebEnv,
        WORKFLOWS_INTERNAL_BASE_URL: baseUrl,
      }),
    ).toThrow(/WORKFLOWS_INTERNAL_BASE_URL/);
  });

  it("accepts the loopback workflows base URL locally", () => {
    expect(parseWebServerEnv(localWebEnv).workflowsInternalBaseUrl).toBe(
      "http://127.0.0.1:3001",
    );
  });

  it("leaves the connector origin absent when it is unset or blank", () => {
    expect(Object.keys(parseWebServerEnv(hostedWebEnv))).not.toContain(
      "mcpPublicOrigin",
    );
    expect(
      Object.keys(
        parseWebServerEnv({ ...hostedWebEnv, MCP_PUBLIC_ORIGIN: "" }),
      ),
    ).not.toContain("mcpPublicOrigin");
  });

  it("returns a valid connector origin", () => {
    expect(
      parseWebServerEnv({
        ...hostedWebEnv,
        MCP_PUBLIC_ORIGIN: "https://mcp.provena.example",
      }).mcpPublicOrigin,
    ).toBe("https://mcp.provena.example");
    expect(
      parseWebServerEnv({
        ...localWebEnv,
        MCP_PUBLIC_ORIGIN: "http://127.0.0.1:3001",
      }).mcpPublicOrigin,
    ).toBe("http://127.0.0.1:3001");
  });

  it.each([
    "https://mcp.provena.example/mcp",
    "https://mcp.provena.example/",
    "https://mcp.provena.example?x=1",
    "https://mcp.provena.example#frag",
    "https://user:secret@mcp.provena.example",
    "mcp.provena.example",
    "http://mcp.provena.example",
    "https://127.0.0.1",
  ])("rejects the hosted connector origin %s", (value) => {
    expect(() =>
      parseWebServerEnv({ ...hostedWebEnv, MCP_PUBLIC_ORIGIN: value }),
    ).toThrow(/MCP_PUBLIC_ORIGIN/);
  });

  it.each([
    "http://127.0.0.1:3002",
    "https://127.0.0.1:3001",
    "http://127.0.0.1:3001/mcp",
    "http://mcp.provena.example:3001",
  ])("rejects the local connector origin %s", (value) => {
    expect(() =>
      parseWebServerEnv({ ...localWebEnv, MCP_PUBLIC_ORIGIN: value }),
    ).toThrow(/MCP_PUBLIC_ORIGIN/);
  });

  it("compares web and workflow origins after URL normalization", () => {
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        APP_ORIGIN: "https://same.provena.example",
        WORKFLOWS_ORIGIN: "https://same.provena.example",
      }),
    ).toThrow(/WORKFLOWS_ORIGIN/);
  });

  it("rejects every loopback address in hosted endpoints", () => {
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        WORKFLOWS_ORIGIN: "https://127.0.0.2",
      }),
    ).toThrow(/WORKFLOWS_ORIGIN/);
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        WORKFLOWS_ORIGIN: "https://probe.localhost",
      }),
    ).toThrow(/WORKFLOWS_ORIGIN/);
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://127.0.0.2/v1/traces",
      }),
    ).toThrow(/OTEL_EXPORTER_OTLP_TRACES_ENDPOINT/);
  });

  it("validates a populated local Sentry DSN", () => {
    expect(() =>
      parseWebServerEnv({ ...localWebEnv, SENTRY_DSN: "not-a-url" }),
    ).toThrow(/SENTRY_DSN/);
  });

  it.each([
    ["local", "info"],
    ["test", "warn"],
    ["staging", "debug"],
    ["production", "debug"],
  ])("rejects log level %s/%s", (appEnv, logLevel) => {
    const base =
      appEnv === "local" || appEnv === "test" ? localWebEnv : hostedWebEnv;

    expect(() =>
      parseWebServerEnv({
        ...base,
        APP_ENV: appEnv,
        NEXT_PUBLIC_APP_ENV: appEnv,
        LOG_LEVEL: logLevel,
      }),
    ).toThrow();
  });

  it("requires the web OTel service identity", () => {
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        OTEL_SERVICE_NAME: "provena-workflows",
      }),
    ).toThrow();
  });

  it("allows the reviewed transaction-pooler compatibility flag", () => {
    const config = parseWebServerEnv({
      ...hostedWebEnv,
      DATABASE_URL: `${hostedWebEnv.DATABASE_URL}&pgbouncer=true`,
    });

    expect(config.databaseUrl).toContain("pgbouncer=true");
  });

  it.each([
    "postgresql://provena_worker_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
    "postgresql://provena_web_login:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only@localhost:6543/postgres?sslmode=require",
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:fake%2Dlocal%2Donly@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require&ssl=false",
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require&sslmode=disable",
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require&host=localhost",
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres/extra?sslmode=require",
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require#fragment",
  ])("rejects an invalid hosted web database URL: %s", (databaseUrl) => {
    expect(() =>
      parseWebServerEnv({ ...hostedWebEnv, DATABASE_URL: databaseUrl }),
    ).toThrow();
  });

  it.each([
    "postgresql://provena_worker_login:test-only@127.0.0.1:54322/postgres",
    "postgresql://provena_web_login:test-only@db.example.invalid:5432/postgres",
    "postgresql://provena_web_login_blue:test-only@127.0.0.1:54322/postgres",
    "postgresql://provena_web_login.evil:test-only@127.0.0.1:54322/postgres",
    "postgresql://provena_web_login:test-only@127.0.0.1:54322/postgres?sslmode=require&sslmode=disable",
  ])("rejects an invalid local web database URL: %s", (databaseUrl) => {
    expect(() =>
      parseWebServerEnv({ ...localWebEnv, DATABASE_URL: databaseUrl }),
    ).toThrow();
  });

  it.each(["true", "0", "yes"])(
    "rejects non-canonical INNGEST_DEV=%s",
    (inngestDev) => {
      expect(() =>
        parseWebServerEnv({ ...localWebEnv, INNGEST_DEV: inngestDev }),
      ).toThrow();
    },
  );

  it("rejects local Inngest mode without its loopback endpoint", () => {
    expect(() =>
      parseWebServerEnv(omitEnvironmentKey(localWebEnv, "INNGEST_BASE_URL")),
    ).toThrow();
  });

  it("rejects local-only Inngest settings in hosted environments", () => {
    expect(() =>
      parseWebServerEnv({
        ...hostedWebEnv,
        INNGEST_BASE_URL: "http://127.0.0.1:8288",
        INNGEST_DEV: "1",
      }),
    ).toThrow();
  });
});
