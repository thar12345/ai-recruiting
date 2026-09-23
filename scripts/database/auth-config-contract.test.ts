import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const config = readFileSync(
  new URL("../../supabase/config.toml", import.meta.url),
  "utf8",
);

interface TomlSection {
  readonly body: string;
  readonly name: string;
}

function sections(source: string): readonly TomlSection[] {
  const headings = [...source.matchAll(/^\[([^\]\r\n]+)\][ \t]*$/gmu)];
  return headings.map((heading, index) => ({
    body: source.slice(
      (heading.index ?? 0) + heading[0].length,
      headings[index + 1]?.index ?? source.length,
    ),
    name: heading[1] ?? "",
  }));
}

function assignments(section: TomlSection): Readonly<Record<string, string>> {
  const entries = section.body
    .split(/\r?\n/gu)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .map((line) => {
      const match = /^([a-z][a-z0-9_]*)[ \t]*=[ \t]*(.+)$/u.exec(line);
      if (match === null) throw new Error("Invalid Auth config contract.");
      return [match[1] ?? "", match[2] ?? ""] as const;
    });
  if (new Set(entries.map(([key]) => key)).size !== entries.length) {
    throw new Error("Invalid Auth config contract.");
  }
  return Object.freeze(Object.fromEntries(entries));
}

test("keeps the local synthetic-session exception and Auth hook exact", () => {
  const authSections = sections(config).filter(({ name }) =>
    name.startsWith("auth"),
  );
  assert.deepEqual(
    authSections.map(({ name }) => name),
    [
      "auth",
      "auth.email",
      "auth.sms",
      "auth.rate_limit",
      "auth.external.google",
      "auth.hook.before_user_created",
    ],
  );

  const byName = new Map(
    authSections.map((section) => [section.name, assignments(section)]),
  );
  assert.deepEqual(byName.get("auth"), {
    additional_redirect_urls: '["http://127.0.0.1:3000/auth/callback"]',
    enable_anonymous_sign_ins: "false",
    enable_signup: "true",
    enabled: "true",
    site_url: '"http://127.0.0.1:3000"',
  });
  assert.deepEqual(byName.get("auth.email"), { enable_signup: "true" });
  assert.deepEqual(byName.get("auth.sms"), { enable_signup: "false" });
  assert.deepEqual(byName.get("auth.rate_limit"), {
    sign_in_sign_ups: "10000",
  });
  assert.deepEqual(byName.get("auth.external.google"), {
    client_id: '"env(SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID)"',
    enabled: "true",
    redirect_uri: '"http://127.0.0.1:54321/auth/v1/callback"',
    secret: '"env(SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET)"',
    skip_nonce_check: "false",
  });
  assert.deepEqual(byName.get("auth.hook.before_user_created"), {
    enabled: "true",
    uri: '"pg-functions://postgres/private/before_user_created"',
  });
});
