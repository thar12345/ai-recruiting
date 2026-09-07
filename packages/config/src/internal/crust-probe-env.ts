import { z } from "zod";
import { optionalStringSchema, type Environment } from "./base.ts";
import { ConfigValidationError, issuesFromZod } from "./errors.ts";

const schema = z.object({ CRUSTDATA_API_KEY: optionalStringSchema });

export function parseCrustProbeEnv(
  environment: Environment,
): Readonly<{ apiKey?: string }> {
  const parsed = schema.safeParse({
    CRUSTDATA_API_KEY: environment.CRUSTDATA_API_KEY,
  });
  if (!parsed.success)
    throw new ConfigValidationError("crust-probe", issuesFromZod(parsed.error));
  return Object.freeze(
    parsed.data.CRUSTDATA_API_KEY === undefined
      ? {}
      : { apiKey: parsed.data.CRUSTDATA_API_KEY },
  );
}
