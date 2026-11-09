import { describe, expect, it } from "vitest";

import {
  sourcingProfileV5Schema,
  sourcingRunScoredRowSchema,
} from "@provena/contracts";

import {
  normalizeExaSearchRow,
  normalizeExaSearchRows,
} from "../src/sourcing-run-normalizer.ts";
import type {
  ExaPersonEntity,
  ExaSourcingRunSearchRow,
} from "../src/sourcing-run-search-port.ts";

const entity = (overrides: Partial<ExaPersonEntity> = {}): ExaPersonEntity => ({
  educationHistory: [
    {
      dates: { from: "2012", to: "2016" },
      degree: "BSc Synthetic Studies",
      institution: { id: "synthetic-school-1", name: "Synthetic University" },
    },
  ],
  firstName: "Avery",
  id: "synthetic-person-1",
  lastName: "Quillfeather",
  location: "Synthetic City, Nowhere",
  name: "Avery Quillfeather",
  workHistory: [
    {
      company: { id: "synthetic-company-1", name: "Northwind Synthetic" },
      dates: { from: "2025-03-01", to: "2026-01-01" },
      location: "Synthetic City, Nowhere",
      title: "SDR",
    },
    {
      company: { id: "synthetic-company-1", name: "Northwind Synthetic" },
      dates: { from: "2026-01-01", to: null },
      location: "Synthetic City, Nowhere",
      title: "Senior SDR",
    },
  ],
  ...overrides,
});

const row = (
  overrides: Partial<ExaSourcingRunSearchRow> = {},
): ExaSourcingRunSearchRow => ({
  entity: entity(),
  image: null,
  publishedDate: "2026-03-14T00:00:00.000Z",
  text: null,
  title: "Avery Quillfeather",
  url: "https://www.linkedin.com/in/synthetic-avery-quillfeather",
  ...overrides,
});

async function accepted(raw: ExaSourcingRunSearchRow, rank = 1) {
  const result = await normalizeExaSearchRow(raw, rank);
  if (!result.accepted) throw new Error(`quarantined: ${result.reason}`);
  return result.row;
}

