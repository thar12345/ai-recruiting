import { describe, expect, it } from "vitest";

import {
  evaluateManualSuppressionIntent,
  evaluateSuppressionMatch,
  evaluateSuppressionRevocation,
  evaluateSuppressionSubject,
  isSuppressionReason,
  normalizeSuppressionEmail,
  normalizeSuppressionIdentifier,
  normalizeSuppressionLinkedInUrl,
  reconcileSuppressionAdd,
  suppressionReasons,
  type CompanySuppressionRecord,
  type SuppressionIdentifierKey,
} from "../src/index.js";

/**
 * Every value here is synthetic. `example.com` is reserved by RFC 2606 and the
 * profile slugs are invented, because a suppression fixture that looked real
 * would put a real person's contact details into test output.
 */
const companyA = "11111111-1111-4111-8111-111111111111";
const companyB = "22222222-2222-4222-8222-222222222222";

function key(kind: "email" | "linkedin_url", value: string) {
  return { kind, normalizedValue: value } satisfies SuppressionIdentifierKey;
}

function record(
  overrides: Partial<CompanySuppressionRecord> &
    Pick<CompanySuppressionRecord, "suppressionId">,
): CompanySuppressionRecord {
  return {
    companyId: companyA,
    identifiers: [],
    isActive: true,
    personId: null,
    ...overrides,
  };
}

function normalizedEmail(input: unknown): string | null {
  const result = normalizeSuppressionEmail(input);
  return result.ok ? result.value.normalizedValue : null;
}

function normalizedUrl(input: unknown): string | null {
  const result = normalizeSuppressionLinkedInUrl(input);
  return result.ok ? result.value.normalizedValue : null;
}

describe("normalizeSuppressionEmail", () => {
  it("collapses the variants one address is typed in", () => {
    const canonical = "chris.delgado@example.com";
    const variants = [
      "chris.delgado@example.com",
      "Chris.Delgado@Example.com",
      "CHRIS.DELGADO@EXAMPLE.COM",
      "  chris.delgado@example.com  ",
      "\tchris.delgado@example.com\n",
      "chris.delgado+warp@example.com",
      "chris.delgado+warp+again@example.com",
      "Chris.Delgado+Warp@EXAMPLE.com",
      " chris.delgado@example.com ",
    ];

    for (const variant of variants) {
      expect(normalizedEmail(variant), variant).toBe(canonical);
    }
  });

  it("keeps the raw value the operator typed for display", () => {
    const result = normalizeSuppressionEmail(
      "  Chris.Delgado+Warp@Example.com ",
    );

    expect(result.ok && result.value).toEqual({
      kind: "email",
      normalizedValue: "chris.delgado@example.com",
      rawValue: "Chris.Delgado+Warp@Example.com",
    });
  });

  it("folds compatibility-equivalent unicode to the same mailbox", () => {
    // Fullwidth characters paste out of some clients and CSV exports.
    expect(normalizedEmail("ｃｈｒｉｓ@ｅｘａｍｐｌｅ.ｃｏｍ")).toBe(
      "chris@example.com",
    );
  });

  it("accepts an internationalized domain", () => {
    expect(normalizedEmail("Chris@Bücher.example")).toBe(
      "chris@bücher.example",
    );
  });

  it("does not fold dots, which are only Gmail's convention", () => {
    expect(normalizedEmail("chris.delgado@example.com")).not.toBe(
      normalizedEmail("chrisdelgado@example.com"),
    );
  });

  it("refuses values that are not one address", () => {
    const refused = [
      "",
      "   ",
      "chris.delgado",
      "@example.com",
      "chris@",
      "chris@example",
      "chris@@example.com",
      "chris@exa mple.com",
      "chris delgado@example.com",
      "+warp@example.com",
      ".chris@example.com",
      "chris.@example.com",
      "chris..delgado@example.com",
      "chris@-example.com",
      "chris@example-.com",
      `${"a".repeat(320)}@example.com`,
      null,
      undefined,
      42,
      { toString: () => "chris@example.com" },
    ];

    for (const value of refused) {
      expect(normalizeSuppressionEmail(value).ok, String(value)).toBe(false);
    }
  });

  it("reports a typed error code rather than throwing", () => {
    const result = normalizeSuppressionEmail("not-an-address");

    expect(result).toEqual({
      error: { code: "invalid_suppression_email", kind: "validation" },
      ok: false,
    });
  });
});

