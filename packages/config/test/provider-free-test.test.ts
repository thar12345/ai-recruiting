import { describe, expect, it } from "vitest";

import {
  PROVIDER_FREE_TEST_ENVIRONMENT_POLICY,
  PROVIDER_FREE_TEST_OVERRIDES,
  providerFreeTestEnvironment,
  providerFreeTestPolicyCovers,
} from "../src/provider-free-test.ts";
import {
  parseWorkflowsEnv,
  WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES,
} from "../src/internal/runtime-env.ts";
import { createWorkflowsTestEnv } from "../src/test.ts";

describe("provider-free test environment", () => {
  it("classifies every workflows variable and rejects an unclassified addition", () => {
    expect(
      providerFreeTestPolicyCovers(
        WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES,
        PROVIDER_FREE_TEST_ENVIRONMENT_POLICY,
      ),
    ).toBe(true);
    expect(
      providerFreeTestPolicyCovers(
        [...WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES, "FUTURE_PROVIDER_KEY"],
        PROVIDER_FREE_TEST_ENVIRONMENT_POLICY,
      ),
    ).toBe(false);
  });

  it("blanks every reviewed provider credential and gate", () => {
    expect(PROVIDER_FREE_TEST_OVERRIDES).toEqual({
      A4_STRATEGY_AGENT_AI_ENABLED: "",
      A4_STRATEGY_GENERATION_AI_ENABLED: "",
      A4_STRATEGY_POOL_PROBE_ENABLED: "",
      SND06_INACTIVE_CAMPAIGN_ENABLED: "",
      SENDING_RELEASE_ENABLED: "",
      CONTACT_ENRICHMENT_ENABLED: "",
      A5_SOURCING_SEARCH_ENABLED: "",
      A5_CANDIDATE_SCORING_AI_ENABLED: "",
      A5_STRATEGY_EXPANSION_AI_ENABLED: "",
      A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: "",
      A5_EMPLOYER_FACTS_ENABLED: "",
      A5_COMPANY_EVENTS_FEED_ENABLED: "",
      A5_COMPANY_EVENTS_FEED_URL: "",
      A5_SIGNAL_PROBE_ENABLED: "",
      A5_PERSON_ENRICH_ENABLED: "",
      A5_GITHUB_ENRICH_ENABLED: "",
      A5_RANKED_ROUTE_ENABLED: "",
      A5_COMPANY_COHORT_ROUTE_ENABLED: "",
      INSTANTLY_API_KEY: "",
      INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
      INSTANTLY_WEBHOOK_SECRET: "",
      CRUSTDATA_API_KEY: "",
      OPENAI_API_KEY: "",
    });
    const inherited = createWorkflowsTestEnv({
      A4_STRATEGY_AGENT_AI_ENABLED: "1",
      A4_STRATEGY_GENERATION_AI_ENABLED: "1",
      A4_STRATEGY_POOL_PROBE_ENABLED: "1",
      SND06_INACTIVE_CAMPAIGN_ENABLED: "1",
      SENDING_RELEASE_ENABLED: "1",
      CONTACT_ENRICHMENT_ENABLED: "1",
      A5_SOURCING_SEARCH_ENABLED: "1",
      A5_CANDIDATE_SCORING_AI_ENABLED: "1",
      A5_STRATEGY_EXPANSION_AI_ENABLED: "1",
      A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED: "1",
      A5_EMPLOYER_FACTS_ENABLED: "1",
      A5_COMPANY_EVENTS_FEED_ENABLED: "1",
      A5_COMPANY_EVENTS_FEED_URL: "https://feeds.example.test/layoffs.csv",
      A5_SIGNAL_PROBE_ENABLED: "1",
      A5_PERSON_ENRICH_ENABLED: "1",
      A5_GITHUB_ENRICH_ENABLED: "1",
      A5_RANKED_ROUTE_ENABLED: "1",
      A5_COMPANY_COHORT_ROUTE_ENABLED: "1",
      INSTANTLY_API_KEY: "synthetic-instantly-key",
      INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
      INSTANTLY_WEBHOOK_SECRET: "synthetic-instantly-webhook-secret",
      CRUSTDATA_API_KEY: "synthetic-crust-key",
      OPENAI_API_KEY: "synthetic-openai-key",
    });
    const isolated = providerFreeTestEnvironment(inherited);
    const parsed = parseWorkflowsEnv(isolated);

    expect(inherited.OPENAI_API_KEY).toBe("synthetic-openai-key");
    expect(isolated).toMatchObject(PROVIDER_FREE_TEST_OVERRIDES);
    expect(parsed.openAiApiKey).toBeUndefined();
    expect(parsed.instantlyApiKey).toBeUndefined();
    expect(parsed.instantlyProviderExecutionEnabled).toBe(false);
    expect(parsed.crustDataApiKey).toBeUndefined();
    expect(inherited.CRUSTDATA_API_KEY).toBe("synthetic-crust-key");
    expect(parsed.a4StrategyAgentAiEnabled).toBe(false);
    expect(parsed.a4StrategyGenerationAiEnabled).toBe(false);
    expect(parsed.a4StrategyPoolProbeEnabled).toBe(false);
    expect(parsed.snd06InactiveCampaignEnabled).toBe(false);
    expect(parsed.sendingReleaseEnabled).toBe(false);
    expect(parsed.contactEnrichmentEnabled).toBe(false);
    expect(parsed.a5SourcingSearchEnabled).toBe(false);
    expect(parsed.a5CandidateScoringAiEnabled).toBe(false);
    expect(parsed.a5StrategyExpansionAiEnabled).toBe(false);
    expect(parsed.a5StrategyFeedbackReviewAiEnabled).toBe(false);
    expect(parsed.a5EmployerFactsEnabled).toBe(false);
    expect(parsed.a5CompanyEventsFeedEnabled).toBe(false);
    expect(parsed.a5CompanyEventsFeedUrl).toBeUndefined();
    expect(parsed.a5SignalProbeEnabled).toBe(false);
    expect(parsed.a5RankedRouteEnabled).toBe(false);
    expect(parsed.a5CompanyCohortRouteEnabled).toBe(false);
  });
});
