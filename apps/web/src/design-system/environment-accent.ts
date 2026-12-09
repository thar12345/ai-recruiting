export type EnvironmentAccent = "local" | "production" | "staging";

/**
 * Names the deployment for the environment badges beside the wordmark. Every
 * environment shares one palette, so the badge is what tells staging and local
 * apart from production. Browser tests run the `test` environment on a developer
 * machine or CI, so they count as local. An unknown value names none and shows
 * no badge, so a build without public configuration still renders.
 */
export function environmentAccent(
  appEnv: string | undefined,
): EnvironmentAccent | undefined {
  switch (appEnv) {
    case "production":
      return "production";
    case "staging":
      return "staging";
    case "local":
    case "test":
      return "local";
    default:
      return undefined;
  }
}

// A literal read so Next.js inlines the deployment's value at build time.
export const deploymentEnvironmentAccent = environmentAccent(
  process.env.NEXT_PUBLIC_APP_ENV,
);
