import { describe, expect, it } from "vitest";

import { parseWorkflowsReadinessEnv } from "../src/internal/workflows-readiness-env.js";
import {
  hostedWorkflowsEnv,
  localWorkflowsEnv,
  omitEnvironmentKey,
} from "./fixtures.js";

describe("workflows readiness environment", () => {
  it("returns the exact frozen readiness projection", () => {
    const config = parseWorkflowsReadinessEnv({
      ...hostedWorkflowsEnv,
      INNGEST_SIGNING_KEY: undefined,
    });

    expect(config).toEqual({
      appEnv: "staging",
      appVersion: "0123456789abcdef0123456789abcdef01234567",
      databaseUrl: hostedWorkflowsEnv.WORKER_DATABASE_URL,
      healthcheckToken: hostedWorkflowsEnv.HEALTHCHECK_TOKEN,
      contactEnrichmentEnabled: false,
      instantlyProviderExecutionEnabled: false,
      sendingReleaseEnabled: false,
      slackClientApprovalEnabled: false,
      snd06InactiveCampaignEnabled: false,
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it.each([
    "APP_ENV",
    "APP_VERSION",
    "HEALTHCHECK_TOKEN",
    "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
    "OTEL_EXPORTER_OTLP_HEADERS",
    "SENTRY_DSN",
    "WORKER_DATABASE_URL",
  ])("requires %s", (key) => {
    expect(() =>
      parseWorkflowsReadinessEnv(omitEnvironmentKey(hostedWorkflowsEnv, key)),
    ).toThrow();
  });

  it("accepts the local worker projection", () => {
    const environment = omitEnvironmentKey(
      omitEnvironmentKey(
        omitEnvironmentKey(
          localWorkflowsEnv,
          "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
        ),
        "OTEL_EXPORTER_OTLP_HEADERS",
      ),
      "SENTRY_DSN",
    );

    expect(parseWorkflowsReadinessEnv(environment)).toMatchObject({
      appEnv: "local",
      databaseUrl: localWorkflowsEnv.WORKER_DATABASE_URL,
    });
  });

  it("reports only an exact SND-06 capability enablement", () => {
    expect(
      parseWorkflowsReadinessEnv({
        ...hostedWorkflowsEnv,
        SND06_INACTIVE_CAMPAIGN_ENABLED: "1",
      }).snd06InactiveCampaignEnabled,
    ).toBe(true);
    for (const value of ["0", "true", " 1", "1 "]) {
      expect(() =>
        parseWorkflowsReadinessEnv({
          ...hostedWorkflowsEnv,
          SND06_INACTIVE_CAMPAIGN_ENABLED: value,
        }),
      ).toThrow(/SND06_INACTIVE_CAMPAIGN_ENABLED/);
    }
  });

  it("reports only an exact sending-release capability enablement", () => {
    expect(
      parseWorkflowsReadinessEnv({
        ...hostedWorkflowsEnv,
        SENDING_RELEASE_ENABLED: "1",
      }).sendingReleaseEnabled,
    ).toBe(true);
    for (const value of ["0", "true", " 1", "1 "]) {
      expect(() =>
        parseWorkflowsReadinessEnv({
          ...hostedWorkflowsEnv,
          SENDING_RELEASE_ENABLED: value,
        }),
      ).toThrow(/SENDING_RELEASE_ENABLED/);
    }
  });

  it("reports only an exact Instantly provider execution enablement", () => {
    expect(
      parseWorkflowsReadinessEnv({
        ...hostedWorkflowsEnv,
        INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
      }).instantlyProviderExecutionEnabled,
    ).toBe(true);
    for (const value of ["0", "true", " 1", "1 "]) {
      expect(() =>
        parseWorkflowsReadinessEnv({
          ...hostedWorkflowsEnv,
          INSTANTLY_PROVIDER_EXECUTION_ENABLED: value,
        }),
      ).toThrow(/INSTANTLY_PROVIDER_EXECUTION_ENABLED/u);
    }
  });

  it("reports only an exact Slack client-approval enablement", () => {
    expect(
      parseWorkflowsReadinessEnv({
        ...hostedWorkflowsEnv,
        SLACK_CLIENT_APPROVAL_ENABLED: "1",
      }).slackClientApprovalEnabled,
    ).toBe(true);
    for (const value of ["0", "true", " 1", "1 "]) {
      expect(() =>
        parseWorkflowsReadinessEnv({
          ...hostedWorkflowsEnv,
          SLACK_CLIENT_APPROVAL_ENABLED: value,
        }),
      ).toThrow(/SLACK_CLIENT_APPROVAL_ENABLED/u);
    }
  });

  it("reports only an exact contact-enrichment capability enablement", () => {
    expect(
      parseWorkflowsReadinessEnv({
        ...hostedWorkflowsEnv,
        CONTACT_ENRICHMENT_ENABLED: "1",
      }).contactEnrichmentEnabled,
    ).toBe(true);
    for (const value of ["0", "true", " 1", "1 "]) {
      expect(() =>
        parseWorkflowsReadinessEnv({
          ...hostedWorkflowsEnv,
          CONTACT_ENRICHMENT_ENABLED: value,
        }),
      ).toThrow(/CONTACT_ENRICHMENT_ENABLED/);
    }
  });
});
