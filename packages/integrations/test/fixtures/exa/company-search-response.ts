/**
 * Documented, synthetic fixture shaped after the three owner-authorised
 * planning probes of 2026-10-30 (`POST /search`, `category: "company"`).
 * Every name and id is invented; this is not a captured response.
 */
export const syntheticExaCompanySearchResponse = {
  requestId: "synthetic-exa-request-0002",
  costDollars: { total: 0.007 },
  results: [
    {
      id: "synthetic-temporary-result-1",
      url: "https://northwind-synthetic.example.test",
      title: "Northwind Synthetic",
      entities: [
        {
          type: "company",
          id: "synthetic-company-1",
          name: "Northwind Synthetic",
          foundedYear: 2018,
          description: "A synthetic company used only in tests.",
          workforce: { total: 120 },
          headquarters: {
            address: "1 Synthetic Way",
            city: "Synthetic City",
            postalCode: "00000",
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
        },
      ],
    },
    {
      id: "synthetic-temporary-result-2",
      url: "https://contoso-synthetic.example.test",
      title: "Contoso Synthetic",
      entities: [
        {
          type: "company",
          id: "synthetic-company-2",
          name: "Contoso Synthetic",
          foundedYear: null,
          workforce: { total: null },
          headquarters: null,
          financials: null,
        },
      ],
    },
  ],
};

export const syntheticExaCompanyNames = [
  "Northwind Synthetic",
  "Contoso Synthetic",
] as const;
