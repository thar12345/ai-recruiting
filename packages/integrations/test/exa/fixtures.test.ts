import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { interpretExaPeopleSearchResponse } from "@provena/integrations/exa/contract";

import {
  syntheticExaCompanyNames,
  syntheticExaCompanySearchResponse,
} from "../fixtures/exa/company-search-response.ts";
import {
  syntheticExaPeopleNames,
  syntheticExaPeopleSearchResponse,
} from "../fixtures/exa/people-search-response.ts";

vi.mock("server-only", () => ({}));

const FIXTURE_DIRECTORY = join(import.meta.dirname, "..", "fixtures", "exa");
const EXPECTED_FIXTURES = [
  "company-search-response.ts",
  "people-search-response.ts",
];
const REDACTION_MARKER = "<redacted";
const ADDRESS_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/gu;
const SYNTHETIC_LINKEDIN_SLUG = /^synthetic-[a-z-]+$/u;

describe("Exa fixtures", () => {
  it("are exactly the reviewed set", () => {
    expect(readdirSync(FIXTURE_DIRECTORY).sort()).toEqual(EXPECTED_FIXTURES);
  });

  it.each(EXPECTED_FIXTURES)("%s is synthetic and sanitised", (name) => {
    const text = readFileSync(join(FIXTURE_DIRECTORY, name), "utf8");
    expect(text).not.toContain(REDACTION_MARKER);
    expect(text).toMatch(/synthetic/iu);
    for (const address of text.match(ADDRESS_PATTERN) ?? [])
      expect(address.endsWith("@example.test")).toBe(true);
    expect(text).not.toMatch(/\d[\d -]{11,}\d/u);
  });

  it("name only the listed synthetic people and slugs", () => {
    const interpreted = interpretExaPeopleSearchResponse(
      syntheticExaPeopleSearchResponse,
    );
    if (!interpreted.ok) throw new Error("fixture must parse");
    const names = new Set<string>(syntheticExaPeopleNames);
    for (const row of interpreted.value) {
      expect(names.has(row.title ?? "")).toBe(true);
      expect(names.has(row.entity?.name ?? row.title ?? "")).toBe(true);
      const slug = new URL(row.url ?? "").pathname.replace("/in/", "");
      expect(slug).toMatch(SYNTHETIC_LINKEDIN_SLUG);
    }
    const companies = new Set<string>(syntheticExaCompanyNames);
    for (const result of syntheticExaCompanySearchResponse.results)
      expect(companies.has(result.title)).toBe(true);
  });

  it("carry a clearly synthetic request id", () => {
    expect(syntheticExaPeopleSearchResponse.requestId).toMatch(/^synthetic-/u);
    expect(syntheticExaCompanySearchResponse.requestId).toMatch(/^synthetic-/u);
  });
});
