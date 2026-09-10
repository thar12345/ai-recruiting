import {
  parseWebServerEnv,
  parseWorkflowsEnv,
} from "./internal/runtime-env.ts";
import { freezeDefined, type Environment } from "./internal/base.ts";

const SHARED_TEST_ENV = {
  APP_ENV: "test",
  APP_VERSION: "test",
  APP_ORIGIN: "http://127.0.0.1:3000",
  LOG_LEVEL: "debug",
  INNGEST_DEV: "1",
  INNGEST_BASE_URL: "http://127.0.0.1:8288",
  INNGEST_EVENT_KEY: "fake-local-only",
  HEALTHCHECK_TOKEN: "fake-local-only",
  INTERNAL_SERVICE_TOKEN: "fake-local-only-internal-token",
} as const;

const WEB_TEST_ENV = {
  ...SHARED_TEST_ENV,
  WORKFLOWS_ORIGIN: "http://127.0.0.1:3001",
  WORKFLOWS_INTERNAL_BASE_URL: "http://127.0.0.1:3001",
  OTEL_SERVICE_NAME: "provena-web",
  NEXT_PUBLIC_APP_ENV: "test",
  NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "fake-local-only",
  DATABASE_URL:
    "postgresql://provena_web_login:fake-local-only@localhost:54322/postgres?sslmode=disable",
} as const;

const WORKFLOWS_TEST_ENV = {
  ...SHARED_TEST_ENV,
  WORKFLOWS_ORIGIN: "http://127.0.0.1:3001",
  OTEL_SERVICE_NAME: "provena-workflows",
  WORKER_DATABASE_URL:
    "postgresql://provena_worker_login:fake-local-only@localhost:54322/postgres?sslmode=disable",
  INNGEST_SIGNING_KEY: "fake-local-only",
} as const;

export function createWebTestEnv(overrides: Environment = {}): Environment {
  const environment = freezeDefined({
    ...WEB_TEST_ENV,
    ...overrides,
    APP_ENV: "test",
    NEXT_PUBLIC_APP_ENV: "test",
    OTEL_SERVICE_NAME: "provena-web",
  });

  parseWebServerEnv(environment);
  return environment;
}

export function createWorkflowsTestEnv(
  overrides: Environment = {},
): Environment {
  const environment = freezeDefined({
    ...WORKFLOWS_TEST_ENV,
    ...overrides,
    APP_ENV: "test",
    OTEL_SERVICE_NAME: "provena-workflows",
  });

  parseWorkflowsEnv(environment);
  return environment;
}