describe("normalizeSuppressionLinkedInUrl", () => {
  it("collapses every URL shape one profile arrives in", () => {
    const canonical = "linkedin.com/in/chris-delgado";
    const variants = [
      "linkedin.com/in/chris-delgado",
      "linkedin.com/in/chris-delgado/",
      "www.linkedin.com/in/chris-delgado",
      "http://linkedin.com/in/chris-delgado",
      "https://linkedin.com/in/chris-delgado",
      "https://www.linkedin.com/in/chris-delgado",
      "https://www.linkedin.com/in/chris-delgado/",
      "HTTPS://WWW.LINKEDIN.COM/IN/Chris-Delgado",
      "https://uk.linkedin.com/in/chris-delgado",
      "https://de.linkedin.com/in/chris-delgado",
      "https://www.linkedin.com/in/chris-delgado?originalSubdomain=uk",
      "https://www.linkedin.com/in/chris-delgado/?locale=en_US",
      "https://www.linkedin.com/in/chris-delgado#experience",
      "https://www.linkedin.com/in/chris-delgado/detail/recent-activity/",
      "https://www.linkedin.com/mwlite/in/chris-delgado",
      "https://m.linkedin.com/in/chris-delgado",
      "//www.linkedin.com/in/chris-delgado",
      "  https://www.linkedin.com/in/chris-delgado/  ",
    ];

    for (const variant of variants) {
      expect(normalizedUrl(variant), variant).toBe(canonical);
    }
  });

  it("collapses percent-encoded and composed unicode slugs together", () => {
    const canonical = "linkedin.com/in/józef-nowak";

    expect(normalizedUrl("https://www.linkedin.com/in/józef-nowak")).toBe(
      canonical,
    );
    expect(normalizedUrl("https://www.linkedin.com/in/j%C3%B3zef-nowak")).toBe(
      canonical,
    );
    // The same name spelled with a combining acute accent.
    expect(normalizedUrl("https://www.linkedin.com/in/józef-nowak")).toBe(
      canonical,
    );
  });

  it("keeps distinct profiles distinct", () => {
    expect(normalizedUrl("linkedin.com/in/chris-delgado")).not.toBe(
      normalizedUrl("linkedin.com/in/chris-delgado-2"),
    );
  });

  it("refuses values that do not name a LinkedIn profile", () => {
    const refused = [
      "",
      "chris-delgado",
      "/in/chris-delgado",
      "in/chris-delgado",
      "linkedin.com",
      "linkedin.com/",
      "linkedin.com/in/",
      "linkedin.com/company/warp",
      "linkedin.com/pub/chris-delgado",
      "notlinkedin.com/in/chris-delgado",
      "linkedin.com.evil.example/in/chris-delgado",
      "javascript:alert(1)",
      "ftp://linkedin.com/in/chris-delgado",
      "https://www.linkedin.com/in/chris delgado",
      "https://www.linkedin.com/in/%E0%A4%A",
      "https://www.linkedin.com/in/chris@delgado",
      `https://www.linkedin.com/in/${"a".repeat(201)}`,
      null,
      undefined,
      7,
    ];

    for (const value of refused) {
      expect(normalizeSuppressionLinkedInUrl(value).ok, String(value)).toBe(
        false,
      );
    }
  });

  it("refuses a host that only ends in the right letters", () => {
    // `evillinkedin.com` must not pass a naive suffix check.
    expect(normalizedUrl("https://evillinkedin.com/in/chris-delgado")).toBe(
      null,
    );
  });
});

describe("normalizeSuppressionIdentifier", () => {
  it("dispatches on the declared kind", () => {
    expect(
      normalizeSuppressionIdentifier("email", "Chris@Example.com").ok,
    ).toBe(true);
    expect(
      normalizeSuppressionIdentifier("linkedin_url", "Chris@Example.com").ok,
    ).toBe(false);
    expect(
      normalizeSuppressionIdentifier(
        "linkedin_url",
        "linkedin.com/in/chris-delgado",
      ).ok,
    ).toBe(true);
  });
});

