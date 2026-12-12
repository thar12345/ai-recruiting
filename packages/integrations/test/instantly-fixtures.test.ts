import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const FIXTURE_DIRECTORY = join(import.meta.dirname, "fixtures", "instantly");

const EXPECTED_FIXTURES = [
  "account-connection-error-documented.json",
  "account-warming-documented.json",
  "accounts-empty.json",
  "background-job-pending-documented.json",
  "background-job-success-documented.json",
  "dfy-order-simulation-extra-accounts-documented.json",
  "dfy-order-simulation-invalid-accounts.json",
  "dfy-order-simulation-valid.json",
  "dfy-orders-empty.json",
  "domain-check-available.json",
  "oauth-error-documented.json",
  "oauth-init-documented.json",
  "oauth-success-documented.json",
  "plan-details.json",
  "warmup-analytics-empty.json",
  "warmup-analytics-one-email-documented.json",
  "webhook-event-types.json",
];

// The probe script replaces payment, key and person fields with this marker;
// a fixture that still carries it was never sanitized.
const REDACTION_MARKER = "<redacted";

const PERSON_FIELDS = new Set(["first_name", "last_name"]);
const SYNTHETIC_PERSON_VALUES = new Set([
  "",
  "Sarah",
  "Chen",
  "Sample",
  "Sender",
  "Fixture",
  "Person",
]);

const CARD_FIELDS: Readonly<Record<string, string>> = {
  payment_method_last_4_digits: "0000",
  payment_method_brand: "visa",
  payment_method_name_on_card: "Test Card",
};

const SYNTHETIC_ADDRESS_DOMAIN = "example.invalid";
const ADDRESS_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g;
const CARD_NUMBER_PATTERN = /\d[\d -]{11,}\d/;

type Leaf = { path: string; value: unknown };

function leaves(value: unknown, path = "$"): Leaf[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => leaves(item, `${path}[${index}]`));
  }
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) =>
      leaves(item, `${path}.${key}`),
    );
  }
  return [{ path, value }];
}

function fieldName(path: string): string {
  return path.slice(path.lastIndexOf(".") + 1);
}

describe("Instantly fixtures", () => {
  const fileNames = readdirSync(FIXTURE_DIRECTORY).sort();

  it("contains exactly the fixture set S0.1 committed", () => {
    expect(fileNames).toEqual([...EXPECTED_FIXTURES].sort());
  });

  describe.each(fileNames)("%s", (fileName) => {
    const raw = readFileSync(join(FIXTURE_DIRECTORY, fileName), "utf8");

    it("parses as a JSON object", () => {
      const parsed: unknown = JSON.parse(raw);
      expect(parsed).toBeTypeOf("object");
      expect(parsed).not.toBeNull();
    });

    it("carries no redaction marker", () => {
      expect(raw).not.toContain(REDACTION_MARKER);
    });

    it("names only synthetic people", () => {
      const parsed: unknown = JSON.parse(raw);
      const personValues = leaves(parsed).filter(({ path }) =>
        PERSON_FIELDS.has(fieldName(path)),
      );
      for (const { path, value } of personValues) {
        expect(SYNTHETIC_PERSON_VALUES, path).toContain(value);
      }
    });

    it("uses only example.invalid addresses", () => {
      const addresses = raw.match(ADDRESS_PATTERN) ?? [];
      for (const address of addresses) {
        expect(address.endsWith(`@${SYNTHETIC_ADDRESS_DOMAIN}`), address).toBe(
          true,
        );
      }
    });

    it("carries no card digits", () => {
      const parsed: unknown = JSON.parse(raw);
      for (const { path, value } of leaves(parsed)) {
        const expected = CARD_FIELDS[fieldName(path)];
        if (expected !== undefined) {
          expect(value, path).toBe(expected);
        }
        if (typeof value === "string") {
          expect(value, path).not.toMatch(CARD_NUMBER_PATTERN);
        }
      }
    });
  });
});
