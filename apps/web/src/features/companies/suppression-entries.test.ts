import { describe, expect, it } from "vitest";

import {
  buildSuppressionEntry,
  searchSuppressionEntries,
  submitSuppressionEntry,
  suppressionErrorField,
  type SuppressionEntry,
} from "./suppression-entries";

/** Synthetic only: `example.com` is reserved and the slugs are invented. */
const companyId = "warp";

function entry(
  displayName: string,
  identifiers: readonly { kind: "email" | "linkedin_url"; value: string }[],
  suppressionId: string,
): SuppressionEntry {
  const built = buildSuppressionEntry({
    displayName,
    identifiers,
    reason: "manual",
    suppressionId,
  });
  if (built === null) throw new Error("fixture does not normalize");
  return built;
}

function form(overrides: Partial<Record<string, string>> = {}) {
  return {
    displayName: "Chris Delgado",
    email: "",
    linkedInUrl: "",
    reasonNote: "",
    ...overrides,
  };
}

let counter = 0;
function nextId() {
  counter += 1;
  return `generated-${counter}`;
}

describe("submitSuppressionEntry", () => {
  it("adds a person given only an email", () => {
    const result = submitSuppressionEntry(
      companyId,
      [],
      form({ email: " Chris.Delgado+warp@Example.com " }),
      nextId,
    );

    expect(result.ok && result.outcome).toBe("created");
    expect(result.ok && result.entries[0]).toMatchObject({
      displayName: "Chris Delgado",
      identifiers: [
        {
          kind: "email",
          normalizedValue: "chris.delgado@example.com",
          rawValue: "Chris.Delgado+warp@Example.com",
        },
      ],
      reason: "manual",
    });
  });

  it("adds a person given only a LinkedIn URL", () => {
    const result = submitSuppressionEntry(
      companyId,
      [],
      form({ linkedInUrl: "https://www.linkedin.com/in/chris-delgado/" }),
      nextId,
    );

    expect(result.ok && result.entries[0]?.identifiers).toEqual([
      {
        kind: "linkedin_url",
        normalizedValue: "linkedin.com/in/chris-delgado",
        rawValue: "https://www.linkedin.com/in/chris-delgado/",
      },
    ]);
  });

  it("refuses an entry with neither identifier", () => {
    const result = submitSuppressionEntry(companyId, [], form(), nextId);

    expect(result).toEqual({
      error: { code: "suppression_identifier_required", kind: "validation" },
      ok: false,
    });
  });

  it("refuses a malformed LinkedIn URL rather than adding a partial entry", () => {
    const result = submitSuppressionEntry(
      companyId,
      [],
      form({
        email: "chris@example.com",
        linkedInUrl: "linkedin.com/company/warp",
      }),
      nextId,
    );

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe(
      "invalid_suppression_linkedin_url",
    );
  });

  it("refuses a form whose shape is not the form", () => {
    for (const bad of [
      null,
      "x",
      { displayName: "Chris" },
      { ...form(), extra: "x" },
    ]) {
      expect(submitSuppressionEntry(companyId, [], bad, nextId).ok).toBe(false);
    }
  });

  it("is idempotent: a repeat add changes nothing and is not an error", () => {
    const existing = [
      entry(
        "Chris Delgado",
        [{ kind: "email", value: "chris@example.com" }],
        "s-1",
      ),
    ];

    const result = submitSuppressionEntry(
      companyId,
      existing,
      form({ email: "CHRIS+tag@Example.com" }),
      nextId,
    );

    expect(result.ok && result.outcome).toBe("already_suppressed");
    expect(result.ok && result.entries).toHaveLength(1);
    expect(result.ok && result.entries[0]?.identifiers).toHaveLength(1);
  });

  it("attaches a second identifier to the entry that already blocks the person", () => {
    const existing = [
      entry(
        "Chris Delgado",
        [{ kind: "email", value: "chris@example.com" }],
        "s-1",
      ),
    ];

    const result = submitSuppressionEntry(
      companyId,
      existing,
      form({
        email: "chris@example.com",
        linkedInUrl: "linkedin.com/in/chris-delgado",
      }),
      nextId,
    );

    expect(result.ok && result.outcome).toBe("identifiers_added");
    expect(result.ok && result.entries).toHaveLength(1);
    expect(
      result.ok && result.entries[0]?.identifiers.map((i) => i.kind),
    ).toEqual(["email", "linkedin_url"]);
  });

  it("puts the newest entry at the top of the list", () => {
    const existing = [
      entry(
        "Chris Delgado",
        [{ kind: "email", value: "chris@example.com" }],
        "s-1",
      ),
    ];

    const result = submitSuppressionEntry(
      companyId,
      existing,
      form({ displayName: "Dana Fox", email: "dana@example.com" }),
      nextId,
    );

    expect(result.ok && result.entries.map((e) => e.displayName)).toEqual([
      "Dana Fox",
      "Chris Delgado",
    ]);
  });
});