describe("evaluateManualSuppressionIntent", () => {
  const base = {
    displayName: "Chris Delgado",
    email: null,
    linkedInUrl: null,
    reasonNote: null,
  };

  it("accepts an email alone", () => {
    const result = evaluateManualSuppressionIntent({
      ...base,
      email: " Chris.Delgado+warp@Example.com ",
    });

    expect(result.ok && result.value.identifiers).toEqual([
      {
        kind: "email",
        normalizedValue: "chris.delgado@example.com",
        rawValue: "Chris.Delgado+warp@Example.com",
      },
    ]);
  });

  it("accepts a LinkedIn URL alone", () => {
    const result = evaluateManualSuppressionIntent({
      ...base,
      linkedInUrl: "https://www.linkedin.com/in/chris-delgado/",
    });

    expect(result.ok && result.value.identifiers.map((i) => i.kind)).toEqual([
      "linkedin_url",
    ]);
  });

  it("accepts both identifiers together", () => {
    const result = evaluateManualSuppressionIntent({
      ...base,
      email: "chris@example.com",
      linkedInUrl: "linkedin.com/in/chris-delgado",
    });

    expect(result.ok && result.value.identifiers.map((i) => i.kind)).toEqual([
      "email",
      "linkedin_url",
    ]);
  });

  it("refuses an entry with neither identifier", () => {
    for (const empty of [
      { ...base },
      { ...base, email: "", linkedInUrl: "" },
      { ...base, email: "   ", linkedInUrl: "\t\n" },
    ]) {
      expect(evaluateManualSuppressionIntent(empty)).toEqual({
        error: {
          code: "suppression_identifier_required",
          kind: "validation",
        },
        ok: false,
      });
    }
  });

  it("refuses a malformed identifier instead of silently dropping it", () => {
    expect(
      evaluateManualSuppressionIntent({
        ...base,
        email: "chris@example.com",
        linkedInUrl: "not-a-profile",
      }),
    ).toEqual({
      error: {
        code: "invalid_suppression_linkedin_url",
        kind: "validation",
      },
      ok: false,
    });

    expect(
      evaluateManualSuppressionIntent({
        ...base,
        email: "nope",
        linkedInUrl: "linkedin.com/in/chris-delgado",
      }),
    ).toEqual({
      error: { code: "invalid_suppression_email", kind: "validation" },
      ok: false,
    });
  });

  it("requires a name", () => {
    for (const name of ["", "   ", null, undefined, 12, "x".repeat(201)]) {
      expect(
        evaluateManualSuppressionIntent({
          ...base,
          displayName: name,
          email: "chris@example.com",
        }),
        String(name),
      ).toEqual({
        error: { code: "invalid_suppression_name", kind: "validation" },
        ok: false,
      });
    }
  });

  it("collapses whitespace inside a name", () => {
    const result = evaluateManualSuppressionIntent({
      ...base,
      displayName: "  Chris   \n Delgado  ",
      email: "chris@example.com",
    });

    expect(result.ok && result.value.displayName).toBe("Chris Delgado");
  });

  it("treats an omitted reason as no reason and keeps one that is given", () => {
    const without = evaluateManualSuppressionIntent({
      ...base,
      email: "chris@example.com",
      reasonNote: "   ",
    });
    const with_ = evaluateManualSuppressionIntent({
      ...base,
      email: "chris@example.com",
      reasonNote: "  Client request — former employee  ",
    });

    expect(without.ok && without.value.reasonNote).toBe(null);
    expect(with_.ok && with_.value.reasonNote).toBe(
      "Client request — former employee",
    );
  });

  it("refuses an over-long reason rather than truncating it", () => {
    expect(
      evaluateManualSuppressionIntent({
        ...base,
        email: "chris@example.com",
        reasonNote: "x".repeat(501),
      }),
    ).toEqual({
      error: { code: "invalid_suppression_note", kind: "validation" },
      ok: false,
    });
  });
});

describe("evaluateSuppressionSubject", () => {
  it("accepts a known Person with no identifier, as the schema does", () => {
    const result = evaluateSuppressionSubject({
      displayName: null,
      email: null,
      linkedInUrl: null,
      personId: "33333333-3333-4333-8333-333333333333",
      reasonNote: null,
    });

    expect(result.ok && result.value).toEqual({
      displayName: null,
      identifiers: [],
      personId: "33333333-3333-4333-8333-333333333333",
      reasonNote: null,
    });
  });

  it("refuses a subject that is neither a Person nor an identifier", () => {
    expect(
      evaluateSuppressionSubject({
        displayName: "Chris Delgado",
        email: null,
        linkedInUrl: null,
        personId: null,
        reasonNote: null,
      }),
    ).toEqual({
      error: { code: "suppression_subject_required", kind: "validation" },
      ok: false,
    });
  });
});

