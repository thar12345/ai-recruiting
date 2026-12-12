import { describe, expect, it } from "vitest";

import { parseWorkflowsEnv } from "../src/internal/runtime-env.js";
import {
  hostedWorkflowsEnv,
  localWorkflowsEnv,
  omitEnvironmentKey,
} from "./fixtures.js";

const workflowsConfigKeys = [
  "heyReachConnectionEnabled",
  "heyReachPreparationEnabled",
  "heyReachInboxEnabled",
  "heyReachControlsEnabled",
  "heyReachDeliveryEnabled",
  "heyReachManualReplyEnabled",
  "appEnv",
  "appOrigin",
  "appVersion",
  "healthcheckToken",
  "contactEnrichmentEnabled",
  "inngestDev",
  "inngestEventKey",
  "inngestSigningKey",
  "inngestSigningKeyFallback",
  "instantlyApiKey",
  "instantlyProviderExecutionEnabled",
  "instantlyWebhookSecret",
  "internalServiceToken",
  "logLevel",
  "marketRefreshEnabled",
  "otelExporterOtlpTracesEndpoint",
  "otelExporterOtlpHeaders",
  "otelServiceName",
  "openAiApiKey",
  "sentryDsn",
  "snd06InactiveCampaignEnabled",
  "sendingReleaseEnabled",
  "slackClientApprovalEnabled",
  "slackCoreMemberUserIds",
  "talentIntelligenceEnabled",
  "triageClassifierEnabled",
  "triageReplySendEnabled",
  "autonomousSourcingRolePersonasEnabled",
  "workerDatabaseUrl",
  "workflowsOrigin",
].sort();