describe("searchSuppressionEntries", () => {
  const entries = [
    entry(
      "Chris Delgado",
      [{ kind: "email", value: "chris@example.com" }],
      "s-1",
    ),
    entry(
      "Avery Ross",
      [
        {
          kind: "linkedin_url",
          value: "https://www.linkedin.com/in/avery-ross/",
        },
      ],
      "s-2",
    ),
  ];

  it("returns everything for an empty query", () => {
    expect(searchSuppressionEntries(entries, "   ")).toHaveLength(2);
  });

  it("matches on name, case-insensitively", () => {
    expect(
      searchSuppressionEntries(entries, "chris").map((e) => e.suppressionId),
    ).toEqual(["s-1"]);
  });

  it("matches on the value the operator typed", () => {
    expect(
      searchSuppressionEntries(entries, "WWW.LINKEDIN").map(
        (e) => e.suppressionId,
      ),
    ).toEqual(["s-2"]);
  });

  it("matches on the normalized value, so any written form finds the entry", () => {
    expect(
      searchSuppressionEntries(entries, "linkedin.com/in/avery-ross").map(
        (e) => e.suppressionId,
      ),
    ).toEqual(["s-2"]);
  });

  it("returns nothing when no one matches", () => {
    expect(searchSuppressionEntries(entries, "nobody")).toHaveLength(0);
  });
});

describe("suppressionErrorField", () => {
  it("points every validation error at a control the CPL can fix", () => {
    expect(
      suppressionErrorField({
        code: "invalid_suppression_name",
        kind: "validation",
      }),
    ).toBe("displayName");
    expect(
      suppressionErrorField({
        code: "invalid_suppression_email",
        kind: "validation",
      }),
    ).toBe("email");
    expect(
      suppressionErrorField({
        code: "invalid_suppression_linkedin_url",
        kind: "validation",
      }),
    ).toBe("linkedInUrl");
    expect(
      suppressionErrorField({
        code: "invalid_suppression_note",
        kind: "validation",
      }),
    ).toBe("reasonNote");
    expect(
      suppressionErrorField({
        code: "suppression_identifier_required",
        kind: "validation",
      }),
    ).toBe("email");
  });
});

describe("buildSuppressionEntry", () => {
  it("refuses an identifier that does not normalize", () => {
    expect(
      buildSuppressionEntry({
        displayName: "Chris Delgado",
        identifiers: [{ kind: "linkedin_url", value: "not-a-profile" }],
        reason: "manual",
        suppressionId: "s-1",
      }),
    ).toBe(null);
  });

  it("refuses an entry with no identifier at all", () => {
    expect(
      buildSuppressionEntry({
        displayName: "Chris Delgado",
        identifiers: [],
        reason: "manual",
        suppressionId: "s-1",
      }),
    ).toBe(null);
  });
});