describe("evaluateSuppressionMatch", () => {
  const subjectKeys = {
    companyId: companyA,
    identifiers: [key("email", "chris@example.com")],
    personId: null,
  };

  it("blocks on an active identifier match", () => {
    expect(
      evaluateSuppressionMatch(subjectKeys, [
        record({
          identifiers: [key("email", "chris@example.com")],
          suppressionId: "s-1",
        }),
      ]),
    ).toEqual({
      matchedIdentifierKind: "email",
      matchedSuppressionId: "s-1",
      outcome: "blocked",
      reason: "identifier_match",
    });
  });

  it("blocks on a Person match before looking at identifiers", () => {
    expect(
      evaluateSuppressionMatch({ ...subjectKeys, personId: "p-1" }, [
        record({ personId: "p-1", suppressionId: "s-person" }),
      ]),
    ).toEqual({
      matchedIdentifierKind: null,
      matchedSuppressionId: "s-person",
      outcome: "blocked",
      reason: "person_match",
    });
  });

  it("allows when the list holds nobody matching", () => {
    expect(
      evaluateSuppressionMatch(subjectKeys, [
        record({
          identifiers: [key("email", "someone.else@example.com")],
          suppressionId: "s-2",
        }),
      ]),
    ).toEqual({
      matchedIdentifierKind: null,
      matchedSuppressionId: null,
      outcome: "allowed",
      reason: "no_active_suppression",
    });
  });

  it("never leaks one Company's suppression into another", () => {
    const foreign = record({
      companyId: companyB,
      identifiers: [key("email", "chris@example.com")],
      suppressionId: "s-b",
    });

    expect(evaluateSuppressionMatch(subjectKeys, [foreign]).outcome).toBe(
      "allowed",
    );
    expect(
      evaluateSuppressionMatch({ ...subjectKeys, companyId: companyB }, [
        foreign,
      ]).outcome,
    ).toBe("blocked");
  });

  it("ignores a revoked entry", () => {
    expect(
      evaluateSuppressionMatch(subjectKeys, [
        record({
          identifiers: [key("email", "chris@example.com")],
          isActive: false,
          suppressionId: "s-3",
        }),
      ]).outcome,
    ).toBe("allowed");
  });

  it("blocks a subject nothing identifies", () => {
    expect(
      evaluateSuppressionMatch(
        { companyId: companyA, identifiers: [], personId: null },
        [],
      ),
    ).toEqual({
      matchedIdentifierKind: null,
      matchedSuppressionId: null,
      outcome: "blocked",
      reason: "subject_unresolved",
    });
  });

  it("matches on either identifier when both are known", () => {
    const both = {
      companyId: companyA,
      identifiers: [
        key("email", "chris@example.com"),
        key("linkedin_url", "linkedin.com/in/chris-delgado"),
      ],
      personId: null,
    };

    expect(
      evaluateSuppressionMatch(both, [
        record({
          identifiers: [key("linkedin_url", "linkedin.com/in/chris-delgado")],
          suppressionId: "s-4",
        }),
      ]),
    ).toMatchObject({
      matchedIdentifierKind: "linkedin_url",
      outcome: "blocked",
    });
  });
});

