import { describe, expect, it } from "vitest";
import {
  parseRoleSuppressionCsv,
  prepareRoleIntakeSuppressions,
  maximumSuppressionCsvBytes,
} from "../src/role-intake-suppression.ts";

describe("Role intake suppression CSV", () => {
  it("accepts reordered, case-insensitive headers, BOM, CRLF, quoted commas and escaped quotes", () => {
    const result = parseRoleSuppressionCsv(
      '\uFEFFEmail,LinkedIn,Name\r\nPERSON+client@example.test,,"Synthetic, ""Person"""\r\n,https://www.linkedin.com/in/synthetic-person/,LinkedIn Person',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("CSV rejected");
    const prepared = prepareRoleIntakeSuppressions(result.entries);
    expect(prepared).toMatchObject([
      {
        displayName: 'Synthetic, "Person"',
        identifiers: [
          { kind: "email", normalizedValue: "person@example.test" },
        ],
      },
      {
        identifiers: [
          {
            kind: "linkedin_url",
            normalizedValue: "linkedin.com/in/synthetic-person",
          },
        ],
      },
    ]);
  });
  it.each([
    "Name,Email Address,LinkedIn URL",
    " name , EMAIL ADDRESS , linkedin url ",
    "Name,email,LinkedIn URL",
  ])("accepts candidate-report headers without renaming: %s", (headers) => {
    expect(
      parseRoleSuppressionCsv(
        `${headers}\nSynthetic Person,person@example.test,https://www.linkedin.com/in/synthetic-person/`,
      ),
    ).toEqual({
      ok: true,
      entries: [
        {
          displayName: "Synthetic Person",
          email: "person@example.test",
          linkedInUrl: "https://www.linkedin.com/in/synthetic-person/",
        },
      ],
    });
  });
  it("maps reordered report headers to the correct person fields", () => {
    expect(
      parseRoleSuppressionCsv(
        "LinkedIn URL,Name,Email Address\nhttps://linkedin.com/in/synthetic-person,Synthetic Person,",
      ),
    ).toEqual({
      ok: true,
      entries: [
        {
          displayName: "Synthetic Person",
          email: "",
          linkedInUrl: "https://linkedin.com/in/synthetic-person",
        },
      ],
    });
  });
  it("accepts both identifiers and quoted multiline names", () => {
    expect(
      parseRoleSuppressionCsv(
        'name,email,linkedin\n"Synthetic\nPerson",person@example.test,https://linkedin.com/in/person',
      ).ok,
    ).toBe(true);
  });
  it.each([
    ["name,email\nPerson,person@example.test", "headers", null],
    ["Name,Email,Email Address\nPerson,person@example.test,", "headers", null],
    ["Name,LinkedIn,LinkedIn URL\nPerson,,", "headers", null],
    [
      "Name,Email Address,LinkedIn URL,Notes\nPerson,person@example.test,,extra",
      "headers",
      null,
    ],
    ["name,email,email\nPerson,person@example.test,", "headers", null],
    ["name,email,linkedin", "empty", null],
    ["name,email,linkedin\n,person@example.test,", "invalid-name", 2],
    ["name,email,linkedin\nPerson,,", "identifier-required", 2],
    [
      "name,email,linkedin\nPerson,bad,https://linkedin.com/in/person",
      "invalid-email",
      2,
    ],
    [
      "name,email,linkedin\nPerson,person@example.test,https://example.test/person",
      "invalid-linkedin",
      2,
    ],
    ['name,email,linkedin\n"Person,person@example.test,', "format", 2],
    ['name,email,linkedin\n"Person"oops,person@example.test,', "format", 2],
    ['name,email,linkedin\nPer"son,person@example.test,', "format", 2],
    ["name,email,linkedin\nPerson,person@example.test,,", "format", 2],
  ])(
    "rejects invalid CSV with only a sanitized row and code",
    (input, code, row) => {
      expect(parseRoleSuppressionCsv(input)).toEqual({ ok: false, code, row });
    },
  );
  it("bounds bytes and rows", () => {
    expect(
      parseRoleSuppressionCsv("é".repeat(maximumSuppressionCsvBytes)),
    ).toMatchObject({ ok: false, code: "too-large" });
    expect(
      parseRoleSuppressionCsv(
        "name,email,linkedin\n" + "Person,person@example.test,\n".repeat(1001),
      ),
    ).toMatchObject({ ok: false, code: "too-large" });
    expect(
      parseRoleSuppressionCsv(
        "name,email,linkedin\n" + "Person,person@example.test,\n".repeat(1000),
      ).ok,
    ).toBe(true);
  });
  it("revalidates application callers before any persistence", () => {
    expect(prepareRoleIntakeSuppressions(undefined)).toEqual([]);
    for (const input of [
      null,
      "csv",
      [{}],
      [{ displayName: "Person", email: "invalid", linkedInUrl: "" }],
    ])
      expect(prepareRoleIntakeSuppressions(input)).toBeNull();
  });
});
