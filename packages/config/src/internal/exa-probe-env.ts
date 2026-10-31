import { z } from "zod";
import { optionalStringSchema, type Environment } from "./base.ts";
import { ConfigValidationError, issuesFromZod } from "./errors.ts";

const schema = z.object({ EXA_API_KEY: optionalStringSchema });

export function parseExaProbeEnv(
  environment: Environment,
): Readonly<{ apiKey?: string }> {
  const parsed = schema.safeParse({ EXA_API_KEY: environment.EXA_API_KEY });
  if (!parsed.success)
    throw new ConfigValidationError("exa-probe", issuesFromZod(parsed.error));
  return Object.freeze(
    parsed.data.EXA_API_KEY === undefined
      ? {}
      : { apiKey: parsed.data.EXA_API_KEY },
  );
}