describe("reconcileSuppressionAdd", () => {
  const email = {
    kind: "email",
    normalizedValue: "chris@example.com",
    rawValue: "chris@example.com",
  } as const;
  const linkedIn = {
    kind: "linkedin_url",
    normalizedValue: "linkedin.com/in/chris-delgado",
    rawValue: "linkedin.com/in/chris-delgado",
  } as const;

  it("creates when nothing matches", () => {
    expect(reconcileSuppressionAdd(companyA, [], [email])).toEqual({
      attachIdentifiers: [email],
      outcome: "created",
      reactivateSuppressionIds: [],
      targetSuppressionId: null,
    });
  });

  it("is idempotent for a repeat add of the same identifier", () => {
    const existing = [
      record({
        identifiers: [key("email", "chris@example.com")],
        suppressionId: "s-1",
      }),
    ];

    expect(reconcileSuppressionAdd(companyA, existing, [email])).toEqual({
      attachIdentifiers: [],
      outcome: "already_suppressed",
      reactivateSuppressionIds: [],
      targetSuppressionId: "s-1",
    });
  });

  it("attaches only the identifier the aggregate does not already hold", () => {
    const existing = [
      record({
        identifiers: [key("email", "chris@example.com")],
        suppressionId: "s-1",
      }),
    ];

    expect(
      reconcileSuppressionAdd(companyA, existing, [email, linkedIn]),
    ).toEqual({
      attachIdentifiers: [linkedIn],
      outcome: "identifiers_added",
      reactivateSuppressionIds: [],
      targetSuppressionId: "s-1",
    });
  });

  it("reactivates a revoked aggregate instead of writing a second one", () => {
    const existing = [
      record({
        identifiers: [key("email", "chris@example.com")],
        isActive: false,
        suppressionId: "s-1",
      }),
    ];

    expect(reconcileSuppressionAdd(companyA, existing, [email])).toEqual({
      attachIdentifiers: [],
      outcome: "reactivated",
      reactivateSuppressionIds: ["s-1"],
      targetSuppressionId: "s-1",
    });
  });

  it("creates a separate aggregate for the same person at another Company", () => {
    const existing = [
      record({
        companyId: companyB,
        identifiers: [key("email", "chris@example.com")],
        suppressionId: "s-b",
      }),
    ];

    expect(reconcileSuppressionAdd(companyA, existing, [email])).toMatchObject({
      outcome: "created",
      targetSuppressionId: null,
    });
  });

  it("reactivates every revoked aggregate the identifiers span", () => {
    const existing = [
      record({
        identifiers: [key("linkedin_url", linkedIn.normalizedValue)],
        isActive: false,
        suppressionId: "s-2",
      }),
      record({
        identifiers: [key("email", email.normalizedValue)],
        isActive: false,
        suppressionId: "s-1",
      }),
    ];

    expect(
      reconcileSuppressionAdd(companyA, existing, [email, linkedIn]),
    ).toEqual({
      attachIdentifiers: [],
      outcome: "reactivated",
      reactivateSuppressionIds: ["s-1", "s-2"],
      targetSuppressionId: "s-1",
    });
  });

  it("picks its target deterministically when identifiers span two aggregates", () => {
    const existing = [
      record({
        identifiers: [key("linkedin_url", linkedIn.normalizedValue)],
        suppressionId: "s-2",
      }),
      record({
        identifiers: [key("email", email.normalizedValue)],
        suppressionId: "s-1",
      }),
    ];

    expect(
      reconcileSuppressionAdd(companyA, existing, [email, linkedIn]),
    ).toEqual({
      attachIdentifiers: [],
      outcome: "already_suppressed",
      reactivateSuppressionIds: [],
      targetSuppressionId: "s-1",
    });
    expect(
      reconcileSuppressionAdd(companyA, existing.toReversed(), [
        email,
        linkedIn,
      ]).targetSuppressionId,
    ).toBe("s-1");
  });
});

describe("evaluateSuppressionRevocation", () => {
  it("requires the Member the paired constraint records", () => {
    for (const member of [null, undefined, "", "  ", 1, "has space"]) {
      expect(
        evaluateSuppressionRevocation({
          reasonNote: "Added in error",
          revokedByMemberId: member,
        }),
        String(member),
      ).toEqual({
        error: {
          code: "suppression_revocation_member_required",
          kind: "validation",
        },
        ok: false,
      });
    }
  });

  it("requires a note explaining why the block is coming off", () => {
    expect(
      evaluateSuppressionRevocation({
        reasonNote: "   ",
        revokedByMemberId: "m-1",
      }),
    ).toEqual({
      error: { code: "suppression_note_required", kind: "validation" },
      ok: false,
    });
  });

  it("normalizes an accepted revocation", () => {
    expect(
      evaluateSuppressionRevocation({
        reasonNote: "  Added   in error ",
        revokedByMemberId: " m-1 ",
      }),
    ).toEqual({
      ok: true,
      value: { reasonNote: "Added in error", revokedByMemberId: "m-1" },
    });
  });
});

describe("isSuppressionReason", () => {
  // The stored vocabulary is client_dnc, manual, complaint, not_interested and
  // other. This list is deliberately wider: `bounce` and `unsubscribe` are
  // retired and the constraint refuses them, but the triggered-suppression
  // writer still produces `unsubscribe`, so they stay representable until that
  // writer is replaced. It is a superset of what may be written, not a mirror.
  it("represents every reason that can still reach the model", () => {
    expect([...suppressionReasons]).toEqual([
      "bounce",
      "client_dnc",
      "complaint",
      "manual",
      "not_interested",
      "other",
      "unsubscribe",
    ]);
    for (const reason of suppressionReasons) {
      expect(isSuppressionReason(reason)).toBe(true);
    }
    for (const value of ["", "spam", "Manual", null, 1]) {
      expect(isSuppressionReason(value), String(value)).toBe(false);
    }
  });
});
