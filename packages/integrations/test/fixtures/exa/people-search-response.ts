/**
 * Documented, synthetic fixture shaped after the three owner-authorised
 * planning probes of 2026-10-30 (`POST /search`, `category: "people"`).
 * Every name, slug, id and company is invented; this is not a captured
 * response and proves only the shape the ticket recorded. It does not prove
 * that `entities` arrive without `contents`, nor any other request option.
 */
export const syntheticExaRequestId = "synthetic-exa-request-0001";

export const syntheticExaPeopleSearchResponse = {
  requestId: syntheticExaRequestId,
  costDollars: { total: 0.007 },
  results: [
    {
      id: "synthetic-temporary-result-1",
      url: "https://www.linkedin.com/in/synthetic-avery-quillfeather",
      title: "Avery Quillfeather",
      publishedDate: "2026-03-14T00:00:00.000Z",
      entities: [
        {
          type: "person",
          id: "synthetic-person-1",
          name: "Avery Quillfeather",
          firstName: "Avery",
          lastName: "Quillfeather",
          location: "Synthetic City, Nowhere",
          workHistory: [
            {
              title: "Staff Synthetic Engineer",
              location: "Synthetic City, Nowhere",
              dates: { from: "2025-01-01", to: null },
              company: {
                id: "synthetic-company-1",
                name: "Northwind Synthetic",
              },
            },
            {
              title: "Synthetic Engineer",
              location: null,
              dates: { from: "2021-06-01", to: "2024-12-01" },
              company: { id: "synthetic-company-2", name: "Contoso Synthetic" },
            },
          ],
          educationHistory: [
            {
              degree: "BSc Synthetic Studies",
              dates: { from: "2015", to: "2019" },
              institution: {
                id: "synthetic-school-1",
                name: "Synthetic Institute",
              },
            },
          ],
        },
      ],
    },
    {
      id: "synthetic-temporary-result-2",
      url: "https://linkedin.com/in/synthetic-blake-ottersby",
      title: "Blake Ottersby",
      publishedDate: null,
      entities: [
        {
          type: "person",
          id: "synthetic-person-2",
          name: "Blake Ottersby",
          firstName: "Blake",
          lastName: "Ottersby",
          location: null,
          workHistory: [],
          educationHistory: [],
        },
      ],
    },
    {
      id: "synthetic-temporary-result-3",
      url: "https://www.linkedin.com/in/synthetic-casey-mossgrove",
      title: "Casey Mossgrove",
      publishedDate: "2026-01-02T00:00:00.000Z",
    },
  ],
};

export const syntheticExaPeopleNames = [
  "Avery Quillfeather",
  "Blake Ottersby",
  "Casey Mossgrove",
] as const;
