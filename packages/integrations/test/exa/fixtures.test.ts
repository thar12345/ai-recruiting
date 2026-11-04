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

  it("hold only listed synthetic names and ids at every depth", () => {
    const allowedNames = new Set<string>([
      ...syntheticExaPeopleNames,
      ...syntheticExaCompanyNames,
      "Avery",
      "Quillfeather",
      "Blake",
      "Ottersby",
      "Synthetic Institute",
      "Fabricated College",
      "Series A",
      "Seed",
    ]);
    const walk = (
      value: unknown,
      visit: (key: string, leaf: unknown) => void,
    ) => {
      if (Array.isArray(value)) for (const item of value) walk(item, visit);
      else if (typeof value === "object" && value !== null)
        for (const [key, leaf] of Object.entries(value)) {
          visit(key, leaf);
          walk(leaf, visit);
        }
    };
    for (const fixture of [
      syntheticExaPeopleSearchResponse,
      syntheticExaCompanySearchResponse,
    ])
      walk(fixture, (key, leaf) => {
        if (typeof leaf !== "string") return;
        if (["name", "firstName", "lastName", "title"].includes(key)) {
          const generic = key === "title" && /Engineer/u.test(leaf);
          expect(generic || allowedNames.has(leaf)).toBe(true);
        }
        if (key === "id" && leaf !== "")
          expect(leaf).toMatch(
            /^(?:synthetic-|https:\/\/exa\.ai\/library\/synthetic-)/u,
          );
        if (key === "url")
          expect(leaf).toMatch(
            /^https:\/\/(?:linkedin\.com\/in\/synthetic-|[a-z-]+-synthetic\.example\.test)/u,
          );
      });
  });

  it("carry a clearly synthetic request id", () => {
    expect(syntheticExaPeopleSearchResponse.requestId).toMatch(/^synthetic-/u);
    expect(syntheticExaCompanySearchResponse.requestId).toMatch(/^synthetic-/u);
  });
});
