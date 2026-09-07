import "server-only";
import { parseCrustProbeEnv } from "./internal/crust-probe-env.ts";

function readEnvironment() {
  return { CRUSTDATA_API_KEY: process.env.CRUSTDATA_API_KEY };
}

/** Called only after explicit operator-mode selection; importing this module reads nothing. */
export function loadCrustProbeConfig(): Readonly<{ apiKey?: string }> {
  return parseCrustProbeEnv(readEnvironment());
}
