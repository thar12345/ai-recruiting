import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: { bodySizeLimit: "2mb" },
  },
  outputFileTracingRoot: path.resolve(__dirname, "../.."),
  outputFileTracingIncludes: {
    "/": ["../../landing-page/index.html"],
    "/intelligence": ["../../landing-page/intelligence/index.html"],
    "/landing-assets/*": [
      "../../landing-page/site.js",
      "../../landing-page/styles.css",
      "../../landing-page/intelligence/site.js",
      "../../landing-page/intelligence/styles.css",
      "../../landing-page/assets/*",
    ],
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
