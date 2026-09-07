import { describe, expect, it } from "vitest";
import {
  classifyContactEnrichment,
  decideContactVerificationWrite,
  mapContactProviderStatus,
  selectEnrichedPersonalEmail,
  type ContactEnrichmentValue,
  type ContactProviderStatus,
} from "../src/index.ts";

const value = (
  statuses: readonly ContactProviderStatus[],
): ContactEnrichmentValue => ({
  identityMatch: "matched",
  personalObservations: statuses.map((status, index) => ({
    emailAddress: `${index}@example.test`,
    normalizedValue: `${index}@example.test`,
    ...mapContactProviderStatus(status),
  })),
  discardedBusinessCount: 0,
  unrecognizedStatusCount: statuses.filter(
    (status) => status === "unrecognized",
  ).length,
});
const contact = (index: number) => ({
  id: `contact-${index}`,
  personId: "person-1",
  normalizedValue: `${index}@example.test`,
  addressType: "personal" as const,
  verification: "verified" as const,
  invalidated: false,
});

describe("contact observation policy", () => {
  it.each([
    ["deliverable", "verified"],
    ["catch_all", "risky"],
    ["unknown", "unverified"],
    ["invalid", "invalid"],
  ])("maps the closed provider status %s", (status, verification) => {
    expect(mapContactProviderStatus(status)).toEqual({
      providerStatus: status,
      verification,
    });
  });
  it.each([undefined, null, 42, {}, "private@example.test", "Deliverable", ""])(
    "drops unknown status provenance %j",
    (status) => {
      expect(mapContactProviderStatus(status)).toEqual({
        providerStatus: "unrecognized",
        verification: "unverified",
      });
    },
  );
  it("records first-sight invalidity but never overwrites an existing row with invalid", () => {
    expect(decideContactVerificationWrite(null, "invalid")).toEqual({
      kind: "record",
      verification: "invalid",
      invalidationReason: "provider_invalid",
      refreshVerifiedAt: false,
    });
    expect(
      decideContactVerificationWrite(
        { verification: "risky", invalidated: false, selectedAnywhere: false },
        "invalid",
      ),
    ).toEqual({ kind: "preserve" });
  });
  it("never resurrects bounced or provider-invalid contacts", () => {
    for (const existing of [
      {
        verification: "verified" as const,
        invalidated: true,
        selectedAnywhere: true,
      },
      {
        verification: "invalid" as const,
        invalidated: false,
        selectedAnywhere: false,
      },
    ])
      expect(decideContactVerificationWrite(existing, "deliverable")).toEqual({
        kind: "preserve",
      });
  });
  it("protects a selected verified address and its original verification time", () => {
    for (const observed of [
      "catch_all",
      "unknown",
      "unrecognized",
      "invalid",
    ] as const) {
      expect(
        decideContactVerificationWrite(
          {
            verification: "verified",
            invalidated: false,
            selectedAnywhere: true,
          },
          observed,
        ),
      ).toEqual({ kind: "preserve" });
    }
    expect(
      decideContactVerificationWrite(
        { verification: "risky", invalidated: false, selectedAnywhere: false },
        "deliverable",
      ),
    ).toMatchObject({ verification: "verified", refreshVerifiedAt: true });
  });
  it("does not manufacture a paid hit from protected old verified rows", () => {
    const observations = value(["catch_all", "unknown", "invalid"]);
    const selected = selectEnrichedPersonalEmail("person-1", observations, [
      contact(0),
      contact(1),
      contact(2),
    ]);
    expect(selected).toBeNull();
    expect(classifyContactEnrichment(observations, selected)).toBe(
      "unverified",
    );
  });
  it("selects the first current deliverable with a valid resulting same-person row", () => {
    const observations = value(["deliverable", "deliverable", "deliverable"]);
    expect(
      selectEnrichedPersonalEmail("person-1", observations, [
        contact(2),
        { ...contact(0), invalidated: true },
        contact(1),
      ]),
    ).toBe("contact-1");
    expect(
      selectEnrichedPersonalEmail("person-1", observations, [
        { ...contact(0), personId: "different-person" },
        { ...contact(1), addressType: "business" },
        { ...contact(2), verification: "risky" },
      ]),
    ).toBeNull();
  });
  it("requires matched identity and distinguishes true miss dispositions", () => {
    const uncertain = {
      ...value(["deliverable"]),
      identityMatch: "uncertain" as const,
    };
    expect(
      selectEnrichedPersonalEmail("person-1", uncertain, [contact(0)]),
    ).toBeNull();
    expect(classifyContactEnrichment(uncertain, null)).toBe("not_found");
    expect(classifyContactEnrichment(value(["invalid"]), null)).toBe("invalid");
    expect(classifyContactEnrichment(value([]), null)).toBe("not_found");
    expect(
      classifyContactEnrichment(
        { ...value([]), discardedBusinessCount: 1 },
        null,
      ),
    ).toBe("work_only");
    expect(classifyContactEnrichment(value(["deliverable"]), null)).toBe(
      "unverified",
    );
    expect(classifyContactEnrichment(value(["deliverable"]), "contact-0")).toBe(
      "verified_personal",
    );
  });
});
