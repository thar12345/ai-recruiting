import { describe, expect, it } from "vitest";
import { parseExaProbeEnv } from "../src/internal/exa-probe-env.ts";

describe("manual Exa probe configuration", () => {
  it.each([{}, { EXA_API_KEY: "" }])(
    "leaves missing configuration unavailable %#",
    (environment) => {
      expect(parseExaProbeEnv(environment)).toEqual({});
    },
  );
  it("projects only the named credential without unrelated runtime secrets", () => {
    const result = parseExaProbeEnv({
      EXA_API_KEY: "synthetic-exa-key",
      DATABASE_URL: "synthetic-private-db",
      OPENAI_API_KEY: "synthetic-openai-key",
      CRUSTDATA_API_KEY: "synthetic-crust-key",
    });
    expect(result).toEqual({ apiKey: "synthetic-exa-key" });
    expect(Object.isFrozen(result)).toBe(true);
  });
  it("names malformed configuration without echoing its value", () => {
    expect(() => parseExaProbeEnv({ EXA_API_KEY: "   " })).toThrow(
      /EXA_API_KEY/,
    );
  });
});
