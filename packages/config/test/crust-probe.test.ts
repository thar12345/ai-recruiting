import { describe, expect, it } from "vitest";
import { parseCrustProbeEnv } from "../src/internal/crust-probe-env.ts";

describe("manual Crust probe configuration", () => {
  it.each([{}, { CRUSTDATA_API_KEY: "" }])(
    "leaves missing configuration unavailable %#",
    (environment) => {
      expect(parseCrustProbeEnv(environment)).toEqual({});
    },
  );
  it("projects only the named credential without unrelated runtime secrets", () => {
    const result = parseCrustProbeEnv({
      CRUSTDATA_API_KEY: "synthetic-crust-key",
      DATABASE_URL: "synthetic-private-db",
      OPENAI_API_KEY: "synthetic-openai-key",
    });
    expect(result).toEqual({ apiKey: "synthetic-crust-key" });
    expect(Object.isFrozen(result)).toBe(true);
  });
  it("names malformed configuration without echoing its value", () => {
    expect(() => parseCrustProbeEnv({ CRUSTDATA_API_KEY: "   " })).toThrow(
      /CRUSTDATA_API_KEY/,
    );
  });
});
