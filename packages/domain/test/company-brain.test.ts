import { describe, expect, it } from "vitest";

import {
  companyBrainSections,
  companyBrainLegacySections,
  groundCompanyBrainResearch,
  normalizeCompanyBrainSourceUrl,
} from "../src/index.js";

function output() {
  return {
    customers_and_business_model: { coverage: "unknown" as const, items: [] },
    technology_and_engineering: { coverage: "unknown" as const, items: [] },
    growth_and_momentum: { coverage: "unknown" as const, items: [] },
    founders_and_team: { coverage: "unknown" as const, items: [] },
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

  it("retains the exact five-section historic grounding contract", () => {
    const {
      customers_and_business_model,
      technology_and_engineering,
      growth_and_momentum,
      founders_and_team,
      ...legacy
    } = output();
    expect([
      customers_and_business_model,
      technology_and_engineering,
      growth_and_momentum,
      founders_and_team,
    ]).toHaveLength(4);
    const result = groundCompanyBrainResearch(
      legacy,
      [{ url: "https://research.example/company" }],
      companyBrainLegacySections,
      1,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(JSON.parse(result.value.canonicalContent).coverage).toHaveLength(5);
    expect(
      groundCompanyBrainResearch(
        legacy,
        [{ url: "https://research.example/company" }],
        companyBrainSections,
        3,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "company_brain_output_invalid" },
    });
  });

  it("keeps an empty nine-section search result empty without admitting uncited positive claims", () => {
    const unknown = { coverage: "unknown" as const, items: [] };
    const research = {
      competitors: unknown,
      selling_points: unknown,
      stage_and_funding: unknown,
      talent_sources: unknown,
      what_they_do: unknown,
      customers_and_business_model: unknown,
      technology_and_engineering: unknown,
      growth_and_momentum: unknown,
      founders_and_team: unknown,
    };
    const result = groundCompanyBrainResearch(
      research,
      [],
      companyBrainSections,
      3,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.contentState).toBe("empty");
    expect(result.value.items).toEqual([]);
    expect(result.value.sources).toEqual([]);
    expect(
      groundCompanyBrainResearch(output(), [], companyBrainSections, 3),
    ).toMatchObject({
      ok: false,
      error: { code: "company_brain_sources_invalid" },
    });
    const {
      customers_and_business_model,
      technology_and_engineering,
      growth_and_momentum,
      founders_and_team,
      ...legacy
    } = research;
    expect([
      customers_and_business_model,
      technology_and_engineering,
      growth_and_momentum,
      founders_and_team,
    ]).toHaveLength(4);
    expect(
      groundCompanyBrainResearch(legacy, [], companyBrainLegacySections, 1),
    ).toMatchObject({
      ok: false,
      error: { code: "company_brain_sources_invalid" },
    });
  });

  it("validates more than 100 observations but persists only cited sources for nine-section research", () => {
    const sources = [
      { url: "https://research.example/company", title: "Cited company" },
      ...Array.from({ length: 120 }, (_, i) => ({
        url: `https://research.example/page-${i}`,
        title: `Observed page ${i}`,
      })),
    ];
    const research = output();
    research.what_they_do.items[0]!.source_urls = [
      "https://research.example/company",
      "https://research.example/",
    ];
    const result = groundCompanyBrainResearch(
      research,
      sources,
      companyBrainSections,
      3,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.sources.map((source) => source.url)).toEqual([
      "https://research.example/company",
      "https://research.example/",
    ]);
    expect(result.value.sources[0]?.title).toBe("Cited company");
    for (const badUrl of [
      "https://research.example/unobserved",
      "https://different.example/",
    ]) {
      research.what_they_do.items[0]!.source_urls = [badUrl];
      expect(
        groundCompanyBrainResearch(research, sources, companyBrainSections, 3),
      ).toMatchObject({
        ok: false,
        error: { code: "company_brain_sources_invalid" },
      });
    }
    expect(
      groundCompanyBrainResearch(
        output(),
        [...sources, { url: "not-a-url" }],
        companyBrainSections,
        3,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "company_brain_sources_invalid" },
    });
    const {
      customers_and_business_model,
      technology_and_engineering,
      growth_and_momentum,
      founders_and_team,
      ...legacy
    } = output();
    expect([
      customers_and_business_model,
      technology_and_engineering,
      growth_and_momentum,
      founders_and_team,
    ]).toHaveLength(4);
    expect(
      groundCompanyBrainResearch(
        legacy,
        sources,
        companyBrainLegacySections,
        1,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "company_brain_sources_invalid" },
    });
  });

  it("bounds v3 cited sources through each item's five-citation contract", () => {
    const research = output();
    const sources = Array.from({ length: 6 }, (_, i) => ({
      url: `https://research.example/page-${i}`,
    }));
    research.what_they_do.items[0]!.source_urls = sources.map(
      (source) => source.url,
    );
    expect(
      groundCompanyBrainResearch(research, sources, companyBrainSections, 3),
    ).toMatchObject({
      ok: false,
      error: { code: "company_brain_sources_invalid" },
    });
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

  it("resolves analytics-only citation differences to the exact recorded page", () => {
    const recorded =
      "https://research.example/company?article=1&utm_source=linkedin&trk=feed";
    const research = output();
    research.what_they_do.items[0]!.source_urls = [
      "https://research.example/company?article=1",
    ];
    const result = groundCompanyBrainResearch(
      research,
      [{ url: recorded }],
      companyBrainSections,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items[0]?.sourceUrls).toEqual([recorded]);
    expect(result.value.sources.map((source) => source.url)).toEqual([
      recorded,
    ]);
    expect(result.value.canonicalContent).toContain(recorded);
  });

  it("does not treat a different document, host or content query as a tracking alias", () => {
    for (const cited of [
      "https://research.example/company?article=2",
      "https://research.example/other?article=1",
      "https://other.example/company?article=1",
      "https://research.example/company?article=1&ref=other",
    ]) {
      const research = output();
      research.what_they_do.items[0]!.source_urls = [cited];
      expect(
        groundCompanyBrainResearch(
          research,
          [{ url: "https://research.example/company?article=1&trk=feed" }],
          companyBrainSections,
        ),
      ).toMatchObject({
        ok: false,
        error: { code: "company_brain_sources_invalid" },
      });
    }
  });

  it("rejects two citations that resolve to the same recorded page", () => {
    const research = output();
    research.what_they_do.items[0]!.source_urls = [
      "https://research.example/company",
      "https://research.example/company?utm_source=other",
    ];
    expect(
      groundCompanyBrainResearch(
        research,
        [{ url: "https://research.example/company?trk=feed" }],
        companyBrainSections,
      ),
    ).toMatchObject({
      ok: false,
      error: { code: "company_brain_sources_invalid" },
    });
  });

  it.each([1, 2])(
    "keeps schema %i citations exact despite tracking parameters",
    (version) => {
      const research = output();
      research.what_they_do.items[0]!.source_urls = [
        "https://research.example/company",
      ];
      expect(
        groundCompanyBrainResearch(
          research,
          [{ url: "https://research.example/company?trk=feed" }],
          companyBrainLegacySections,
          version,
        ),
      ).toMatchObject({
        ok: false,
        error: { code: "company_brain_sources_invalid" },
      });
    },
  );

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
