import { describe, expect, it } from "vitest";

import {
  companyBrainSections,
  groundCompanyBrainResearch,
  normalizeCompanyBrainSourceUrl,
} from "../src/index.js";

function output() {
  return {
    competitors: { coverage: "unknown" as const, items: [] },
    selling_points: { coverage: "unknown" as const, items: [] },
    stage_and_funding: { coverage: "unknown" as const, items: [] },
    talent_sources: { coverage: "unknown" as const, items: [] },
    what_they_do: {
      coverage: "supported" as const,
      items: [
        {
          source_urls: ["https://Research.Example:443/company"],
          text: "  Builds   synthetic workflow software. ",
        },
      ],
    },
  };
}

describe("Company Brain grounding", () => {
  it("normalizes safe consulted citations and derives a partial draft", () => {
    const result = groundCompanyBrainResearch(
      output(),
      [
        {
          title: "Synthetic company profile",
          url: "https://research.example/company",
        },
      ],
      companyBrainSections,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.contentState).toBe("partial");
    expect(result.value.items[0]).toMatchObject({
      section: "what_they_do",
      sourceUrls: ["https://research.example/company"],
      text: "Builds synthetic workflow software.",
    });
    expect(result.value.items[0]?.stableKey).toMatch(
      /^what_they_do:[0-9a-f]{16}$/u,
    );
  });

  it("rejects unconsulted, unsafe, and out-of-scope sources", () => {
    const unconsulted = output();
    unconsulted.what_they_do.items[0]!.source_urls = [
      "https://other.example/company",
    ];
    expect(
      groundCompanyBrainResearch(
        unconsulted,
        [{ url: "https://research.example/company" }],
        companyBrainSections,
      ),
    ).toMatchObject({
      error: { code: "company_brain_sources_invalid" },
      ok: false,
    });
    expect(
      normalizeCompanyBrainSourceUrl("https://127.0.0.1/private"),
    ).toBeNull();
    expect(
      normalizeCompanyBrainSourceUrl("https://203.0.113.8/private"),
    ).toBeNull();
    expect(
      normalizeCompanyBrainSourceUrl(
        "https://www.linkedin.com/in/synthetic-person",
      ),
    ).toBeNull();
    expect(
      groundCompanyBrainResearch(
        output(),
        [{ url: "https://research.example/company" }],
        ["competitor"],
      ),
    ).toMatchObject({
      error: { code: "company_brain_output_invalid" },
      ok: false,
    });
  });

  it("rejects obvious personal contact data", () => {
    const unsafe = output();
    unsafe.what_they_do.items[0]!.text = "Contact person@example.com";
    expect(
      groundCompanyBrainResearch(
        unsafe,
        [{ url: "https://research.example/company" }],
        companyBrainSections,
      ),
    ).toMatchObject({
      error: { code: "company_brain_output_invalid" },
      ok: false,
    });
  });
});
