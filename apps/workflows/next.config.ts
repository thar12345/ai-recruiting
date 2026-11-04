import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

const nextConfig: NextConfig = {
  transpilePackages: [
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

const appVersion = process.env.APP_VERSION;

export default withSentryConfig(nextConfig, {
  // Pin the release to the deployed commit so Sentry groups telemetry by it.
  ...(appVersion === undefined ? {} : { release: { name: appVersion } }),
  silent: true,
  sourcemaps: {
    deleteSourcemapsAfterUpload: true,
  },
  telemetry: false,
  webpack: {
    treeshake: {
      removeDebugLogging: true,
      removeTracing: true,
    },
  },
});
