import { describe, expect, it } from "vitest";

import {
  assertWebDeploymentBoundary,
  assertWorkflowsDeploymentBoundary,
} from "../src/internal/environment-boundary.js";

const CONTROL_PLANE_ENVIRONMENT_NAMES = [
  "INNGEST_API_KEY",
  "SENTRY_AUTH_TOKEN",
  "SENTRY_ORG",
  "SENTRY_PROJECT",
  "SENTRY_WEB_DSN",
  "SENTRY_WEB_OTLP_TRACES_ENDPOINT",
  "SENTRY_WEB_OTLP_HEADERS",
  "SENTRY_WEB_PROJECT",
  "SENTRY_WORKFLOWS_DSN",
  "SENTRY_WORKFLOWS_OTLP_TRACES_ENDPOINT",
  "SENTRY_WORKFLOWS_OTLP_HEADERS",
  "SENTRY_WORKFLOWS_PROJECT",
  "SUPABASE_ACCESS_TOKEN",
  "SUPABASE_ORG_ID",
  "SUPABASE_PROJECT_REF",
  "PRODUCTION_SUPABASE_PROJECT_REF",
  "STAGING_SUPABASE_PROJECT_REF",
  "SUPABASE_REGION",
  "DIRECT_URL",
  "WEB_DATABASE_URL",
  "VERCEL_TOKEN",
  "VERCEL_ORG_ID",
  "VERCEL_WEB_PROJECT_ID",
  "VERCEL_WORKFLOWS_PROJECT_ID",
  "BACKUP_DATABASE_URL",
  "SUPABASE_STORAGE_S3_ENDPOINT",
  "SUPABASE_STORAGE_S3_REGION",
  "SUPABASE_STORAGE_S3_ACCESS_KEY_ID",
  "SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY",
  "AWS_BACKUP_ROLE_ARN",
  "AWS_RESTORE_ROLE_ARN",
  "AWS_BACKUP_BUCKET",
  "AWS_BACKUP_KMS_KEY_ARN",
  "DATASET_DATABASE_URL",
  "TRAINING_DATASET_PSEUDONYM_KEY",
] as const;

