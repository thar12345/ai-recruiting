import "server-only";
import { parseCrustProbeEnv } from "./internal/crust-probe-env.ts";
export { loadA5ScoringEnvironmentSelection } from "./a5-scoring-probe.ts";

function readEnvironment() {
  return { CRUSTDATA_API_KEY: process.env.CRUSTDATA_API_KEY };
}

/** Called only after explicit operator-mode selection; importing this module reads nothing. */
export function loadCrustProbeConfig(): Readonly<{ apiKey?: string }> {
  return parseCrustProbeEnv(readEnvironment());
}

/** Preserve explicit empty process configuration instead of falling back to a file. */
export function loadCrustProbeEnvironmentSelection(): Readonly<{
  selected: boolean;
  config: Readonly<{ apiKey?: string }>;
}> {
  const environment = readEnvironment();
  return Object.freeze({
    selected: environment.CRUSTDATA_API_KEY !== undefined,
    config: parseCrustProbeEnv(environment),
  });
}
