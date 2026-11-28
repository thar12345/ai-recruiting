// @vitest-environment node

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { sampleCompanies, sampleRoles } from "./shared";

const directory = fileURLToPath(new URL(".", import.meta.url));

// Read as text so a screen's own sample-data file is covered without editing
// this test, including those in subfolders such as chat/. The test files
// themselves are skipped.
const sources = readdirSync(directory, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
  .map((name) => ({
    name,
    text: readFileSync(path.join(directory, name), "utf8"),
  }));

function matches(pattern: RegExp): readonly [string, string][] {
  return sources.flatMap(({ name, text }) =>
    [...text.matchAll(pattern)].map((match): [string, string] => [
      name,
      match[0],
    ]),
  );
}

describe("the /v2 sample data", () => {
  it("finds the shared records", () => {
    expect(sources.map((source) => source.name)).toContain("shared.ts");
  });

  it("uses only reserved example email domains", () => {
    const emails = matches(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu);

    expect(emails.length).toBeGreaterThan(0);
    for (const [name, email] of emails) {
      expect(email, name).toMatch(/@(?:[\w-]+\.)*example(?:\.com)?$/iu);
    }
  });

  it("uses only reserved phone ranges", () => {
    const phones = matches(/\+?\d[\d ()-]{7,}\d/gu);

    for (const [name, phone] of phones) {
      expect(phone.replace(/[ ()-]/gu, ""), name).toMatch(
        /^(?:\+?44|0)?7700900\d{3}$|^(?:\+?1)?555?01\d{2}$|^(?:\+?49)?30901820\d*$/u,
      );
    }
  });

  it("points social links at sample handles", () => {
    const links = matches(
      /https?:\/\/(?:www\.)?(?:linkedin\.com|x\.com|twitter\.com)[^\s"'`]*/giu,
    );

    for (const [name, link] of links) {
      expect(link, name).toMatch(/provena[-_]sample/iu);
    }
  });

  it("has no hex colour, which belongs to the registered tokens", () => {
    expect(matches(/#[0-9a-f]{6}\b/giu)).toEqual([]);
  });

  it("gives every role a company that exists", () => {
    const companyIds = new Set<string>(sampleCompanies.map(({ id }) => id));

    for (const role of sampleRoles) {
      expect(companyIds.has(role.companyId), role.id).toBe(true);
    }
  });

  it("leaves Harbor with no roles", () => {
    const owners: readonly string[] = sampleRoles.map((role) => role.companyId);

    expect(owners).not.toContain("harbor");
  });
});
