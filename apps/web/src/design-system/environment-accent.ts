import type { WebPublicConfig } from "@provena/config/web-public";

export type EnvironmentAccent = "local" | "production" | "staging";

/**
 * Names the accent `globals.css` applies through `data-environment-accent`.
 * Browser tests run the `test` environment on a developer machine or CI, so
 * they share the local accent.
 */
export function environmentAccent(
  appEnv: WebPublicConfig["appEnv"],
): EnvironmentAccent {
  switch (appEnv) {
    case "production":
      return "production";
    case "staging":
      return "staging";
    case "local":
    case "test":
      return "local";
  }
}
