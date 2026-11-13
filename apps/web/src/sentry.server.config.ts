import * as Sentry from "@sentry/nextjs";

import { scrubSentryEvent } from "@provena/observability/sentry";

const dsn = process.env.SENTRY_DSN;

Sentry.init({
  beforeSend: scrubSentryEvent,
  dsn,
  enableLogs: true,
  enabled: dsn !== undefined && dsn !== "",
  environment: process.env.APP_ENV,
  integrations: [
    Sentry.pinoIntegration(),
    // The agent chat turn runs on the AI SDK. Its prompts and answers are the
    // Member's words and candidate data, so neither may reach a Sentry span.
    Sentry.vercelAIIntegration({ recordInputs: false, recordOutputs: false }),
  ],
  release: process.env.APP_VERSION,
  sendDefaultPii: false,
  skipOpenTelemetrySetup: true,
});
