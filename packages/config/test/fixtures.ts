export type EnvironmentFixture = Record<string, string | undefined>;

export const hostedWebPublicEnv = {
  NEXT_PUBLIC_APP_ENV: "staging",
  NEXT_PUBLIC_SENTRY_DSN: "https://public@example.invalid/1",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    "sb_publishable_0123456789abcdefghijklmnop",
  NEXT_PUBLIC_SUPABASE_URL: "https://staging-project.supabase.co",
} satisfies EnvironmentFixture;

export const localWebPublicEnv = {
  NEXT_PUBLIC_APP_ENV: "local",
  NEXT_PUBLIC_SENTRY_DSN: "https://public@example.invalid/1",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    "sb_publishable_0123456789abcdefghijklmnop",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
} satisfies EnvironmentFixture;

const sharedHostedEnv = {
  APP_ENV: "staging",
  APP_ORIGIN: "https://staging.provena.example",
  APP_VERSION: "0123456789abcdef0123456789abcdef01234567",
  HEALTHCHECK_TOKEN:
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  INNGEST_EVENT_KEY: "test-only-inngest-event-key",
  INTERNAL_SERVICE_TOKEN: "test-only-internal-service-token-long-enough",
  LOG_LEVEL: "info",
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://otel.example.invalid/v1/traces",
  OTEL_EXPORTER_OTLP_HEADERS: "authorization=test-only",
  SENTRY_DSN: "https://server@example.invalid/1",
} satisfies EnvironmentFixture;

export const hostedWebEnv = {
  ...sharedHostedEnv,
  ...hostedWebPublicEnv,
  DATABASE_URL:
    "postgresql://provena_web_login_blue.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
  OTEL_SERVICE_NAME: "provena-web",
  WORKFLOWS_INTERNAL_BASE_URL: "https://workflows-staging.provena.example",
  WORKFLOWS_ORIGIN: "https://workflows-staging.provena.example",
} satisfies EnvironmentFixture;

export const hostedWorkflowsEnv = {
  ...sharedHostedEnv,
  INNGEST_SIGNING_KEY: "test-only-inngest-signing-key",
  INNGEST_SIGNING_KEY_FALLBACK: "test-only-inngest-fallback-key",
  INSTANTLY_API_KEY: "test-only-instantly-api-key",
  INSTANTLY_WEBHOOK_SECRET: "test-only-instantly-webhook-secret",
  OTEL_SERVICE_NAME: "provena-workflows",
  OPENAI_API_KEY: "test-only-openai-key",
  WORKFLOWS_ORIGIN: "https://workflows-staging.provena.example",
  WORKER_DATABASE_URL:
    "postgresql://provena_worker_login_green.abcdefghijklmnopqrst:test-only@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require",
} satisfies EnvironmentFixture;

const sharedLocalEnv = {
  APP_ENV: "local",
  APP_ORIGIN: "http://127.0.0.1:3000",
  APP_VERSION: "local",
  HEALTHCHECK_TOKEN: "test-only-healthcheck-token",
  INNGEST_BASE_URL: "http://127.0.0.1:8288",
  INNGEST_DEV: "1",
  INNGEST_EVENT_KEY: "test-only-inngest-event-key",
  INTERNAL_SERVICE_TOKEN: "test-only-internal-token",
  LOG_LEVEL: "debug",
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "http://127.0.0.1:4318/v1/traces",
  OTEL_EXPORTER_OTLP_HEADERS: "authorization=test-only",
  SENTRY_DSN: "https://server@example.invalid/1",
} satisfies EnvironmentFixture;

export const localWebEnv = {
  ...sharedLocalEnv,
  ...localWebPublicEnv,
  DATABASE_URL:
    "postgresql://provena_web_login:test-only@127.0.0.1:54322/postgres",
  OTEL_SERVICE_NAME: "provena-web",
  WORKFLOWS_INTERNAL_BASE_URL: "http://127.0.0.1:3001",
  WORKFLOWS_ORIGIN: "http://127.0.0.1:3001",
} satisfies EnvironmentFixture;

export const localWorkflowsEnv = {
  ...sharedLocalEnv,
  INNGEST_SIGNING_KEY: "test-only-inngest-signing-key",
  OTEL_SERVICE_NAME: "provena-workflows",
  OPENAI_API_KEY: "test-only-openai-key",
  WORKFLOWS_ORIGIN: "http://127.0.0.1:3001",
  WORKER_DATABASE_URL:
    "postgresql://provena_worker_login:test-only@127.0.0.1:54322/postgres",
} satisfies EnvironmentFixture;

export function omitEnvironmentKey(
  environment: EnvironmentFixture,
  key: string,
): EnvironmentFixture {
  const result = { ...environment };
  delete result[key];
  return result;
}

export function renderThrownValue(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    const errorDetails =
      error instanceof Error
        ? [error.name, error.message, error.stack]
        : [String(error)];

    return [...errorDetails, JSON.stringify(error)].join("\n");
  }

  throw new Error("Expected the function to throw.");
}