describe("workflows environment", () => {
  it("returns the exact frozen workflows configuration", () => {
    const config = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      PATH: "/usr/bin",
    });

    expect(Object.keys(config).sort()).toEqual(workflowsConfigKeys);
    expect(config).toMatchObject({
      contactEnrichmentEnabled: false,
      appEnv: "staging",
      appOrigin: "https://staging.provena.example",
      appVersion: "0123456789abcdef0123456789abcdef01234567",
      inngestDev: false,
      inngestSigningKeyFallback: "test-only-inngest-fallback-key",
      instantlyApiKey: "test-only-instantly-api-key",
      instantlyProviderExecutionEnabled: false,
      instantlyWebhookSecret: "test-only-instantly-webhook-secret",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      logLevel: "info",
      otelServiceName: "provena-workflows",
      openAiApiKey: "test-only-openai-key",
      snd06InactiveCampaignEnabled: false,
      sendingReleaseEnabled: false,
      slackClientApprovalEnabled: false,
      slackCoreMemberUserIds: [],
      triageClassifierEnabled: false,
      triageReplySendEnabled: false,
      autonomousSourcingRolePersonasEnabled: false,
      workerDatabaseUrl: hostedWorkflowsEnv.WORKER_DATABASE_URL,
      workflowsOrigin: "https://workflows-staging.provena.example",
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it("defaults release off and enables only the exact literal", () => {
    expect(parseWorkflowsEnv(hostedWorkflowsEnv).sendingReleaseEnabled).toBe(
      false,
    );
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SENDING_RELEASE_ENABLED: "1",
      }).sendingReleaseEnabled,
    ).toBe(true);
  });

  it("defaults Instantly provider execution off and enables only the exact literal", () => {
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv).instantlyProviderExecutionEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
      }).instantlyProviderExecutionEnabled,
    ).toBe(true);
  });

  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects non-literal Instantly provider execution gate %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          INSTANTLY_PROVIDER_EXECUTION_ENABLED: value,
        }),
      ).toThrow(/INSTANTLY_PROVIDER_EXECUTION_ENABLED/u);
    },
  );

  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects non-literal release gate %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          SENDING_RELEASE_ENABLED: value,
        }),
      ).toThrow(/SENDING_RELEASE_ENABLED/);
    },
  );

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

  it("treats an empty OpenAI API key as absent", () => {
    const config = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      OPENAI_API_KEY: "",
    });

    expect(config.openAiApiKey).toBeUndefined();
    expect(Object.keys(config)).not.toContain("openAiApiKey");
  });

  it("rejects a placeholder OpenAI API key when hosted", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        OPENAI_API_KEY: "fake-local-only",
      }),
    ).toThrow(/OPENAI_API_KEY/);
  });

  it("allows the optional Instantly API key to be absent", () => {
    const config = parseWorkflowsEnv(
      omitEnvironmentKey(
        omitEnvironmentKey(hostedWorkflowsEnv, "INSTANTLY_API_KEY"),
        "INSTANTLY_WEBHOOK_SECRET",
      ),
    );

    expect(config.instantlyApiKey).toBeUndefined();
    expect(Object.keys(config)).not.toContain("instantlyApiKey");
  });

  it("defaults the Triage classifier gate off and accepts only literal one", () => {
    expect(parseWorkflowsEnv(hostedWorkflowsEnv).triageClassifierEnabled).toBe(
      false,
    );
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        TRIAGE_CLASSIFIER_ENABLED: "",
      }).triageClassifierEnabled,
    ).toBe(false);
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      TRIAGE_CLASSIFIER_ENABLED: "1",
    });
    expect(enabled.triageClassifierEnabled).toBe(true);
    expect(enabled.sendingReleaseEnabled).toBe(false);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        TRIAGE_CLASSIFIER_ENABLED: "true",
      }),
    ).toThrow(/TRIAGE_CLASSIFIER_ENABLED/u);
  });

  it("defaults the Triage reply-send gate off and accepts only literal one", () => {
    expect(parseWorkflowsEnv(hostedWorkflowsEnv).triageReplySendEnabled).toBe(
      false,
    );
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        TRIAGE_REPLY_SEND_ENABLED: "",
      }).triageReplySendEnabled,
    ).toBe(false);
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      TRIAGE_REPLY_SEND_ENABLED: "1",
    });
    expect(enabled.triageReplySendEnabled).toBe(true);
    expect(enabled.triageClassifierEnabled).toBe(false);
    expect(enabled.instantlyProviderExecutionEnabled).toBe(false);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        TRIAGE_REPLY_SEND_ENABLED: "true",
      }),
    ).toThrow(/TRIAGE_REPLY_SEND_ENABLED/u);
  });

  it("defaults the Role personas gate off and accepts only literal one", () => {
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv)
        .autonomousSourcingRolePersonasEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: "",
      }).autonomousSourcingRolePersonasEnabled,
    ).toBe(false);
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: "1",
    });
    expect(enabled.autonomousSourcingRolePersonasEnabled).toBe(true);
    expect(enabled.triageClassifierEnabled).toBe(false);
    for (const value of ["0", "true", "TRUE", " 1", "1 "]) {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: value,
        }),
      ).toThrow(/AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED/u);
    }
  });

  it("defaults the Slack client-approval gate off and accepts only literal one with the token", () => {
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv).slackClientApprovalEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "",
      }).slackClientApprovalEnabled,
    ).toBe(false);
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      SLACK_CLIENT_APPROVAL_ENABLED: "1",
      SLACK_BOT_TOKEN: "test-only-slack-bot-token",
      SLACK_SIGNING_SECRET: "test-only-slack-signing-secret",
      SLACK_CORE_MEMBER_USER_IDS: "U0THARTEST1,U0HAYKTEST1,U0SHIVAMTEST1",
    });
    expect(enabled.slackClientApprovalEnabled).toBe(true);
    expect(enabled.slackBotToken).toBe("test-only-slack-bot-token");
    expect(enabled.slackSigningSecret).toBe("test-only-slack-signing-secret");
    expect(enabled.triageReplySendEnabled).toBe(false);
    expect(enabled.instantlyProviderExecutionEnabled).toBe(false);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "1",
        SLACK_BOT_TOKEN: "test-only-slack-bot-token",
        SLACK_SIGNING_SECRET: "test-only-slack-signing-secret",
      }),
    ).toThrow(/SLACK_CORE_MEMBER_USER_IDS/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "true",
        SLACK_BOT_TOKEN: "test-only-slack-bot-token",
        SLACK_SIGNING_SECRET: "test-only-slack-signing-secret",
      }),
    ).toThrow(/SLACK_CLIENT_APPROVAL_ENABLED/u);
  });

  it("requires the action signing secret when Slack workers are enabled", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "1",
        SLACK_BOT_TOKEN: "test-only-slack-bot-token",
      }),
    ).toThrow(/SLACK_SIGNING_SECRET/u);
  });

  it("requires the Slack bot token by name once the gate is on", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "1",
      }),
    ).toThrow(/SLACK_BOT_TOKEN/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "1",
        SLACK_BOT_TOKEN: "",
      }),
    ).toThrow(/SLACK_BOT_TOKEN/u);
  });

  it("keeps the Slack bot token optional while the gate is off", () => {
    const withToken = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      SLACK_BOT_TOKEN: "test-only-slack-bot-token",
      SLACK_SIGNING_SECRET: "test-only-slack-signing-secret",
    });
    expect(withToken.slackClientApprovalEnabled).toBe(false);
    expect(withToken.slackBotToken).toBe("test-only-slack-bot-token");
    expect(Object.keys(parseWorkflowsEnv(hostedWorkflowsEnv))).not.toContain(
      "slackBotToken",
    );
    expect(
      parseWorkflowsEnv({ ...localWorkflowsEnv, SLACK_BOT_TOKEN: "" })
        .slackBotToken,
    ).toBeUndefined();
  });

  it("reads the internal interested-reply channel without the client-approval gate", () => {
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv).slackInterestedReplyChannelId,
    ).toBeUndefined();
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SLACK_INTERESTED_REPLY_CHANNEL_ID: "",
      }).slackInterestedReplyChannelId,
    ).toBeUndefined();
    const configured = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      SLACK_BOT_TOKEN: "test-only-slack-bot-token",
      SLACK_INTERESTED_REPLY_CHANNEL_ID: "C0INTERNAL1",
    });
    expect(configured.slackInterestedReplyChannelId).toBe("C0INTERNAL1");
    expect(configured.slackClientApprovalEnabled).toBe(false);
    for (const value of ["#prov-interested-repl", "U0THARTEST1", "c0lower"]) {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          SLACK_INTERESTED_REPLY_CHANNEL_ID: value,
        }),
      ).toThrow(/SLACK_INTERESTED_REPLY_CHANNEL_ID/u);
    }
  });

  it("reads the cal.com key and OAuth pair, and refuses half a pair or a short key", () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv).calcomTokenEncryptionKey,
    ).toBeUndefined();
    const configured = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      CALCOM_TOKEN_ENCRYPTION_KEY: key,
      CALCOM_OAUTH_CLIENT_ID: "client",
      CALCOM_OAUTH_CLIENT_SECRET: "secret",
    });
    expect(configured.calcomTokenEncryptionKey).toBe(key);
    expect(configured.calcomOAuth).toEqual({
      clientId: "client",
      clientSecret: "secret",
    });
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CALCOM_TOKEN_ENCRYPTION_KEY: "c2hvcnQ=",
      }),
    ).toThrow(/CALCOM_TOKEN_ENCRYPTION_KEY/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CALCOM_TOKEN_ENCRYPTION_KEY: key,
        CALCOM_OAUTH_CLIENT_ID: "client",
      }),
    ).toThrow(/CALCOM_OAUTH_CLIENT_SECRET/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CALCOM_OAUTH_CLIENT_ID: "client",
        CALCOM_OAUTH_CLIENT_SECRET: "secret",
      }),
    ).toThrow(/CALCOM_TOKEN_ENCRYPTION_KEY/u);
  });

  it("reads the Calendly key and OAuth pair, and refuses half a pair or a malformed key", () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    const unset = parseWorkflowsEnv(hostedWorkflowsEnv);
    expect(unset.calendlyTokenEncryptionKey).toBeUndefined();
    expect(unset.calendlyOAuth).toBeUndefined();
    const configured = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      CALENDLY_TOKEN_ENCRYPTION_KEY: key,
      CALENDLY_OAUTH_CLIENT_ID: "client",
      CALENDLY_OAUTH_CLIENT_SECRET: "secret",
    });
    expect(configured.calendlyTokenEncryptionKey).toBe(key);
    expect(configured.calendlyOAuth).toEqual({
      clientId: "client",
      clientSecret: "secret",
    });
    expect(Object.isFrozen(configured.calendlyOAuth)).toBe(true);
    expect(configured.calcomOAuth).toBeUndefined();
    for (const malformed of ["c2hvcnQ=", `${key}=`, key.replace("=", "")]) {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          CALENDLY_TOKEN_ENCRYPTION_KEY: malformed,
        }),
      ).toThrow(/CALENDLY_TOKEN_ENCRYPTION_KEY/u);
    }
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CALENDLY_TOKEN_ENCRYPTION_KEY: key,
        CALENDLY_OAUTH_CLIENT_ID: "client",
      }),
    ).toThrow(/CALENDLY_OAUTH_CLIENT_SECRET/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CALENDLY_TOKEN_ENCRYPTION_KEY: key,
        CALENDLY_OAUTH_CLIENT_SECRET: "secret",
      }),
    ).toThrow(/CALENDLY_OAUTH_CLIENT_ID/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CALENDLY_OAUTH_CLIENT_ID: "client",
        CALENDLY_OAUTH_CLIENT_SECRET: "secret",
      }),
    ).toThrow(/CALENDLY_TOKEN_ENCRYPTION_KEY/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CALCOM_TOKEN_ENCRYPTION_KEY: key,
        CALENDLY_OAUTH_CLIENT_ID: "client",
        CALENDLY_OAUTH_CLIENT_SECRET: "secret",
      }),
    ).toThrow(/CALENDLY_TOKEN_ENCRYPTION_KEY/u);
  });

  it("reads the Google Calendar key and OAuth pair, and refuses half a pair or a short key", () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    const unset = parseWorkflowsEnv(hostedWorkflowsEnv);
    expect(unset.googleCalendarTokenEncryptionKey).toBeUndefined();
    expect(unset.googleCalendarOAuth).toBeUndefined();
    const configured = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: key,
      GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "client",
      GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "secret",
    });
    expect(configured.googleCalendarTokenEncryptionKey).toBe(key);
    expect(configured.googleCalendarOAuth).toEqual({
      clientId: "client",
      clientSecret: "secret",
    });
    expect(Object.isFrozen(configured.googleCalendarOAuth)).toBe(true);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: "c2hvcnQ=",
      }),
    ).toThrow(/GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: key,
        GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "client",
      }),
    ).toThrow(/GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: key,
        GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "secret",
      }),
    ).toThrow(/GOOGLE_CALENDAR_OAUTH_CLIENT_ID/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "client",
        GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "secret",
      }),
    ).toThrow(/GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY/u);
  });

  it("parses only the exact three distinct internal Slack user IDs", () => {
    const config = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      SLACK_CORE_MEMBER_USER_IDS: "U0THARTEST1,U0HAYKTEST1,U0SHIVAMTEST1",
    });
    expect(config.slackCoreMemberUserIds).toEqual([
      "U0THARTEST1",
      "U0HAYKTEST1",
      "U0SHIVAMTEST1",
    ]);
    expect(Object.isFrozen(config.slackCoreMemberUserIds)).toBe(true);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SLACK_CORE_MEMBER_USER_IDS: "U0THARTEST1,W0HAYKTEST1,U0SHIVAMTEST1",
      }).slackCoreMemberUserIds,
    ).toEqual(["U0THARTEST1", "W0HAYKTEST1", "U0SHIVAMTEST1"]);
    for (const value of [
      "U0THARTEST1,U0HAYKTEST1",
      "U0THARTEST1,U0THARTEST1,U0SHIVAMTEST1",
      "U0THARTEST1,not-a-user,U0SHIVAMTEST1",
    ]) {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          SLACK_CORE_MEMBER_USER_IDS: value,
        }),
      ).toThrow(/SLACK_CORE_MEMBER_USER_IDS/u);
    }
  });

  it("rejects a hosted placeholder Slack bot token", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SLACK_BOT_TOKEN: "fake-local-only",
      }),
    ).toThrow(/SLACK_BOT_TOKEN/u);
    expect(() =>
      parseWorkflowsEnv({
        ...localWorkflowsEnv,
        SLACK_BOT_TOKEN: "fake-local-only",
      }),
    ).not.toThrow();
  });

  it("defaults the SND-06 provider capability off and enables only exact 1", () => {
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv).snd06InactiveCampaignEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        SND06_INACTIVE_CAMPAIGN_ENABLED: "1",
      }).snd06InactiveCampaignEnabled,
    ).toBe(true);
  });

  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects the non-literal SND-06 capability gate value %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          SND06_INACTIVE_CAMPAIGN_ENABLED: value,
        }),
      ).toThrow(/SND06_INACTIVE_CAMPAIGN_ENABLED/);
    },
  );

  it("treats an empty Instantly API key as absent", () => {
    const config = parseWorkflowsEnv({
      ...localWorkflowsEnv,
      INSTANTLY_API_KEY: "",
    });

    expect(config.instantlyApiKey).toBeUndefined();
  });

  it("requires the Instantly webhook bearer exactly with the API key", () => {
    expect(() =>
      parseWorkflowsEnv(
        omitEnvironmentKey(hostedWorkflowsEnv, "INSTANTLY_WEBHOOK_SECRET"),
      ),
    ).toThrow(/INSTANTLY_WEBHOOK_SECRET/);
    expect(() =>
      parseWorkflowsEnv({
        ...omitEnvironmentKey(hostedWorkflowsEnv, "INSTANTLY_API_KEY"),
        INSTANTLY_WEBHOOK_SECRET: "test-only-instantly-webhook-secret",
      }),
    ).toThrow(/INSTANTLY_WEBHOOK_SECRET/);
  });

  it("requires one exact worker callback origin with webhook configuration", () => {
    expect(() =>
      parseWorkflowsEnv(
        omitEnvironmentKey(hostedWorkflowsEnv, "WORKFLOWS_ORIGIN"),
      ),
    ).toThrow(/WORKFLOWS_ORIGIN/);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        WORKFLOWS_ORIGIN: "https://workflows.example.invalid/path",
      }),
    ).toThrow(/WORKFLOWS_ORIGIN/);
  });

  it("rejects malformed or hosted-placeholder webhook bearers", () => {
    for (const secret of ["short", "contains a space", "fake-local-only"]) {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          INSTANTLY_WEBHOOK_SECRET: secret,
        }),
      ).toThrow(/INSTANTLY_WEBHOOK_SECRET/);
    }
  });

  it("rejects a placeholder Instantly API key when hosted", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        INSTANTLY_API_KEY: "fake-local-only",
      }),
    ).toThrow(/INSTANTLY_API_KEY/);
  });

  it("names a missing internal service token", () => {
    expect(() =>
      parseWorkflowsEnv(
        omitEnvironmentKey(hostedWorkflowsEnv, "INTERNAL_SERVICE_TOKEN"),
      ),
    ).toThrow(/INTERNAL_SERVICE_TOKEN/);
  });

  it.each(["fake-local-only", "fake-local-only-internal-token"])(
    "rejects the internal service token placeholder %s when hosted",
    (token) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          INTERNAL_SERVICE_TOKEN: token,
        }),
      ).toThrow(/INTERNAL_SERVICE_TOKEN/);
    },
  );

  it("requires a long internal service token when hosted", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        INTERNAL_SERVICE_TOKEN: "short-hosted-internal-token",
      }),
    ).toThrow(/INTERNAL_SERVICE_TOKEN/);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        INTERNAL_SERVICE_TOKEN:
          "hosted-test-internal-service-token-long-enough",
      }).internalServiceToken,
    ).toBe("hosted-test-internal-service-token-long-enough");
  });

  it("allows the local internal service token placeholder", () => {
    expect(
      parseWorkflowsEnv({
        ...localWorkflowsEnv,
        INTERNAL_SERVICE_TOKEN: "fake-local-only-internal-token",
      }).internalServiceToken,
    ).toBe("fake-local-only-internal-token");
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
    "INTERNAL_SERVICE_TOKEN",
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

describe("market refresh workflows-only configuration", () => {
  it("defaults the daily market refresh off and enables only the exact literal", () => {
    expect(parseWorkflowsEnv(hostedWorkflowsEnv).marketRefreshEnabled).toBe(
      false,
    );
    expect(
      parseWorkflowsEnv({ ...hostedWorkflowsEnv, MARKET_REFRESH_ENABLED: "" })
        .marketRefreshEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({ ...hostedWorkflowsEnv, MARKET_REFRESH_ENABLED: "1" })
        .marketRefreshEnabled,
    ).toBe(true);
  });
  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects non-literal market refresh gate %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          MARKET_REFRESH_ENABLED: value,
        }),
      ).toThrow(/MARKET_REFRESH_ENABLED/u);
    },
  );
});

