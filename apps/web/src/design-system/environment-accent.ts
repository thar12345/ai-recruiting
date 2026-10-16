export type EnvironmentAccent = "local" | "production" | "staging";

/**
 * Names the accent `globals.css` applies through `data-environment-accent`.
 * Browser tests run the `test` environment on a developer machine or CI, so
 * they share the local accent. An unknown value names no accent and leaves the
 * base colours, so a build without public configuration still renders.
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
