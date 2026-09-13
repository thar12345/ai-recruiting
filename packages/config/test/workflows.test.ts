import { describe, expect, it } from "vitest";

import { parseWorkflowsEnv } from "../src/internal/runtime-env.js";
import {
  hostedWorkflowsEnv,
  localWorkflowsEnv,
  omitEnvironmentKey,
} from "./fixtures.js";

const workflowsConfigKeys = [
  "a4StrategyAgentAiEnabled",
  "a4StrategyGenerationAiEnabled",
  "a4StrategyPoolProbeEnabled",
  "a5SourcingSearchEnabled",
  "a5CandidateScoringAiEnabled",
  "a5StrategyExpansionAiEnabled",
  "a5StrategyFeedbackReviewAiEnabled",
  "a5EmployerFactsEnabled",
  "a5CompanyEventsFeedEnabled",
  "a5RankedRouteEnabled",
  "a5SignalProbeEnabled",
  "a5CompanyCohortRouteEnabled",
  "a5PersonEnrichEnabled",
  "a5GithubEnrichEnabled",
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
  "otelExporterOtlpTracesEndpoint",
  "otelExporterOtlpHeaders",
  "otelServiceName",
  "openAiApiKey",
  "sentryDsn",
  "snd06InactiveCampaignEnabled",
  "sendingReleaseEnabled",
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
      a4StrategyAgentAiEnabled: false,
      a4StrategyGenerationAiEnabled: false,
      a4StrategyPoolProbeEnabled: false,
      a5SourcingSearchEnabled: false,
      a5CandidateScoringAiEnabled: false,
      a5StrategyExpansionAiEnabled: false,
      a5StrategyFeedbackReviewAiEnabled: false,
      a5EmployerFactsEnabled: false,
      a5CompanyEventsFeedEnabled: false,
      a5RankedRouteEnabled: false,
      a5SignalProbeEnabled: false,
      a5CompanyCohortRouteEnabled: false,
      a5PersonEnrichEnabled: false,
      a5GithubEnrichEnabled: false,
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

  it("defaults absent or empty A4 capability gates off", () => {
    const absent = parseWorkflowsEnv(hostedWorkflowsEnv);
    const empty = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A4_STRATEGY_AGENT_AI_ENABLED: "",
      A4_STRATEGY_GENERATION_AI_ENABLED: "",
    });

    expect(absent.a4StrategyAgentAiEnabled).toBe(false);
    expect(absent.a4StrategyGenerationAiEnabled).toBe(false);
    expect(empty.a4StrategyAgentAiEnabled).toBe(false);
    expect(empty.a4StrategyGenerationAiEnabled).toBe(false);
  });

  it("enables the A4 capability gates independently", () => {
    const generation = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A4_STRATEGY_GENERATION_AI_ENABLED: "1",
    });
    const agent = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A4_STRATEGY_AGENT_AI_ENABLED: "1",
    });

    expect(generation.a4StrategyGenerationAiEnabled).toBe(true);
    expect(generation.a4StrategyAgentAiEnabled).toBe(false);
    expect(agent.a4StrategyGenerationAiEnabled).toBe(false);
    expect(agent.a4StrategyAgentAiEnabled).toBe(true);
  });

  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects the non-literal A4 capability gate value %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          A4_STRATEGY_GENERATION_AI_ENABLED: value,
        }),
      ).toThrow(/A4_STRATEGY_GENERATION_AI_ENABLED/);
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          A4_STRATEGY_AGENT_AI_ENABLED: value,
        }),
      ).toThrow(/A4_STRATEGY_AGENT_AI_ENABLED/);
    },
  );

  it("defaults the A4 pool-probe gate off and accepts only literal one", () => {
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv).a4StrategyPoolProbeEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        A4_STRATEGY_POOL_PROBE_ENABLED: "",
      }).a4StrategyPoolProbeEnabled,
    ).toBe(false);
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A4_STRATEGY_POOL_PROBE_ENABLED: "1",
    });
    expect(enabled.a4StrategyPoolProbeEnabled).toBe(true);
    expect(enabled.a5SourcingSearchEnabled).toBe(false);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        A4_STRATEGY_POOL_PROBE_ENABLED: "true",
      }),
    ).toThrow(/A4_STRATEGY_POOL_PROBE_ENABLED/u);
  });

  it("defaults the A5 feedback-review gate off and accepts only literal one", () => {
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv).a5StrategyFeedbackReviewAiEnabled,
    ).toBe(false);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: "1",
      }).a5StrategyFeedbackReviewAiEnabled,
    ).toBe(true);
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: "",
      }).a5StrategyFeedbackReviewAiEnabled,
    ).toBe(false);
  });

  // An unset or blank gate is off; `0` is not an off value and fails
  // configuration validation like any other non-literal value.
  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects the non-literal A5 feedback-review gate value %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: value,
        }),
      ).toThrow(/A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED/u);
    },
  );

  it("defaults the A5 employer facts gate off and accepts only literal one", () => {
    expect(parseWorkflowsEnv(hostedWorkflowsEnv).a5EmployerFactsEnabled).toBe(
      false,
    );
    expect(
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        A5_EMPLOYER_FACTS_ENABLED: "1",
      }).a5EmployerFactsEnabled,
    ).toBe(true);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        A5_EMPLOYER_FACTS_ENABLED: "true",
      }),
    ).toThrow(/A5_EMPLOYER_FACTS_ENABLED/u);
  });

  it("defaults the A5 signal probe gate off and accepts only literal one", () => {
    expect(parseWorkflowsEnv(hostedWorkflowsEnv).a5SignalProbeEnabled).toBe(
      false,
    );
    expect(
      parseWorkflowsEnv({ ...hostedWorkflowsEnv, A5_SIGNAL_PROBE_ENABLED: "" })
        .a5SignalProbeEnabled,
    ).toBe(false);
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_SIGNAL_PROBE_ENABLED: "1",
    });
    expect(enabled.a5SignalProbeEnabled).toBe(true);
    expect(enabled.a5SourcingSearchEnabled).toBe(false);
    expect(enabled.a5EmployerFactsEnabled).toBe(false);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        A5_SIGNAL_PROBE_ENABLED: "true",
      }),
    ).toThrow(/A5_SIGNAL_PROBE_ENABLED/u);
  });

  it("defaults the A5 Person Enrich and GitHub gates off and accepts only literal one", () => {
    const defaults = parseWorkflowsEnv(hostedWorkflowsEnv);
    expect(defaults.a5PersonEnrichEnabled).toBe(false);
    expect(defaults.a5GithubEnrichEnabled).toBe(false);
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_PERSON_ENRICH_ENABLED: "1",
      A5_GITHUB_ENRICH_ENABLED: "1",
    });
    expect(enabled.a5PersonEnrichEnabled).toBe(true);
    expect(enabled.a5GithubEnrichEnabled).toBe(true);
    expect(enabled.a5SourcingSearchEnabled).toBe(false);
    expect(enabled.a5SignalProbeEnabled).toBe(false);
    for (const name of [
      "A5_PERSON_ENRICH_ENABLED",
      "A5_GITHUB_ENRICH_ENABLED",
    ] as const)
      expect(() =>
        parseWorkflowsEnv({ ...hostedWorkflowsEnv, [name]: "true" }),
      ).toThrow(new RegExp(name, "u"));
  });

  it("defaults the A5 ranked route gate off and accepts only literal one", () => {
    expect(parseWorkflowsEnv(hostedWorkflowsEnv).a5RankedRouteEnabled).toBe(
      false,
    );
    expect(
      parseWorkflowsEnv({ ...hostedWorkflowsEnv, A5_RANKED_ROUTE_ENABLED: "" })
        .a5RankedRouteEnabled,
    ).toBe(false);
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_RANKED_ROUTE_ENABLED: "1",
    });
    expect(enabled.a5RankedRouteEnabled).toBe(true);
    expect(enabled.a5SourcingSearchEnabled).toBe(false);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        A5_RANKED_ROUTE_ENABLED: "true",
      }),
    ).toThrow(/A5_RANKED_ROUTE_ENABLED/u);
  });

  it("defaults the A5 company cohort route gate off and accepts only literal one", () => {
    expect(
      parseWorkflowsEnv(hostedWorkflowsEnv).a5CompanyCohortRouteEnabled,
    ).toBe(false);
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_COMPANY_COHORT_ROUTE_ENABLED: "1",
    });
    expect(enabled.a5CompanyCohortRouteEnabled).toBe(true);
    expect(enabled.a5EmployerFactsEnabled).toBe(false);
    expect(enabled.a5RankedRouteEnabled).toBe(false);
    expect(enabled.a5SourcingSearchEnabled).toBe(false);
    expect(() =>
      parseWorkflowsEnv({
        ...hostedWorkflowsEnv,
        A5_COMPANY_COHORT_ROUTE_ENABLED: "true",
      }),
    ).toThrow(/A5_COMPANY_COHORT_ROUTE_ENABLED/u);
  });

  it("keeps the company events feed off and accepts only an HTTPS feed address", () => {
    const defaults = parseWorkflowsEnv(hostedWorkflowsEnv);
    expect(defaults.a5CompanyEventsFeedEnabled).toBe(false);
    expect(defaults.a5CompanyEventsFeedUrl).toBeUndefined();
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_COMPANY_EVENTS_FEED_ENABLED: "1",
      A5_COMPANY_EVENTS_FEED_URL: "https://feeds.example.test/layoffs.csv",
    });
    expect(enabled.a5CompanyEventsFeedEnabled).toBe(true);
    expect(enabled.a5CompanyEventsFeedUrl).toBe(
      "https://feeds.example.test/layoffs.csv",
    );
    for (const value of [
      "http://feeds.example.test/layoffs.csv",
      "https://user:secret@feeds.example.test/layoffs.csv",
      "not a url",
    ])
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          A5_COMPANY_EVENTS_FEED_URL: value,
        }),
      ).toThrow(/A5_COMPANY_EVENTS_FEED_URL/u);
  });

  it("defaults the A5 expansion gate off and accepts only the exact enabled value", () => {
    const absent = parseWorkflowsEnv(hostedWorkflowsEnv);
    const empty = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_STRATEGY_EXPANSION_AI_ENABLED: "",
    });
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_STRATEGY_EXPANSION_AI_ENABLED: "1",
    });

    expect(absent.a5StrategyExpansionAiEnabled).toBe(false);
    expect(empty.a5StrategyExpansionAiEnabled).toBe(false);
    expect(enabled.a5StrategyExpansionAiEnabled).toBe(true);
  });

  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects the non-literal A5 expansion gate value %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          A5_STRATEGY_EXPANSION_AI_ENABLED: value,
        }),
      ).toThrow(/A5_STRATEGY_EXPANSION_AI_ENABLED/);
    },
  );

  it("allows an A4 capability gate without the shared key", () => {
    const config = parseWorkflowsEnv({
      ...omitEnvironmentKey(hostedWorkflowsEnv, "OPENAI_API_KEY"),
      A4_STRATEGY_AGENT_AI_ENABLED: "1",
      A4_STRATEGY_GENERATION_AI_ENABLED: "1",
    });

    expect(config.openAiApiKey).toBeUndefined();
    expect(config.a4StrategyAgentAiEnabled).toBe(true);
    expect(config.a4StrategyGenerationAiEnabled).toBe(true);
  });

  it("defaults the A5 scoring gate off and accepts only the exact enabled value", () => {
    const absent = parseWorkflowsEnv(hostedWorkflowsEnv);
    const empty = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_CANDIDATE_SCORING_AI_ENABLED: "",
    });
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_CANDIDATE_SCORING_AI_ENABLED: "1",
    });

    expect(absent.a5CandidateScoringAiEnabled).toBe(false);
    expect(empty.a5CandidateScoringAiEnabled).toBe(false);
    expect(enabled.a5CandidateScoringAiEnabled).toBe(true);
  });

  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects the non-literal A5 scoring gate value %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          A5_CANDIDATE_SCORING_AI_ENABLED: value,
        }),
      ).toThrow(/A5_CANDIDATE_SCORING_AI_ENABLED/);
    },
  );

  it("defaults the A5 Search gate off and accepts only the exact enabled value", () => {
    const absent = parseWorkflowsEnv(hostedWorkflowsEnv);
    const empty = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_SOURCING_SEARCH_ENABLED: "",
    });
    const enabled = parseWorkflowsEnv({
      ...hostedWorkflowsEnv,
      A5_SOURCING_SEARCH_ENABLED: "1",
    });

    expect(absent.a5SourcingSearchEnabled).toBe(false);
    expect(empty.a5SourcingSearchEnabled).toBe(false);
    expect(enabled.a5SourcingSearchEnabled).toBe(true);
  });

  it.each(["0", "true", "false", " ", " 1", "1 "])(
    "rejects the non-literal A5 Search gate value %j",
    (value) => {
      expect(() =>
        parseWorkflowsEnv({
          ...hostedWorkflowsEnv,
          A5_SOURCING_SEARCH_ENABLED: value,
        }),
      ).toThrow(/A5_SOURCING_SEARCH_ENABLED/);
    },
  );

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
});