describe("talent intelligence workflows-only configuration", () => {
  it("defaults the module's paid calls off and enables only the exact literal", () => {
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv).talentIntelligenceEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        TALENT_INTELLIGENCE_ENABLED: "",
      }).talentIntelligenceEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        TALENT_INTELLIGENCE_ENABLED: "1",
      }).talentIntelligenceEnabled,
    ).toBe(true);
  });
  it("leaves the market refresh gate where it was", () => {
    const config = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      TALENT_INTELLIGENCE_ENABLED: "1",
    });
    expect(config.marketRefreshEnabled).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        MARKET_REFRESH_ENABLED: "1",
      }).talentIntelligenceEnabled,
    ).toBe(false);
  });
  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects non-literal talent intelligence gate %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          TALENT_INTELLIGENCE_ENABLED: value,
        }),
      ).toThrow(/TALENT_INTELLIGENCE_ENABLED/u);
    },
  );
});

describe("Crust workflows-only configuration", () => {
  it("defaults paid contact enrichment off and enables only the exact literal", () => {
    expect(parseWorkflowsEnv(hostedWorkflowsEnv).contactEnrichmentEnabled).toBe(
      false,
    );
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CONTACT_ENRICHMENT_ENABLED: "",
      }).contactEnrichmentEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CONTACT_ENRICHMENT_ENABLED: "1",
      }).contactEnrichmentEnabled,
    ).toBe(true);
  });
  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects non-literal contact enrichment gate %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          CONTACT_ENRICHMENT_ENABLED: value,
        }),
      ).toThrow(/CONTACT_ENRICHMENT_ENABLED/u);
    },
  );
  it.each([undefined, ""])(
    "leaves absent/blank key %j unconfigured",
    (value) => {
      const config = parseWorkflowsEnv({
        ...localWorkflowsEnv,
        CRUSTDATA_API_KEY: value,
      });
      expect(config.crustDataApiKey).toBeUndefined();
      expect(Object.keys(config)).not.toContain("crustDataApiKey");
    },
  );
  it("refuses whitespace-only key configuration", () => {
    expect(() =>
      parseWorkflowsEnv({ ...localWorkflowsEnv, CRUSTDATA_API_KEY: "  " }),
    ).toThrow(/CRUSTDATA_API_KEY/);
  });
  it("accepts a configured private key without enabling a worker", () => {
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CRUSTDATA_API_KEY: "test-only-crust-key",
      }).crustDataApiKey,
    ).toBe("test-only-crust-key");
  });
  it("rejects a hosted placeholder without exposing the key", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        CRUSTDATA_API_KEY: "fake-local-only",
      }),
    ).toThrow(/CRUSTDATA_API_KEY/);
  });
  it.each([undefined, ""])(
    "leaves absent/blank Exa key %j unconfigured",
    (value) => {
      const config = parseWorkflowsEnv({
        ...localWorkflowsEnv,
        EXA_API_KEY: value,
      });
      expect(config.exaApiKey).toBeUndefined();
      expect(Object.keys(config)).not.toContain("exaApiKey");
    },
  );
  it("refuses whitespace-only Exa key configuration", () => {
    expect(() =>
      parseWorkflowsEnv({ ...localWorkflowsEnv, EXA_API_KEY: "  " }),
    ).toThrow(/EXA_API_KEY/);
  });
  it("accepts a configured hosted Exa key", () => {
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        EXA_API_KEY: "test-only-exa-key",
      }).exaApiKey,
    ).toBe("test-only-exa-key");
  });
  it("rejects a hosted Exa placeholder naming the variable but not its value", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        EXA_API_KEY: "fake-local-only",
      }),
    ).toThrow(/EXA_API_KEY/);
    try {
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        EXA_API_KEY: "fake-local-only",
      });
    } catch (error) {
      expect(String(error)).not.toContain("fake-local-only");
    }
  });
  it("selects the Exa key independently of every gate", () => {
    const config = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      EXA_API_KEY: "test-only-exa-key",
    });
    expect(config.contactEnrichmentEnabled).toBe(false);
    expect(config.instantlyProviderExecutionEnabled).toBe(false);
    expect(config.triageReplySendEnabled).toBe(false);
    expect(config.slackClientApprovalEnabled).toBe(false);
  });
});

