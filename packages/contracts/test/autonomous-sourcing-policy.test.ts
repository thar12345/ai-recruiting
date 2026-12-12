import { autonomousSourcingPolicyDefaults } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  autonomousSourcingPolicyChangesSchema,
  autonomousSourcingPolicyReasonMaximum,
  parseAutonomousSourcingPolicyChangeRequest,
} from "../src/index.ts";

const actorMemberId = "00000000-0000-4000-8000-000000000659";
const valid = {
  actorMemberId,
  changes: { profiles_per_company: 20 },
  expectedVersion: 1,
  reason: "Lower the profiles kept per company for the trial.",
};

function parse(overrides: Record<string, unknown>) {
  return parseAutonomousSourcingPolicyChangeRequest({ ...valid, ...overrides });
}

describe("autonomous sourcing policy change request", () => {
  it("reads a request with one setting", () => {
    expect(parseAutonomousSourcingPolicyChangeRequest(valid)).toEqual({
      ok: true,
      request: valid,
    });
  });

  it("reads the whole catalogue as one change, rules included", () => {
    expect(
      autonomousSourcingPolicyChangesSchema.safeParse(
        autonomousSourcingPolicyDefaults,
      ).success,
    ).toBe(true);
  });

  it("refuses a key the policy does not have and names it", () => {
    expect(parse({ changes: { profiles: 20, cycle_cap: 1 } })).toEqual({
      ok: false,
      problems: [
        { setting: "profiles", code: "unknown_setting" },
        { setting: "cycle_cap", code: "unknown_setting" },
      ],
    });
  });

  it("refuses a scalar that is not a whole number and names the setting", () => {
    for (const value of [1.5, "20", null, true, [20]]) {
      expect(parse({ changes: { profiles_per_company: value } })).toEqual({
        ok: false,
        problems: [{ setting: "profiles_per_company", code: "not_an_integer" }],
      });
    }
  });

  it("reads a switch as a boolean and a date as an ISO day or null, and names the setting otherwise", () => {
    for (const changes of [
      { move_read_enabled: false },
      { autostart_roles_created_from: "2026-12-01" },
      { autostart_roles_created_from: null },
    ]) {
      expect(parse({ changes })).toMatchObject({ ok: true });
    }
    for (const value of [0, 1, "true", null, [true]]) {
      expect(parse({ changes: { move_read_enabled: value } })).toEqual({
        ok: false,
        problems: [{ setting: "move_read_enabled", code: "not_a_boolean" }],
      });
    }
    for (const value of [
      "2026-02-30",
      "2026-1-01",
      "tomorrow",
      "2026-12-01T00:00:00Z",
      20261201,
      true,
    ]) {
      expect(
        parse({ changes: { autostart_roles_created_from: value } }),
      ).toEqual({
        ok: false,
        problems: [
          { setting: "autostart_roles_created_from", code: "not_a_date" },
        ],
      });
    }
  });

  it("leaves the limits of a number to the database door", () => {
    expect(parse({ changes: { profiles_per_company: 100_000 } })).toMatchObject(
      { ok: true },
    );
  });

  it("reads the rules as an object and leaves the rest to the database door", () => {
    expect(
      parse({ changes: { market_signal_rules_json: { schemaVersion: 1 } } }),
    ).toMatchObject({ ok: true });
    for (const value of [null, "{}", 5, [1]]) {
      expect(parse({ changes: { market_signal_rules_json: value } })).toEqual({
        ok: false,
        problems: [
          { setting: "market_signal_rules_json", code: "invalid_rules" },
        ],
      });
    }
  });

  it("refuses no change, and a change that is not an object", () => {
    for (const changes of [{}, [], null, "x", 5]) {
      expect(parse({ changes })).toEqual({
        ok: false,
        problems: [{ setting: "changes", code: "changes_invalid" }],
      });
    }
  });

  it("refuses an actor that is not a uuid", () => {
    expect(parse({ actorMemberId: "not-a-uuid" })).toEqual({
      ok: false,
      problems: [{ setting: "actor", code: "actor_invalid" }],
    });
  });

  it("refuses an expected version that is not a positive integer of a Postgres integer", () => {
    for (const expectedVersion of [0, -1, 1.5, "1", 2_147_483_648]) {
      expect(parse({ expectedVersion })).toEqual({
        ok: false,
        problems: [
          { setting: "expected_version", code: "expected_version_invalid" },
        ],
      });
    }
    expect(parse({ expectedVersion: 2_147_483_647 })).toMatchObject({
      ok: true,
    });
  });

  it("keeps a reason to one trimmed text of 1 to 1000 characters, counted as code points", () => {
    expect(autonomousSourcingPolicyReasonMaximum).toBe(1000);
    for (const reason of ["", " ", " padded", "padded ", "x\n", 5, null]) {
      expect(parse({ reason })).toEqual({
        ok: false,
        problems: [{ setting: "reason", code: "reason_invalid" }],
      });
    }
    expect(parse({ reason: "x".repeat(1000) })).toMatchObject({ ok: true });
    expect(parse({ reason: "x".repeat(1001) })).toMatchObject({ ok: false });
    expect(parse({ reason: "\u{1f600}".repeat(1000) })).toMatchObject({
      ok: true,
    });
    expect(parse({ reason: "\u{1f600}".repeat(1001) })).toMatchObject({
      ok: false,
    });
  });

  it("names every problem once and never echoes a value", () => {
    const result = parseAutonomousSourcingPolicyChangeRequest({
      actorMemberId: "secret-actor",
      changes: { profiles_per_company: "secret-value", zzz: 1 },
      expectedVersion: "secret-version",
      reason: "",
    });
    expect(result).toEqual({
      ok: false,
      problems: [
        { setting: "actor", code: "actor_invalid" },
        { setting: "profiles_per_company", code: "not_an_integer" },
        { setting: "zzz", code: "unknown_setting" },
        { setting: "expected_version", code: "expected_version_invalid" },
        { setting: "reason", code: "reason_invalid" },
      ],
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("refuses a request with a key it does not know", () => {
    expect(
      parseAutonomousSourcingPolicyChangeRequest({ ...valid, extra: 1 }),
    ).toEqual({
      ok: false,
      problems: [{ setting: "request", code: "changes_invalid" }],
    });
  });
});