describe("deployment environment boundaries", () => {
  it("ignores ordinary operating-system and platform metadata", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", [
        "CI",
        "NODE_ENV",
        "PATH",
        "VERCEL_ENV",
        "VERCEL_REGION",
        "AWS_PROFILE",
        "AWS_REGION",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "CI",
        "NODE_ENV",
        "PATH",
        "VERCEL_ENV",
        "VERCEL_REGION",
        "AWS_PROFILE",
        "AWS_REGION",
      ]),
    ).not.toThrow();
  });

  it.each([
    "WORKER_DATABASE_URL",
    "INNGEST_SIGNING_KEY",
    "INNGEST_SIGNING_KEY_FALLBACK",
    "INSTANTLY_API_KEY",
    "INSTANTLY_WEBHOOK_SECRET",
    "CRUSTDATA_API_KEY",
    "EXA_API_KEY",
    "MARKET_REFRESH_ENABLED",
    "TALENT_INTELLIGENCE_ENABLED",
    "CONTACT_ENRICHMENT_ENABLED",
    "SND06_INACTIVE_CAMPAIGN_ENABLED",
  ])("rejects workflow-only %s from hosted web", (name) => {
    expect(() => assertWebDeploymentBoundary("staging", [name])).toThrow(name);
  });

  it("allows the market refresh gate on the workflows boundary only", () => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "MARKET_REFRESH_ENABLED",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("production", ["MARKET_REFRESH_ENABLED"]),
    ).toThrow("MARKET_REFRESH_ENABLED");
  });

  it("allows the talent intelligence gate on the workflows boundary only", () => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "TALENT_INTELLIGENCE_ENABLED",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("production", [
        "TALENT_INTELLIGENCE_ENABLED",
      ]),
    ).toThrow("TALENT_INTELLIGENCE_ENABLED");
  });

  it("allows the shared Sending release decision on both runtime boundaries", () => {
    expect(() =>
      assertWebDeploymentBoundary("staging", ["SENDING_RELEASE_ENABLED"]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "SENDING_RELEASE_ENABLED",
      ]),
    ).not.toThrow();
  });

  it("allows the shared Triage classifier decision on both runtime boundaries", () => {
    expect(() =>
      assertWebDeploymentBoundary("staging", ["TRIAGE_CLASSIFIER_ENABLED"]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "TRIAGE_CLASSIFIER_ENABLED",
      ]),
    ).not.toThrow();
  });

  it("allows the shared Triage reply-send decision on both runtime boundaries", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", ["TRIAGE_REPLY_SEND_ENABLED"]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("staging", [
        "TRIAGE_REPLY_SEND_ENABLED",
      ]),
    ).not.toThrow();
  });

  it("allows the shared Role personas decision on both runtime boundaries", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", [
        "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("staging", [
        "AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED",
      ]),
    ).not.toThrow();
  });

  it("allows the shared Slack client-approval decision and bot token on both runtime boundaries", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", [
        "SLACK_CLIENT_APPROVAL_ENABLED",
        "SLACK_BOT_TOKEN",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("staging", [
        "SLACK_CLIENT_APPROVAL_ENABLED",
        "SLACK_BOT_TOKEN",
      ]),
    ).not.toThrow();
  });

  it("keeps the interested-reply channel on the workflows boundary only", () => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "SLACK_INTERESTED_REPLY_CHANNEL_ID",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("production", [
        "SLACK_INTERESTED_REPLY_CHANNEL_ID",
      ]),
    ).toThrow(/SLACK_INTERESTED_REPLY_CHANNEL_ID/u);
  });

  it("allows OPENAI_API_KEY on both hosted boundaries", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", ["OPENAI_API_KEY"]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("staging", ["OPENAI_API_KEY"]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", ["OPENAI_API_KEY"]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("staging", ["OPENAI_API_KEY"]),
    ).not.toThrow();
  });

  it("allows the Calendly key and OAuth pair on both hosted boundaries", () => {
    const names = [
      "CALENDLY_TOKEN_ENCRYPTION_KEY",
      "CALENDLY_OAUTH_CLIENT_ID",
      "CALENDLY_OAUTH_CLIENT_SECRET",
    ];
    for (const appEnv of ["production", "staging"] as const) {
      expect(() => assertWebDeploymentBoundary(appEnv, names)).not.toThrow();
      expect(() =>
        assertWorkflowsDeploymentBoundary(appEnv, names),
      ).not.toThrow();
    }
  });

  it("allows the shared Slack signing secret on both hosted runtimes", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", ["SLACK_SIGNING_SECRET"]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", ["SLACK_SIGNING_SECRET"]),
    ).not.toThrow();
  });

  it("allows the web-only Triage inbox gate on hosted web", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", ["TRIAGE_INBOX_ENABLED"]),
    ).not.toThrow();
  });

  it("allows the web-only Exa search availability flag on hosted web", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", ["EXA_SEARCH_AVAILABLE"]),
    ).not.toThrow();
    expect(() =>
      assertWebDeploymentBoundary("staging", ["EXA_SEARCH_AVAILABLE"]),
    ).not.toThrow();
  });

  it.each([
    "DATABASE_URL",
    "WORKFLOWS_INTERNAL_BASE_URL",
    "TRIAGE_INBOX_ENABLED",
    "EXA_SEARCH_AVAILABLE",
  ])("rejects web-only %s from hosted workflows", (name) => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [name]),
    ).toThrow(name);
  });

  it("allows the public workflows origin on both server boundaries", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", ["WORKFLOWS_ORIGIN"]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", ["WORKFLOWS_ORIGIN"]),
    ).not.toThrow();
  });

  it("allows the connector origin on both hosted runtimes", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", ["MCP_PUBLIC_ORIGIN"]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", ["MCP_PUBLIC_ORIGIN"]),
    ).not.toThrow();
  });

  it.each(["MCP_CONNECT_ENABLED", "MCP_OAUTH_REDIRECT_ALLOWLIST"])(
    "allows %s on the workflows boundary only",
    (name) => {
      expect(() =>
        assertWorkflowsDeploymentBoundary("production", [name]),
      ).not.toThrow();
      expect(() => assertWebDeploymentBoundary("production", [name])).toThrow(
        name,
      );
    },
  );

  it("allows the shared internal service token on both hosted sides", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", ["INTERNAL_SERVICE_TOKEN"]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("production", [
        "INTERNAL_SERVICE_TOKEN",
      ]),
    ).not.toThrow();
  });

  it("rejects public variables from hosted workflows", () => {
    expect(() =>
      assertWorkflowsDeploymentBoundary("staging", [
        "NEXT_PUBLIC_SUPABASE_URL",
      ]),
    ).toThrow("NEXT_PUBLIC_SUPABASE_URL");
  });

  it("rejects an unreviewed public variable from web in every environment", () => {
    expect(() =>
      assertWebDeploymentBoundary("local", ["NEXT_PUBLIC_DATABASE_PASSWORD"]),
    ).toThrow("NEXT_PUBLIC_DATABASE_PASSWORD");
    expect(() =>
      assertWorkflowsDeploymentBoundary("test", [
        "NEXT_PUBLIC_DATABASE_PASSWORD",
      ]),
    ).toThrow("NEXT_PUBLIC_DATABASE_PASSWORD");
  });

  it("allows the reviewed public variables in web", () => {
    expect(() =>
      assertWebDeploymentBoundary("production", [
        "NEXT_PUBLIC_APP_ENV",
        "NEXT_PUBLIC_SENTRY_DSN",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        "NEXT_PUBLIC_SUPABASE_URL",
      ]),
    ).not.toThrow();
  });

  it("allows a shared fake harness in local and test", () => {
    expect(() =>
      assertWebDeploymentBoundary("local", [
        "WORKER_DATABASE_URL",
        "INNGEST_SIGNING_KEY",
      ]),
    ).not.toThrow();
    expect(() =>
      assertWorkflowsDeploymentBoundary("test", [
        "DATABASE_URL",
        "NEXT_PUBLIC_SUPABASE_URL",
        "WORKFLOWS_ORIGIN",
      ]),
    ).not.toThrow();
  });

  it.each(CONTROL_PLANE_ENVIRONMENT_NAMES)(
    "rejects control-plane variable %s from every runtime",
    (name) => {
      expect(() => assertWebDeploymentBoundary("local", [name])).toThrow(name);
      expect(() => assertWorkflowsDeploymentBoundary("test", [name])).toThrow(
        name,
      );
    },
  );
});
