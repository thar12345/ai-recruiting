import "server-only";
import { parseExaProbeEnv } from "./internal/exa-probe-env.ts";

function readEnvironment() {
  return { EXA_API_KEY: process.env.EXA_API_KEY };
}

/** Called only after explicit operator-mode selection; importing this module reads nothing. */
export function loadExaProbeConfig(): Readonly<{ apiKey?: string }> {
  return parseExaProbeEnv(readEnvironment());
}

/** Preserve explicit empty process configuration instead of falling back to a file. */
export function loadExaProbeEnvironmentSelection(): Readonly<{
  selected: boolean;
  config: Readonly<{ apiKey?: string }>;
}> {
  const environment = readEnvironment();
  return Object.freeze({
    selected: environment.EXA_API_KEY !== undefined,
    config: parseExaProbeEnv(environment),
  });
}
