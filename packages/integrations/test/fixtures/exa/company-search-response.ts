/**
 * Synthetic values in the live response shape observed from owner-authorised
 * `POST /search` calls (`category: "company"`, no `contents`) reported on
 * 2026-10-31. Every name and id is invented; this is not a captured response.
 * It proves only the shape: attributes nested under `entities[0].properties`,
 * URL-form entity ids, `financials` that can be null, a null funding total, a
 * null latest round or round amount, an always-null postal code, a
 * `description` that can be absent, and extra keys the adapter must ignore
 * (`revenueAnnual`, `webTraffic`).
 */
export const syntheticExaCompanySearchResponse = {
  requestId: "synthetic-exa-request-0002",
  resolvedSearchType: "synthetic",
  searchTime: 987.6,
  costDollars: { total: 0.007 },
  results: [
    {
      id: "synthetic-temporary-result-1",
      title: "Northwind Synthetic",
      url: "https://northwind-synthetic.example.test",
      image: null,
      entities: [
        {
          id: "https://exa.ai/library/synthetic-aaaa/synthetic-bbbb",
          type: "company",
          version: 1,
          properties: {
            name: "Northwind Synthetic",
            foundedYear: 2018,
            description: "A synthetic company used only in tests.",
            workforce: { total: 120 },
            headquarters: {
              address: "1 Synthetic Way",
              city: "Synthetic City",
              postalCode: null,
              country: "Nowhere",
            },
            financials: {
              revenueAnnual: 5_000_000,
              fundingTotal: 12_000_000,
              fundingLatestRound: {
                name: "Series A",
                date: "2024-05-01",
                amount: 9_000_000,
              },
            },
            webTraffic: { monthlyVisits: 1000 },
          },
        },
      ],
    },
    {
      id: "synthetic-temporary-result-2",
      title: "Contoso Synthetic",
      url: "https://contoso-synthetic.example.test",
      image: null,
      entities: [
        {
          id: "https://exa.ai/library/synthetic-cccc/synthetic-dddd",
          type: "company",
          version: 1,
          properties: {
            name: "Contoso Synthetic",
            foundedYear: null,
            workforce: { total: null },
            headquarters: null,
            financials: null,
          },
        },
      ],
    },
    {
      id: "synthetic-temporary-result-3",
      title: "Fabrikam Synthetic",
      url: "https://fabrikam-synthetic.example.test",
      image: null,
      entities: [
        {
          id: "https://exa.ai/library/synthetic-eeee/synthetic-ffff",
          type: "company",
          version: 1,
          properties: {
            name: "Fabrikam Synthetic",
            foundedYear: 2020,
            workforce: { total: 8 },
            headquarters: {
              address: null,
              city: "Synthetic City",
              postalCode: null,
              country: null,
            },
            financials: {
              revenueAnnual: null,
              fundingTotal: null,
              fundingLatestRound: { name: "Seed", date: null, amount: null },
            },
          },
        },
      ],
    },
    {
      id: "synthetic-temporary-result-4",
      title: "Litware Synthetic",
      url: "https://litware-synthetic.example.test",
      image: null,
      entities: [
        {
          id: "https://exa.ai/library/synthetic-gggg/synthetic-hhhh",
          type: "company",
          version: 1,
          properties: {
            name: "Litware Synthetic",
            foundedYear: 2016,
            workforce: { total: 40 },
            headquarters: null,
            financials: { fundingTotal: 3_000_000, fundingLatestRound: null },
          },
        },
      ],
    },
  ],
};

export const syntheticExaCompanyNames = [
  "Northwind Synthetic",
  "Contoso Synthetic",
  "Fabrikam Synthetic",
  "Litware Synthetic",
] as const;
