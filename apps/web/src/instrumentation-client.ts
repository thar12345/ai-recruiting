import * as Sentry from "@sentry/nextjs";

import {
  privateDataCollection,
  scrubSentryEvent,
  scrubSentrySpan,
  scrubSentryTransaction,
} from "@provena/observability/sentry";

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const environment = process.env.NEXT_PUBLIC_APP_ENV;

// Sample page loads and navigations only where there is real traffic:
// staging is every visit, production a fifth, anything else none.
function tracesSampleRate(appEnvironment: string | undefined): number {
  if (appEnvironment === "production") return 0.2;
  if (appEnvironment === "staging") return 1;
  return 0;
}

function scrubOptions(): { ownOrigin: string | undefined } {
  return { ownOrigin: window.location.origin };
}

Sentry.init({
  beforeSend: scrubSentryEvent,
  // Standalone INP, LCP and layout-shift spans skip beforeSendTransaction.
  beforeSendSpan: (span) => scrubSentrySpan(span, scrubOptions()),
  beforeSendTransaction: (event) =>
    scrubSentryTransaction(event, scrubOptions()),
  dataCollection: privateDataCollection,
  dsn,
  enabled: dsn !== undefined && dsn !== "",
  environment,
  // Images load from other origins (Member avatars, candidate photos) and
  // their URLs can carry a token or a name, so they get no span.
  integrations: [
    Sentry.browserTracingIntegration({
      ignoreResourceSpans: ["resource.img", "resource.other"],
    }),
  ],
  sendDefaultPii: false,
  tracesSampleRate: tracesSampleRate(environment),
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