describe("normalizeExaSearchRow", () => {
  it("keeps a plain headline from the named profile preamble, including profiles without current employment", async () => {
    const normalized = await accepted(
      row({
        entity: entity({ workHistory: [] }),
        text: "# Avery Quillfeather\n\nConsumer | Tech\n\n## About\nBuilds products.",
      }),
    );
    expect(normalized.headline).toBe("Consumer | Tech");
    expect(normalized.profileJson).toMatchObject({
      headline: "Consumer | Tech",
    });
    expect(normalized.currentCompanyName).toBeNull();
    expect(normalized.currentTitle).toBeNull();
  });

  it("uses the current title and employer when the profile has no headline", async () => {
    expect((await accepted(row())).headline).toBe(
      "Senior SDR at Northwind Synthetic",
    );
  });

  it("does not present another person's text, sections, multiple preamble lines, or a past job as the headline", async () => {
    for (const text of [
      "# Someone Else\n\nFounder\n\n## About\nText",
      "# Avery Quillfeather\n\n## About\nFounder",
      "# Avery Quillfeather\n\nFirst line\nSecond line\n\n## About\nText",
      "# Avery Quillfeather\n\n[Website](https://example.test)\n\n## About\nText",
      "# Avery Quillfeather\n\nCall +1 415 555 0100\n\n## About\nText",
      "# Avery Quillfeather\n\nEmail avery@example.test\n\n## About\nText",
      "# Avery Quillfeather\n\nGrowth\uD800\n\n## About\nText",
      "# Avery Quillfeather\n\nGrowth\u007F\n\n## About\nText",
    ]) {
      const normalized = await accepted(
        row({
          entity: entity({ workHistory: [entity().workHistory[0]!] }),
          text,
        }),
      );
      expect(normalized.headline).toBeNull();
      expect(normalized.profileJson).not.toHaveProperty("headline");
    }
  });

  it("changes the snapshot checksum when only its headline changes", async () => {
    const first = await accepted(
      row({ text: "# Avery Quillfeather\n\nSales leader\n\n## About\nText" }),
    );
    const second = await accepted(
      row({ text: "# Avery Quillfeather\n\nGrowth leader\n\n## About\nText" }),
    );
    expect(first.contentChecksum).not.toBe(second.contentChecksum);
  });
  it("builds a v5 profile field by field", async () => {
    const normalized = await accepted(row());
    expect(normalized.profileJson).toEqual({
      currentCompanyName: "Northwind Synthetic",
      currentEmployment: [
        {
          employerName: "Northwind Synthetic",
          endDate: null,
          location: "Synthetic City, Nowhere",
          providerCompanyId: "synthetic-company-1",
          startDate: { precision: "month", value: "2026-01" },
          title: "Senior SDR",
        },
      ],
      currentTitle: "Senior SDR",
      exaPersonId: "synthetic-person-1",
      firstName: "Avery",
      fullName: "Avery Quillfeather",
      headline: "Senior SDR at Northwind Synthetic",
      linkedinUrl: "https://www.linkedin.com/in/synthetic-avery-quillfeather",
      location: "Synthetic City, Nowhere",
      observedAt: "2026-03-14T00:00:00.000Z",
      pastEmployment: [
        {
          employerName: "Northwind Synthetic",
          endDate: { precision: "month", value: "2026-01" },
          location: "Synthetic City, Nowhere",
          providerCompanyId: "synthetic-company-1",
          startDate: { precision: "month", value: "2025-03" },
          title: "SDR",
        },
      ],
      schemaVersion: 5,
      schools: [
        {
          degree: "BSc Synthetic Studies",
          endYear: 2016,
          name: "Synthetic University",
          startYear: 2012,
        },
      ],
    });
    expect(
      sourcingProfileV5Schema.safeParse(normalized.profileJson).success,
    ).toBe(true);
    expect(normalized).toMatchObject({
      currentCompanyName: "Northwind Synthetic",
      currentTitle: "Senior SDR",
      firstName: "Avery",
      headline: "Senior SDR at Northwind Synthetic",
      lastName: "Quillfeather",
      linkedinUrl: "https://www.linkedin.com/in/synthetic-avery-quillfeather",
      photoUrl: null,
      providerPersonId: "synthetic-person-1",
      providerRank: 1,
    });
    expect(normalized.contentChecksum).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("keeps a person's photo on the row and in the saved profile", async () => {
    const photoUrl = "https://media.licdn.com/dms/image/synthetic/photo.jpg";
    const normalized = await accepted(row({ image: photoUrl }));
    expect(normalized.photoUrl).toBe(photoUrl);
    expect(normalized.profileJson).toMatchObject({ photoUrl });
    expect(
      sourcingProfileV5Schema.safeParse(normalized.profileJson).success,
    ).toBe(true);
  });

  it.each([
    ["the shared silhouette", "https://static.licdn.com/aero-v1/sc/h/ghost"],
    ["a plain http picture", "http://media.licdn.com/dms/image/synthetic.jpg"],
    ["something that is not a URL", "not a url"],
    ["no picture", null],
  ])("saves no photo for %s", async (_name, image) => {
    const normalized = await accepted(row({ image }));
    expect(normalized.photoUrl).toBeNull();
    expect(normalized.profileJson).not.toHaveProperty("photoUrl");
  });

  it("produces a row the scored-row schema accepts once it carries evidence", async () => {
    const normalized = await accepted(row());
    const scored = {
      ...normalized,
      band: "hidden",
      checklistEvidence: {
        closeness: 0,
        evaluatorVersion: 2,
        judgement: { state: "none" },
        profileSchemaVersion: 5,
        provider: "exa",
        requirements: [],
        schemaVersion: 7,
      },
      matchRank: null,
      matchScore: null,
      signalScores: {
        criteria: [],
        facts: {
          tenure: { averageMonths: null, currentMonths: null, employers: 0 },
          trajectory: { label: "unknown", promotions: 0, spanMonths: null },
        },
        judgementPending: 0,
        schemaVersion: 1,
      },
    };
    expect(sourcingRunScoredRowSchema.safeParse(scored).success).toBe(true);
  });

  it("canonicalises the LinkedIn URL the way suppression does", async () => {
    for (const url of [
      "https://fr.linkedin.com/in/Synthetic-Avery-Quillfeather/",
      "linkedin.com/in/synthetic-avery-quillfeather?trk=public_profile",
      "https://www.linkedin.com/in/SYNTHETIC-avery-quillfeather/details/",
    ]) {
      expect((await accepted(row({ url }))).linkedinUrl).toBe(
        "https://www.linkedin.com/in/synthetic-avery-quillfeather",
      );
    }
  });

  it("reads the current role from the latest-starting open stint, the first listed on a tie", async () => {
    const open = (title: string, from: string | null) => ({
      company: { id: "c", name: `Employer of ${title}` },
      dates: { from, to: null },
      location: null,
      title,
    });
    const normalized = await accepted(
      row({
        entity: entity({
          workHistory: [
            open("Undated", null),
            open("Earlier", "2020-01-01"),
            open("First of the latest", "2024-06-01"),
            open("Second of the latest", "2024-06-01"),
          ],
        }),
      }),
    );
    expect(normalized.currentTitle).toBe("First of the latest");
    expect(normalized.currentCompanyName).toBe(
      "Employer of First of the latest",
    );
  });

  it("reads a history with no dates as past, and leaves the current role empty", async () => {
    const normalized = await accepted(
      row({
        entity: entity({
          workHistory: [
            {
              company: { id: "c", name: "Undated Co" },
              dates: null,
              location: null,
              title: "Analyst",
            },
          ],
        }),
      }),
    );
    expect(normalized.currentTitle).toBeNull();
    expect(normalized.currentCompanyName).toBeNull();
    expect(
      (normalized.profileJson as { pastEmployment: unknown[] }).pastEmployment,
    ).toHaveLength(1);
  });

  it("falls back to the full name for the given and family names", async () => {
    const normalized = await accepted(
      row({ entity: entity({ firstName: null, lastName: null }) }),
    );
    expect(normalized).toMatchObject({
      firstName: "Avery",
      lastName: "Quillfeather",
    });
  });

  it("carries only a date it can read: a bad publishedDate is null, a year outside the range is absent", async () => {
    const normalized = await accepted(
      row({
        entity: entity({
          educationHistory: [
            {
              dates: { from: "1850", to: "soon" },
              degree: null,
              institution: { id: null, name: "Old School" },
            },
          ],
        }),
        publishedDate: "last Tuesday",
      }),
    );
    const profile = normalized.profileJson as {
      observedAt: string | null;
      schools: unknown[];
    };
    expect(profile.observedAt).toBeNull();
    expect(profile.schools).toEqual([
      { degree: null, endYear: null, name: "Old School", startYear: null },
    ]);
  });

  it("never copies a key the entity or row carries beyond the ones it reads", async () => {
    const normalized = await accepted(
      row({
        entity: {
          ...entity(),
          email: "avery@example.test",
          phone: "+1 555 0100",
        } as ExaPersonEntity,
      }),
    );
    const serialized = JSON.stringify(normalized);
    expect(serialized).not.toContain("avery@example.test");
    expect(serialized).not.toContain("555 0100");
  });

  describe("profile text for the judge", () => {
    const markdown = `# Avery Quillfeather

## About
Avery runs synthetic outbound teams. She loves cold calling. See [the page](https://example.test/avery).

## Experience
### Senior SDR at Northwind Synthetic
Made outbound calls to prospects every day.

## Education
Graduated from Synthetic University in 2016.

## Social
https://linkedin.com/in/synthetic-avery-quillfeather
`;

    it("stores only the scrubbed About and Experience on the v5 profile", async () => {
      const normalized = await accepted(row({ text: markdown }));
      const profile = normalized.profileJson as { profileText?: string };
      expect(profile.profileText).toBe(
        "## About\nthis person runs synthetic outbound teams. They loves cold calling. See the page.\n\n## Experience\n### Senior SDR at Northwind Synthetic\nMade outbound calls to prospects every day.",
      );
      expect(
        sourcingProfileV5Schema.safeParse(normalized.profileJson).success,
      ).toBe(true);
      expect(profile.profileText).not.toMatch(
        /Avery|Quillfeather|example\.test|Graduated|linkedin/iu,
      );
    });

    it("omits the key, and keeps the profile otherwise identical, when there is no text", async () => {
      const without = await accepted(row());
      const empty = await accepted(row({ text: "   " }));
      const unrecognised = await accepted(
        row({ text: "Just a paragraph, no headings." }),
      );
      for (const normalized of [without, empty, unrecognised]) {
        expect("profileText" in (normalized.profileJson as object)).toBe(false);
        expect(normalized.contentChecksum).toBe(without.contentChecksum);
      }
    });

    it("never quarantines a row for its text, however odd", async () => {
      for (const text of [
        "\u0000\u0007",
        "## About\n",
        "## About\n\u0000",
        `## About\n${"x".repeat(50_000)}`,
        "## Experience\n[](x) ![](y) <> ()",
        "# Only a name\n",
      ]) {
        const result = await normalizeExaSearchRow(row({ text }), 1);
        expect(result.accepted).toBe(true);
      }
    });

    it("bounds the stored text at 4,000 characters", async () => {
      const normalized = await accepted(
        row({
          text: `## About\n${"word ".repeat(5_000)}\n## Experience\n${"job ".repeat(5_000)}`,
        }),
      );
      const text = (normalized.profileJson as { profileText: string })
        .profileText;
      expect(text.length).toBeLessThanOrEqual(4_000);
      expect(text).toContain("## Experience");
    });

    it("changes the content checksum with the text, so a changed profile is a new snapshot", async () => {
      const first = await accepted(row({ text: markdown }));
      const second = await accepted(
        row({ text: markdown.replace("cold calling", "warm intros") }),
      );
      expect(first.contentChecksum).not.toBe(second.contentChecksum);
    });
  });

  describe("text a stored document cannot carry", () => {
    const strings = (value: unknown): string[] =>
      typeof value === "string"
        ? [value]
        : Array.isArray(value)
          ? value.flatMap(strings)
          : typeof value === "object" && value !== null
            ? Object.values(value).flatMap(strings)
            : [];

    it("drops NUL and other control characters from every string it keeps", async () => {
      const normalized = await accepted(
        row({
          entity: entity({
            educationHistory: [
              {
                dates: null,
                degree: "BSc\u0000 Synthetic",
                institution: { id: null, name: "Synthetic\u0000 University" },
              },
            ],
            firstName: "Av\u0000ery",
            id: "synthetic-person\u0000-1",
            lastName: "Quill\u0007feather",
            location: "Synthetic\u0000 City",
            name: "Avery\u0000 Quillfeather",
            workHistory: [
              {
                company: {
                  id: "synthetic-company\u0000-1",
                  name: "North\u0000wind",
                },
                dates: { from: "2026-01-01", to: null },
                location: "Synthetic\u0000 City",
                title: "Senior\u0000 SDR",
              },
            ],
          }),
        }),
      );
      for (const text of strings(normalized)) {
        expect(text).not.toMatch(/[\u0000-\u0008]/u);
      }
      expect(normalized.providerPersonId).toBe("synthetic-person-1");
      expect(normalized.currentCompanyName).toBe("Northwind");
      expect(normalized.currentTitle).toBe("Senior SDR");
    });

    it("never leaves half of a surrogate pair, whether a cut at the limit splits one or the provider sent one", async () => {
      // 299 letters then an emoji: the cut at 300 would keep only its first
      // half.
      const split = `${"a".repeat(299)}\u{1F600}`;
      const normalized = await accepted(
        row({
          entity: entity({
            location: `Synthetic \uD83D City ${"\uDE00"}`,
            name: `Avery \uD83D\uDE00 Quillfeather`,
            workHistory: [
              {
                company: { id: "synthetic-company-1", name: "Northwind" },
                dates: { from: "2026-01-01", to: null },
                location: null,
                title: split,
              },
            ],
          }),
        }),
      );
      expect(normalized.currentTitle).toBe("a".repeat(299));
      expect(normalized.fullName).toBe("Avery \u{1F600} Quillfeather");
      for (const text of strings(normalized)) {
        expect(text.isWellFormed()).toBe(true);
      }
      expect(() => JSON.stringify(normalized)).not.toThrow();
      expect(JSON.stringify(normalized)).not.toMatch(/\\ud[89a-f]/iu);
    });
  });

  describe("quarantine reasons", () => {
    it.each([
      ["no entity", row({ entity: null }), "invalid_row_shape"],
      [
        "no entity id",
        row({ entity: entity({ id: null }) }),
        "missing_identity",
      ],
      ["no url", row({ url: null }), "missing_identity"],
      ["no name", row({ entity: entity({ name: null }) }), "invalid_row_shape"],
      [
        "a /pub/ path the door could not read",
        row({ url: "https://www.linkedin.com/pub/avery/1/2/3" }),
        "invalid_identity",
      ],
      [
        "a foreign host",
        row({ url: "https://example.com/in/synthetic-avery" }),
        "invalid_identity",
      ],
      [
        "a company page",
        row({ url: "https://www.linkedin.com/company/northwind" }),
        "invalid_identity",
      ],
      [
        "a slug the stored v5 profile cannot hold (an uncased letter)",
        row({ url: "https://www.linkedin.com/in/\u4e2d\u6587-synthetic" }),
        "invalid_profile",
      ],
    ] as const)("quarantines %s as %s", async (_name, raw, reason) => {
      const result = await normalizeExaSearchRow(raw, 1);
      expect(result).toEqual({ accepted: false, reason });
    });

    it("quarantines a history too long to save whole, rather than saving it as if it were complete", async () => {
      const stint = (index: number) => ({
        company: { id: `company-${String(index)}`, name: "Co" },
        dates: { from: "2020-01-01", to: "2021-01-01" },
        location: null,
        title: "Engineer",
      });
      const result = await normalizeExaSearchRow(
        row({
          entity: entity({
            workHistory: Array.from({ length: 21 }, (_, index) => stint(index)),
          }),
        }),
        1,
      );
      expect(result).toEqual({ accepted: false, reason: "invalid_profile" });
    });
  });
});

describe("normalizeExaSearchRows", () => {
  it("ranks from the first rank and counts each quarantine reason without values", async () => {
    const result = await normalizeExaSearchRows(
      [
        row(),
        row({ entity: null }),
        row({
          entity: entity({ id: "synthetic-person-3", name: "Casey Mossgrove" }),
          url: "https://www.linkedin.com/in/synthetic-casey-mossgrove",
        }),
        row({ url: "https://example.com/in/x" }),
      ],
      { firstProviderRank: 101 },
    );
    expect(result.accepted.map((accepted) => accepted.providerRank)).toEqual([
      101, 103,
    ]);
    expect(result.quarantinedCount).toBe(2);
    expect(result.quarantineCounts).toEqual({
      duplicate_identity: 0,
      invalid_identity: 1,
      invalid_profile: 0,
      invalid_row_shape: 1,
      missing_identity: 0,
    });
  });

  it("treats a later row with an earlier row's person id, or its URL, as a duplicate", async () => {
    const result = await normalizeExaSearchRows([
      row(),
      row({ url: "https://www.linkedin.com/in/another-slug" }),
      row({
        entity: entity({ id: "another-id" }),
      }),
    ]);
    expect(result.accepted).toHaveLength(1);
    expect(result.quarantineCounts.duplicate_identity).toBe(2);
  });
});
