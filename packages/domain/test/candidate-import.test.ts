import { describe, expect, it } from "vitest";

import {
  candidateImportMaximumBytes,
  candidateImportPreviewIsWithinBounds,
  canonicalCandidateImportSelection,
  parseCandidateCsv,
  parseCandidateLinkedInUrls,
} from "../src/candidate-import.ts";

describe("candidate imports", () => {
  it("parses BOM, quoted commas and quoted newlines without losing rows", () => {
    const preview = parseCandidateCsv(
      '\uFEFFlinkedin_url,full_name,company,title,location,profile_text\r\n"https://www.linkedin.com/in/Ada-Lovelace/?trk=x","Lovelace, Ada",Analytical Engines,Founder,London,"Built\ncomputing systems"\r\n',
    );

    expect(preview.globalIssues).toEqual([]);
    expect(preview.rows).toHaveLength(1);
    expect(preview.rows[0]).toMatchObject({
      normalized: {
        fullName: "Lovelace, Ada",
        linkedInUrl: "linkedin.com/in/ada-lovelace",
        profileText: "Built computing systems",
      },
      rowNumber: 2,
      selectable: true,
    });
  });

  it("reports unknown headers, malformed widths and formula-like values", () => {
    const preview = parseCandidateCsv(
      "full_name,company,secret\nAda,Engines,hidden,extra\n=HYPERLINK(),Engines,x\n",
    );

    expect(preview.globalIssues).toEqual(["unknown_header", "invalid_csv"]);
    expect(preview.rows[1]?.issues).toContain("formula_like_value");
    expect(preview.rows[1]?.selectable).toBe(false);
  });

  it("marks canonical URL and name/company duplicates", () => {
    const preview = parseCandidateCsv(
      "linkedin_url,full_name,company\nhttps://linkedin.com/in/ada,Ada,Engines\nwww.linkedin.com/in/ADA/,Other,Other\n,Bob,Acme\n,bob,ACME\n",
    );

    expect(preview.rows.map((row) => row.duplicateOfRowNumber)).toEqual([
      null,
      2,
      null,
      4,
    ]);
    expect(preview.rows[1]?.issues).toEqual(["duplicate_row"]);
  });

  it("requires a URL or the complete name/company lookup pair", () => {
    const preview = parseCandidateCsv(
      "linkedin_url,full_name,company\nnot-a-url,,\n,Ada,\n,Ada,Engines\n",
    );

    expect(preview.rows[0]?.issues).toEqual([
      "invalid_linkedin_url",
      "missing_identity",
    ]);
    expect(preview.rows[1]?.issues).toEqual(["missing_identity"]);
    expect(preview.rows[2]?.selectable).toBe(true);
  });

  it("bounds rows and bytes independently", () => {
    const tooMany = parseCandidateLinkedInUrls(
      Array.from(
        { length: 51 },
        (_, index) => `https://linkedin.com/in/person-${index}`,
      ).join("\n"),
    );
    expect(tooMany.globalIssues).toContain("row_limit_exceeded");

    const tooLarge = parseCandidateLinkedInUrls(
      `https://linkedin.com/in/ada\n${" ".repeat(candidateImportMaximumBytes)}`,
    );
    expect(tooLarge.byteCount).toBeGreaterThan(candidateImportMaximumBytes);
    expect(candidateImportPreviewIsWithinBounds(tooLarge)).toBe(false);
  });

  it("canonicalizes only an explicit valid selection", () => {
    const preview = parseCandidateLinkedInUrls(
      "https://linkedin.com/in/ada\nhttps://linkedin.com/in/grace\ninvalid",
    );
    expect(canonicalCandidateImportSelection(preview, [2, 1, 2])).toBe(
      JSON.stringify({
        kind: "linkedin_urls",
        rows: [
          {
            rowNumber: 1,
            value: {
              company: null,
              fullName: null,
              linkedInUrl: "linkedin.com/in/ada",
              location: null,
              profileText: null,
              title: null,
            },
          },
          {
            rowNumber: 2,
            value: {
              company: null,
              fullName: null,
              linkedInUrl: "linkedin.com/in/grace",
              location: null,
              profileText: null,
              title: null,
            },
          },
        ],
        schemaVersion: 1,
      }),
    );
    expect(canonicalCandidateImportSelection(preview, [3])).toBeNull();
  });
});
