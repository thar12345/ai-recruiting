import "server-only";
import { parseExaProbeEnv } from "./internal/exa-probe-env.ts";

function readEnvironment() {
  return { EXA_API_KEY: process.env.EXA_API_KEY };
}

/** Called only after explicit operator-mode selection; importing this module reads nothing. */
export function loadExaProbeConfig(): Readonly<{ apiKey?: string }> {
  return parseExaProbeEnv(readEnvironment());
}