describe("MCP OAuth workflows configuration", () => {
  const allowlist =
    "https://claude.ai/api/mcp/auth_callback,http://localhost/callback,http://127.0.0.1/callback";
  const enabledHosted = {
    ...hostedWorkflowsEnv,
    MCP_CONNECT_ENABLED: "1",
    MCP_PUBLIC_ORIGIN: "https://mcp.provena.example",
    MCP_OAUTH_REDIRECT_ALLOWLIST: allowlist,
  };

  it("is off and exposes nothing when the gate is unset or blank", () => {
    expect(parseWorkflowsEnv(hostedWorkflowsEnv).mcpConnect).toBeUndefined();
    expect(
      parseWorkflowsEnv({ ...hostedWorkflowsEnv, MCP_CONNECT_ENABLED: "" })
        .mcpConnect,
    ).toBeUndefined();
    expect(
      "mcpConnect" in
        parseWorkflowsEnv({ ...hostedWorkflowsEnv, MCP_CONNECT_ENABLED: "" }),
    ).toBe(false);
  });

  it("stays off with an origin and allow-list but no gate", () => {
    expect(
      parseWorkflowsEnv({
        ...enabledHosted,
        MCP_CONNECT_ENABLED: undefined,
      }).mcpConnect,
    ).toBeUndefined();
  });

  it("turns on at exactly 1 and returns the frozen origin and allow-list", () => {
    const config = parseWorkflowsEnv(enabledHosted);
    expect(config.mcpConnect).toStrictEqual({
      publicOrigin: "https://mcp.provena.example",
      redirectAllowlist: [
        "https://claude.ai/api/mcp/auth_callback",
        "http://localhost/callback",
        "http://127.0.0.1/callback",
      ],
    });
    expect(Object.isFrozen(config.mcpConnect)).toBe(true);
    expect(Object.isFrozen(config.mcpConnect?.redirectAllowlist)).toBe(true);
  });

  it.each(["0", "true", "false", "yes", " ", " 1", "1 ", "01"])(
    "rejects the non-literal gate %j by name",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({ ...enabledHosted, MCP_CONNECT_ENABLED: value }),
      ).toThrow(/MCP_CONNECT_ENABLED/u);
    },
  );

  it("requires the origin and the allow-list with the gate", () => {
    expect(() =>
      parseWorkflowsEnv({ ...enabledHosted, MCP_PUBLIC_ORIGIN: undefined }),
    ).toThrow(/MCP_PUBLIC_ORIGIN/u);
    expect(() =>
      parseWorkflowsEnv({ ...enabledHosted, MCP_PUBLIC_ORIGIN: "" }),
    ).toThrow(/MCP_PUBLIC_ORIGIN/u);
    expect(() =>
      parseWorkflowsEnv({
        ...enabledHosted,
        MCP_OAUTH_REDIRECT_ALLOWLIST: undefined,
      }),
    ).toThrow(/MCP_OAUTH_REDIRECT_ALLOWLIST/u);
    expect(() =>
      parseWorkflowsEnv({ ...enabledHosted, MCP_OAUTH_REDIRECT_ALLOWLIST: "" }),
    ).toThrow(/MCP_OAUTH_REDIRECT_ALLOWLIST/u);
  });

  it.each([
    ["a path", "https://mcp.provena.example/mcp"],
    ["a trailing slash", "https://mcp.provena.example/"],
    ["plain http", "http://mcp.provena.example"],
    ["loopback when hosted", "https://127.0.0.1"],
    ["a query", "https://mcp.provena.example?x=1"],
    ["userinfo", "https://user@mcp.provena.example"],
    ["no URL", "mcp.provena.example"],
  ])("rejects the hosted origin with %s", (_label, value) => {
    expect(() =>
      parseWorkflowsEnv({ ...enabledHosted, MCP_PUBLIC_ORIGIN: value }),
    ).toThrow(/MCP_PUBLIC_ORIGIN/u);
  });

  it("validates the origin and the allow-list even while the gate is off", () => {
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        MCP_PUBLIC_ORIGIN: "http://mcp.provena.example",
      }),
    ).toThrow(/MCP_PUBLIC_ORIGIN/u);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        MCP_OAUTH_REDIRECT_ALLOWLIST: "https://claude.ai/*",
      }),
    ).toThrow(/MCP_OAUTH_REDIRECT_ALLOWLIST/u);
  });

  it("accepts the local connector origin on the workflows port", () => {
    expect(
      parseWorkflowsEnv({
        ...localWorkflowsEnv,
        MCP_CONNECT_ENABLED: "1",
        MCP_PUBLIC_ORIGIN: "http://127.0.0.1:3001",
        MCP_OAUTH_REDIRECT_ALLOWLIST: allowlist,
      }).mcpConnect?.publicOrigin,
    ).toBe("http://127.0.0.1:3001");
    expect(() =>
      parseWorkflowsEnv({
        ...localWorkflowsEnv,
        MCP_CONNECT_ENABLED: "1",
        MCP_PUBLIC_ORIGIN: "http://127.0.0.1:3999",
        MCP_OAUTH_REDIRECT_ALLOWLIST: allowlist,
      }),
    ).toThrow(/MCP_PUBLIC_ORIGIN/u);
  });

  it("trims and de-duplicates the allow-list", () => {
    expect(
      parseWorkflowsEnv({
        ...enabledHosted,
        MCP_OAUTH_REDIRECT_ALLOWLIST:
          " https://claude.ai/api/mcp/auth_callback , http://localhost/callback,https://claude.ai/api/mcp/auth_callback",
      }).mcpConnect?.redirectAllowlist,
    ).toStrictEqual([
      "https://claude.ai/api/mcp/auth_callback",
      "http://localhost/callback",
    ]);
  });

  it.each([
    ["an empty entry", "https://claude.ai/cb,,http://localhost/cb"],
    ["a trailing comma", "https://claude.ai/cb,"],
    ["plain http off loopback", "http://claude.ai/cb"],
    ["a loopback entry with a port", "http://localhost:8080/callback"],
    ["a loopback entry without a path", "http://localhost"],
    ["a loopback entry with only a slash", "http://localhost/"],
    ["a look-alike loopback host", "http://localhost.evil.com/callback"],
    ["https on loopback with a port-free mismatch", "http://[::2]/callback"],
    ["a query", "https://claude.ai/cb?x=1"],
    ["a fragment", "https://claude.ai/cb#x"],
    ["userinfo", "https://user:pass@claude.ai/cb"],
    ["a wildcard host", "https://*.claude.ai/cb"],
    ["a wildcard path", "https://claude.ai/*"],
    ["a custom scheme", "myapp://callback"],
    ["a script URL", "javascript:alert(1)"],
    ["whitespace inside", "https://claude.ai/a b"],
    ["not a URL", "claude"],
  ])("rejects an allow-list with %s", (_label, value) => {
    expect(() =>
      parseWorkflowsEnv({
        ...enabledHosted,
        MCP_OAUTH_REDIRECT_ALLOWLIST: value,
      }),
    ).toThrow(/MCP_OAUTH_REDIRECT_ALLOWLIST/u);
  });

  it("accepts twenty entries and rejects twenty-one", () => {
    const entries = (count: number) =>
      Array.from(
        { length: count },
        (_, index) => `https://c${index}.example.test/cb`,
      );
    expect(
      parseWorkflowsEnv({
        ...enabledHosted,
        MCP_OAUTH_REDIRECT_ALLOWLIST: entries(20).join(","),
      }).mcpConnect?.redirectAllowlist,
    ).toHaveLength(20);
    expect(() =>
      parseWorkflowsEnv({
        ...enabledHosted,
        MCP_OAUTH_REDIRECT_ALLOWLIST: entries(21).join(","),
      }),
    ).toThrow(/MCP_OAUTH_REDIRECT_ALLOWLIST/u);
  });
});
