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

  it("coalesces repeated canonical sources after validating every observation", () => {
    const sources = [
      { title: "Synthetic profile", url: "https://research.example/company" },
      { title: "Another title", url: "https://Research.Example:443/company" },
      { url: "https://research.example/company" },
    ];
    const single = groundCompanyBrainResearch(
      output(),
      sources.slice(0, 1),
      companyBrainSections,
    );
    expect(
      groundCompanyBrainResearch(output(), sources, companyBrainSections),
    ).toEqual(single);
    expect(single.ok).toBe(true);
    for (const invalidSource of [
      { url: "https://127.0.0.1/private" },
      { url: "not-a-url" },
      { title: "person@example.com", url: "https://research.example/company" },
      { title: "x".repeat(301), url: "https://research.example/company" },
    ]) {
      expect(
        groundCompanyBrainResearch(
          output(),
          [...sources, invalidSource],
          companyBrainSections,
        ),
      ).toMatchObject({
        ok: false,
        error: { code: "company_brain_sources_invalid" },
      });
    }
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

  it("admits a citation of a consulted site's front page and no other unconsulted URL", () => {
    const consulted = [{ url: "https://research.example/company" }];
    const frontPage = output();
    frontPage.what_they_do.items[0]!.source_urls = [
      "https://Research.Example/",
      "https://research.example/company",
    ];
    const result = groundCompanyBrainResearch(
      frontPage,
      consulted,
      companyBrainSections,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items[0]?.sourceUrls).toEqual([
      "https://research.example/",
      "https://research.example/company",
    ]);
    expect(result.value.sources).toEqual([
      expect.objectContaining({ url: "https://research.example/company" }),
      {
        checksumInput: JSON.stringify({
          publisher: "research.example",
          title: "research.example",
          url: "https://research.example/",
        }),
        publisher: "research.example",
        title: "research.example",
        url: "https://research.example/",
      },
    ]);

    for (const unconsulted of [
      "https://research.example/other",
      "https://other.example/",
      "https://sub.research.example/",
    ]) {
      const cited = output();
      cited.what_they_do.items[0]!.source_urls = [unconsulted];
      expect(
        groundCompanyBrainResearch(cited, consulted, companyBrainSections),
      ).toMatchObject({
        error: { code: "company_brain_sources_invalid" },
        ok: false,
      });
    }
  });

  it("still rejects duplicate and invalid citations when consulted sources repeat", () => {
    const sources = [
      { url: "https://research.example/company" },
      { url: "https://Research.Example:443/company" },
    ];
    for (const citations of [
      [
        "https://research.example/company",
        "https://Research.Example:443/company",
      ],
      ["https://unconsulted.example/about"],
      ["https://127.0.0.1/private"],
      ["malformed"],
    ]) {
      const research = output();
      research.what_they_do.items[0]!.source_urls = citations;
      expect(
        groundCompanyBrainResearch(research, sources, companyBrainSections),
      ).toMatchObject({
        ok: false,
        error: { code: "company_brain_sources_invalid" },
      });
    }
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
