import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: { bodySizeLimit: "2mb" },
  },
  logging: {
    incomingRequests: {
      // OAuth callback query values include one-time credentials and never belong in dev logs.
      ignore: [/^\/auth\/callback(?:[/?#]|$)/],
    },
  },
  transpilePackages: [
    "@provena/agent-tools",
    "@provena/application",
    "@provena/config",
    "@provena/contracts",
    "@provena/database",
    "@provena/domain",
    "@provena/integrations",
    "@provena/observability",
  ],
  typedRoutes: true,
};

const withNextIntl = createNextIntlPlugin({
  experimental: {
    createMessagesDeclaration: "./messages/en.json",
  },
});

const appVersion = process.env.APP_VERSION;

export default withSentryConfig(withNextIntl(nextConfig), {
  // Pin the release to the deployed commit so server and browser telemetry share it.
  ...(appVersion === undefined ? {} : { release: { name: appVersion } }),
  silent: true,
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
  telemetry: false,
  webpack: {
    treeshake: {
      removeDebugLogging: true,
    },
  },
});
