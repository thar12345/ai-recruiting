import * as Sentry from "@sentry/nextjs";

import { scrubSentryEvent } from "@provena/observability/sentry";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

Sentry.init({
  beforeSend: scrubSentryEvent,
  dsn,
  enabled: dsn !== undefined && dsn !== "",
  environment: process.env.NEXT_PUBLIC_APP_ENV,
  sendDefaultPii: false,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
