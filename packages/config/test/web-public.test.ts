import { describe, expect, it } from "vitest";

import { parseWebPublicEnv } from "../src/internal/web-public-env.js";
import {
  hostedWebPublicEnv,
  localWebPublicEnv,
  omitEnvironmentKey,
} from "./fixtures.js";

const publicConfigKeys = [
  "appEnv",
  "sentryDsn",
  "supabasePublishableKey",
  "supabaseUrl",
].sort();

function legacyApiKey(role: "anon" | "service_role"): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ role })}.signature`;
}

describe("web public environment", () => {
  it("returns only the browser-safe, frozen configuration", () => {
    const config = parseWebPublicEnv({
      ...hostedWebPublicEnv,
      DATABASE_URL: "must-not-enter-the-browser-bundle",
      CRUSTDATA_API_KEY: "synthetic-private-crust-key",
      EXA_API_KEY: "synthetic-private-exa-key",
      PATH: "/usr/bin",
    });

    expect(Object.keys(config).sort()).toEqual(publicConfigKeys);
    expect(config).toEqual({
      appEnv: "staging",
      sentryDsn: "https://public@example.invalid/1",
      supabasePublishableKey: "sb_publishable_0123456789abcdefghijklmnop",
      supabaseUrl: "https://staging-project.supabase.co",
    });
    expect(JSON.stringify(config)).not.toContain("DATABASE_URL");
    expect(JSON.stringify(config)).not.toContain(
      "must-not-enter-the-browser-bundle",
    );
    expect(JSON.stringify(config)).not.toContain("synthetic-private-crust-key");
    expect(JSON.stringify(config)).not.toContain("CRUSTDATA_API_KEY");
    expect(JSON.stringify(config)).not.toContain("synthetic-private-exa-key");
    expect(JSON.stringify(config)).not.toContain("EXA_API_KEY");
    expect(Object.isFrozen(config)).toBe(true);
  });

  it("accepts the local loopback Supabase endpoint", () => {
    expect(parseWebPublicEnv(localWebPublicEnv).supabaseUrl).toBe(
      "http://127.0.0.1:54321",
    );
  });

  it("allows browser telemetry to be absent locally", () => {
    const config = parseWebPublicEnv(
      omitEnvironmentKey(localWebPublicEnv, "NEXT_PUBLIC_SENTRY_DSN"),
    );

    expect(config.sentryDsn).toBeUndefined();
  });

  it("accepts only browser-safe Supabase API key roles", () => {
    expect(
      parseWebPublicEnv({
        ...hostedWebPublicEnv,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: legacyApiKey("anon"),
      }).supabasePublishableKey,
    ).toBe(legacyApiKey("anon"));

    for (const unsafeKey of [
      "sb_secret_0123456789abcdefghijklmnop",
      legacyApiKey("service_role"),
      "not-a-supabase-key",
    ]) {
      expect(() =>
        parseWebPublicEnv({
          ...hostedWebPublicEnv,
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: unsafeKey,
        }),
      ).toThrow(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
    }
  });

  it("rejects unreviewed browser variables", () => {
    expect(() =>
      parseWebPublicEnv({
        ...hostedWebPublicEnv,
        NEXT_PUBLIC_DATABASE_URL: "must-not-be-public",
      }),
    ).toThrow(/NEXT_PUBLIC_DATABASE_URL/);
  });

  it("validates populated public Sentry DSNs in every environment", () => {
    expect(() =>
      parseWebPublicEnv({
        ...localWebPublicEnv,
        NEXT_PUBLIC_SENTRY_DSN: "not-a-url",
      }),
    ).toThrow(/NEXT_PUBLIC_SENTRY_DSN/);
    expect(() =>
      parseWebPublicEnv({
        ...hostedWebPublicEnv,
        NEXT_PUBLIC_SENTRY_DSN: "https://public:secret@example.invalid/1",
      }),
    ).toThrow(/NEXT_PUBLIC_SENTRY_DSN/);
  });

  it.each([
    "NEXT_PUBLIC_APP_ENV",
    "NEXT_PUBLIC_SENTRY_DSN",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "NEXT_PUBLIC_SUPABASE_URL",
  ])("requires %s", (key) => {
    expect(() =>
      parseWebPublicEnv(omitEnvironmentKey(hostedWebPublicEnv, key)),
    ).toThrow();
  });

  it.each([
    ["local", "https://staging-project.supabase.co"],
    ["test", "https://staging-project.supabase.co"],
    ["staging", "http://localhost:54321"],
    ["production", "http://127.0.0.1:54321"],
    ["staging", "https://127.0.0.2"],
    ["staging", "https://[::ffff:127.0.0.1]"],
    ["staging", "https://probe.localhost"],
  ])(
    "rejects a %s Supabase endpoint with the wrong transport or host",
    (appEnv, supabaseUrl) => {
      expect(() =>
        parseWebPublicEnv({
          ...hostedWebPublicEnv,
          NEXT_PUBLIC_APP_ENV: appEnv,
          NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
        }),
      ).toThrow();
    },
  );

  it.each([
    "https://staging-project.supabase.co/",
    "https://staging-project.supabase.co/path",
    "https://staging-project.supabase.co/.",
    "https://staging-project.supabase.co:443",
    "https://staging-project.supabase.co.",
    "https://staging-project.supabase.co?query=value",
    "not-a-url",
  ])("rejects a non-canonical Supabase URL: %s", (supabaseUrl) => {
    expect(() =>
      parseWebPublicEnv({
        ...hostedWebPublicEnv,
        NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      }),
    ).toThrow();
  });
});
