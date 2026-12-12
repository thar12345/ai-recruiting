import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PROVIDER_FREE_TEST_ENVIRONMENT_POLICY,
  PROVIDER_FREE_TEST_OVERRIDES,
  providerFreeTestEnvironment,
  providerFreeGithubCi,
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
      SND06_INACTIVE_CAMPAIGN_ENABLED: "",
      SENDING_RELEASE_ENABLED: "",
      SENDING_AUTHORITY_POLICY: "",
      SENDING_SCOPED_GRANT_ID: "",
      TRIAGE_REPLY_DRILL_SEND_ID: "",
      TRIAGE_REPLY_DRILL_EXPIRES_AT: "",
      CONTACT_ENRICHMENT_ENABLED: "",
      TRIAGE_CLASSIFIER_ENABLED: "",
      TRIAGE_REPLY_SEND_ENABLED: "",
      AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: "",
      INSTANTLY_API_KEY: "",
      INSTANTLY_PROVIDER_EXECUTION_ENABLED: "",
      INSTANTLY_WEBHOOK_SECRET: "",
      CRUSTDATA_API_KEY: "",
      EXA_API_KEY: "",
      MARKET_REFRESH_ENABLED: "",
      TALENT_INTELLIGENCE_ENABLED: "",
      MCP_CONNECT_ENABLED: "",
      OPENAI_API_KEY: "",
      SLACK_CLIENT_APPROVAL_ENABLED: "",
      SLACK_SIGNING_SECRET: "",
      HEYREACH_WORKSPACE_ID: "",
      HEYREACH_API_KEY: "",
      HEYREACH_CONNECTION_ENABLED: "",
      HEYREACH_PREPARATION_ENABLED: "",
      HEYREACH_INBOX_ENABLED: "",
      HEYREACH_CONTROLS_ENABLED: "",
      HEYREACH_DELIVERY_ENABLED: "",
      HEYREACH_MANUAL_REPLY_ENABLED: "",
      SLACK_BOT_TOKEN: "",
      SLACK_CORE_MEMBER_USER_IDS: "",
      SLACK_INTERESTED_REPLY_CHANNEL_ID: "",
      CALCOM_OAUTH_CLIENT_ID: "",
      CALCOM_OAUTH_CLIENT_SECRET: "",
      CALENDLY_OAUTH_CLIENT_ID: "",
      CALENDLY_OAUTH_CLIENT_SECRET: "",
      GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY: "",
      GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "",
      GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "",
      SLACK_BOOKING_ALERT_CHANNEL_ID: "",
      SLACK_SEARCH_REQUEST_CHANNEL_ID: "",
    });
    const inherited = createWorkflowsTestEnv({
      SND06_INACTIVE_CAMPAIGN_ENABLED: "1",
      SENDING_RELEASE_ENABLED: "1",
      CONTACT_ENRICHMENT_ENABLED: "1",
      TRIAGE_CLASSIFIER_ENABLED: "1",
      TRIAGE_REPLY_SEND_ENABLED: "1",
      AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED: "1",
      INSTANTLY_API_KEY: "synthetic-instantly-key",
      INSTANTLY_PROVIDER_EXECUTION_ENABLED: "1",
      INSTANTLY_WEBHOOK_SECRET: "synthetic-instantly-webhook-secret",
      CRUSTDATA_API_KEY: "synthetic-crust-key",
      EXA_API_KEY: "synthetic-exa-key",
      MARKET_REFRESH_ENABLED: "1",
      TALENT_INTELLIGENCE_ENABLED: "1",
      MCP_CONNECT_ENABLED: "1",
      MCP_PUBLIC_ORIGIN: "http://127.0.0.1:3001",
      MCP_OAUTH_REDIRECT_ALLOWLIST:
        "https://claude.ai/api/mcp/auth_callback,http://localhost/callback",
      OPENAI_API_KEY: "synthetic-openai-key",
      SLACK_CLIENT_APPROVAL_ENABLED: "1",
      HEYREACH_WORKSPACE_ID: "123456",
      HEYREACH_API_KEY: "synthetic-heyreach-key",
      HEYREACH_CONNECTION_ENABLED: "1",
      HEYREACH_PREPARATION_ENABLED: "1",
      HEYREACH_INBOX_ENABLED: "1",
      HEYREACH_CONTROLS_ENABLED: "1",
      HEYREACH_DELIVERY_ENABLED: "1",
      HEYREACH_MANUAL_REPLY_ENABLED: "1",
      SLACK_BOT_TOKEN: "synthetic-slack-bot-token",
      SLACK_CORE_MEMBER_USER_IDS: "U0THARTEST1,U0HAYKTEST1,U0SHIVAMTEST1",
      SLACK_INTERESTED_REPLY_CHANNEL_ID: "C0INTERNAL1",
      SLACK_SEARCH_REQUEST_CHANNEL_ID: "C0SEARCH1",
      SLACK_SIGNING_SECRET: "synthetic-slack-signing-secret",
      CALENDLY_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
      CALENDLY_OAUTH_CLIENT_ID: "synthetic-calendly-client",
      CALENDLY_OAUTH_CLIENT_SECRET: "synthetic-calendly-secret",
    });
    const isolated = providerFreeTestEnvironment({
      ...inherited,
      TRIAGE_REPLY_DRILL_SEND_ID: "00000000-0000-4000-8000-000000000001",
      TRIAGE_REPLY_DRILL_EXPIRES_AT: "2026-09-19T12:20:00.000Z",
    });
    const parsed = parseWorkflowsEnv(isolated);

    expect(inherited.OPENAI_API_KEY).toBe("synthetic-openai-key");
    expect(isolated).toMatchObject(PROVIDER_FREE_TEST_OVERRIDES);
    expect(parsed.heyReachWorkspaceId).toBeUndefined();
    expect(parsed.heyReachApiKey).toBeUndefined();
    expect(parsed.heyReachConnectionEnabled).toBe(false);
    expect(parsed.heyReachPreparationEnabled).toBe(false);
    expect(parsed.heyReachInboxEnabled).toBe(false);
    expect(parsed.heyReachControlsEnabled).toBe(false);
    expect(parsed.heyReachDeliveryEnabled).toBe(false);
    expect(parsed.heyReachManualReplyEnabled).toBe(false);
    expect(parsed.openAiApiKey).toBeUndefined();
    expect(parsed.mcpConnect).toBeUndefined();
    expect(parsed.calendlyOAuth).toBeUndefined();
    expect(parsed.calendlyTokenEncryptionKey).toBe(
      inherited.CALENDLY_TOKEN_ENCRYPTION_KEY,
    );
    expect(isolated.MCP_PUBLIC_ORIGIN).toBe("http://127.0.0.1:3001");
    expect(parsed.instantlyApiKey).toBeUndefined();
    expect(parsed.instantlyProviderExecutionEnabled).toBe(false);
    expect(parsed.crustDataApiKey).toBeUndefined();
    expect(inherited.CRUSTDATA_API_KEY).toBe("synthetic-crust-key");
    expect(parsed.exaApiKey).toBeUndefined();
    expect(inherited.EXA_API_KEY).toBe("synthetic-exa-key");
    expect(parsed.snd06InactiveCampaignEnabled).toBe(false);
    expect(parsed.sendingReleaseEnabled).toBe(false);
    expect(parsed.contactEnrichmentEnabled).toBe(false);
    expect(parsed.autonomousSourcingRolePersonasEnabled).toBe(false);
    expect(parsed.triageClassifierEnabled).toBe(false);
    expect(parsed.triageReplySendEnabled).toBe(false);
    expect(parsed.marketRefreshEnabled).toBe(false);
    expect(parsed.talentIntelligenceEnabled).toBe(false);
    expect(parsed.slackClientApprovalEnabled).toBe(false);
    expect(parsed.slackBotToken).toBeUndefined();
    expect(parsed.slackSearchRequestChannelId).toBeUndefined();
    expect(parsed.slackCoreMemberUserIds).toEqual([]);
    expect(inherited.SLACK_BOT_TOKEN).toBe("synthetic-slack-bot-token");
  });
});

describe("disposable GitHub runner admission", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("requires both exact GitHub Actions and CI markers", () => {
    for (const [ci, github, allowed] of [
      [undefined, undefined, false],
      ["true", undefined, false],
      [undefined, "true", false],
      ["1", "true", false],
      ["true", "false", false],
      ["true", "true", true],
    ] as const) {
      vi.stubEnv("CI", ci);
      vi.stubEnv("GITHUB_ACTIONS", github);
      expect(providerFreeGithubCi()).toBe(allowed);
    }
  });
});
