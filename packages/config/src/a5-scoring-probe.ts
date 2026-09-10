import "server-only";

function readEnvironment() {
  return { OPENAI_API_KEY: process.env.OPENAI_API_KEY };
}

/** Manual A5 scoring selection; importing this module reads no secrets. */
export function loadA5ScoringEnvironmentSelection(): Readonly<{
  selected: boolean;
  config: Readonly<{ apiKey?: string }>;
}> {
  const environment = readEnvironment();
  const apiKey = environment.OPENAI_API_KEY;
  if (apiKey !== undefined && apiKey !== "" && /[\s$`]/u.test(apiKey))
    throw new Error("Invalid OPENAI_API_KEY configuration.");
  return Object.freeze({
    selected: apiKey !== undefined,
    config: Object.freeze(apiKey ? { apiKey } : {}),
  });
}
