/**
 * Synthetic values in the live response shape observed from owner-authorised
 * `POST /search` calls (`category: "people"`; `contents.text` added later and
 * reported with no extra charge) reported on 2026-10-31. Every name, slug, id and company is invented; this is not a
 * captured response, and no real person's data belongs here. It proves only
 * the shape: attributes nested under `entities[0].properties`, raw LinkedIn
 * URLs without `www`, full `YYYY-MM-DD` work dates with `to: null` for a
 * current job, year-only education dates, and null employer or institution
 * ids. People results carry a `publishedDate` field in live responses; its
 * string form here, and the values of `resolvedSearchType` and `searchTime`,
 * are placeholders. A result that asked for `contents.text` carries a markdown
 * `text` that starts with a heading holding the person's name; its sections
 * here are invented prose.
 */

export const syntheticExaProfileMarkdown = `# Avery Quillfeather

## About
Avery builds synthetic outbound teams. She enjoys cold calling and her team beat quota. See [the profile](https://example.test/synthetic-avery) for more.

## Experience
### Staff Synthetic Engineer at Northwind Synthetic
Led synthetic outreach and outbound calls.

## Education
Graduated from Synthetic Institute in 2019.

## Social
https://linkedin.com/in/synthetic-avery-quillfeather
`;
export const syntheticExaRequestId = "synthetic-exa-request-0001";

export const syntheticExaPeopleSearchResponse = {
  requestId: syntheticExaRequestId,
  resolvedSearchType: "synthetic",
  searchTime: 1234.5,
  costDollars: { total: 0.007 },
  results: [
    {
      id: "synthetic-temporary-result-1",
      title: "Avery Quillfeather",
      publishedDate: "2026-03-14T00:00:00.000Z",
      url: "https://linkedin.com/in/synthetic-avery-quillfeather",
      image: "https://example.test/synthetic-image-1.png",
      text: syntheticExaProfileMarkdown,
      entities: [
        {
          id: "synthetic-person-1",
          type: "person",
          version: 1,
          properties: {
            name: "Avery Quillfeather",
            firstName: "Avery",
            lastName: "Quillfeather",
            location: "Synthetic City, Nowhere",
            research: null,
            workHistory: [
              {
                title: "Staff Synthetic Engineer",
                location: "Synthetic City, Nowhere",
                dates: { from: "2025-01-15", to: null },
                company: {
                  id: "synthetic-company-1",
                  name: "Northwind Synthetic",
                },
              },
              {
                title: "Synthetic Engineer",
                location: null,
                dates: { from: "2021-06-01", to: "2024-12-31" },
                company: { id: null, name: "Contoso Synthetic" },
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
              {
                degree: null,
                dates: { from: null, to: null },
                institution: { id: null, name: "Fabricated College" },
              },
            ],
          },
        },
      ],
    },
    {
      id: "synthetic-temporary-result-2",
      title: "Blake Ottersby",
      publishedDate: null,
      url: "https://linkedin.com/in/synthetic-blake-ottersby",
      image: null,
      entities: [
        {
          id: "synthetic-person-2",
          type: "person",
          version: 1,
          properties: {
            name: "Blake Ottersby",
            firstName: "Blake",
            lastName: "Ottersby",
            location: null,
            research: null,
            workHistory: [],
            educationHistory: [],
          },
        },
      ],
    },
    {
      id: "synthetic-temporary-result-3",
      title: "Casey Mossgrove",
      url: "https://linkedin.com/in/synthetic-casey-mossgrove",
      image: null,
    },
  ],
};

export const syntheticExaPeopleNames = [
  "Avery Quillfeather",
  "Blake Ottersby",
  "Casey Mossgrove",
] as const;
