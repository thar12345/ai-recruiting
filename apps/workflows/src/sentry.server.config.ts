import * as Sentry from "@sentry/nextjs";

import { scrubSentryEvent } from "@provena/observability/sentry";

const dsn = process.env.SENTRY_DSN;

Sentry.init({
  beforeSend: scrubSentryEvent,
  dsn,
  enableLogs: true,
  enabled: dsn !== undefined && dsn !== "",
  environment: process.env.APP_ENV,
  integrations: [Sentry.pinoIntegration()],
  release: process.env.APP_VERSION,
  sendDefaultPii: false,
  skipOpenTelemetrySetup: true,
});
