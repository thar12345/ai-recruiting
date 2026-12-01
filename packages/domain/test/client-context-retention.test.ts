import { describe, expect, it } from "vitest";

import {
  contextCallLogRetentionDays,
  contextDeletionScopes,
  contextItemRetentionExpiresAt,
  contextRedactionCauses,
  contextRefusalRetentionDays,
  contextRetentionDays,
  contextRetentionExpiresAt,
  contextRetentionSweptIdempotencyScopes,
  mcpAuthorizationRequestRetentionHours,
  parseContextDeletionRequest,
} from "../src/index.js";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const open = Object.freeze({ archivedAt: null });
const closed = (iso: string) => Object.freeze({ archivedAt: day(iso) });
const iso = (value: Date | null) => value?.toISOString() ?? null;

describe("the retention periods", () => {
  it("are named constants, 90 days for text, the call log and refusals", () => {
    expect(contextRetentionDays).toBe(90);
    expect(contextCallLogRetentionDays).toBe(90);
    expect(contextRefusalRetentionDays).toBe(90);
    expect(mcpAuthorizationRequestRetentionHours).toBe(24);
  });

  it("name the three causes and three scopes the database stores", () => {
    expect(contextRedactionCauses).toStrictEqual([
      "retention",
      "deletion_request",
      "member_removal",
    ]);
    expect(contextDeletionScopes).toStrictEqual([
      "item",
      "connection",
      "company",
    ]);
    expect(contextRetentionSweptIdempotencyScopes).toStrictEqual([
      "context_item.submit",
      "context_item.member_add",
      "context_deletion.request",
    ]);
  });
});

describe("contextRetentionExpiresAt", () => {
  it("has no day while a Role is open, whatever else was archived", () => {
    expect(
      contextRetentionExpiresAt({
        companyArchivedAt: null,
        roles: [open, closed("2026-01-10")],
      }),
    ).toBeNull();
    expect(
      contextRetentionExpiresAt({ companyArchivedAt: null, roles: [open] }),
    ).toBeNull();
  });

  it("follows a Role that closes, a new Role that opens and that Role closing", () => {
    const first = closed("2026-01-10");
    expect(
      iso(
        contextRetentionExpiresAt({ companyArchivedAt: null, roles: [first] }),
      ),
    ).toBe("2026-04-10T00:00:00.000Z");
    expect(
      contextRetentionExpiresAt({
        companyArchivedAt: null,
        roles: [first, open],
      }),
    ).toBeNull();
    expect(
      iso(
        contextRetentionExpiresAt({
          companyArchivedAt: null,
          roles: [first, closed("2026-06-01")],
        }),
      ),
    ).toBe("2026-08-30T00:00:00.000Z");
  });

  it("takes the latest archive date of several Roles", () => {
    expect(
      iso(
        contextRetentionExpiresAt({
          companyArchivedAt: null,
          roles: [
            closed("2026-03-01"),
            closed("2026-05-20"),
            closed("2026-02-01"),
          ],
        }),
      ),
    ).toBe("2026-08-18T00:00:00.000Z");
  });

  it("counts a paused or draft Role as open because only archiving closes one", () => {
    expect(
      contextRetentionExpiresAt({
        companyArchivedAt: null,
        roles: [closed("2026-02-01"), { archivedAt: null }],
      }),
    ).toBeNull();
  });

  it("has no day for an active Company with no Role", () => {
    expect(
      contextRetentionExpiresAt({ companyArchivedAt: null, roles: [] }),
    ).toBeNull();
  });

  it("starts from the Company's archive date when that is later, open Roles or none", () => {
    expect(
      iso(
        contextRetentionExpiresAt({
          companyArchivedAt: day("2026-07-01"),
          roles: [open],
        }),
      ),
    ).toBe("2026-09-29T00:00:00.000Z");
    expect(
      iso(
        contextRetentionExpiresAt({
          companyArchivedAt: day("2026-07-01"),
          roles: [],
        }),
      ),
    ).toBe("2026-09-29T00:00:00.000Z");
    expect(
      iso(
        contextRetentionExpiresAt({
          companyArchivedAt: day("2026-03-01"),
          roles: [closed("2026-05-01")],
        }),
      ),
    ).toBe("2026-07-30T00:00:00.000Z");
  });

  it("adds 90 UTC days, not calendar months, across a year end", () => {
    expect(
      iso(
        contextRetentionExpiresAt({
          companyArchivedAt: null,
          roles: [closed("2026-11-30")],
        }),
      ),
    ).toBe("2027-02-28T00:00:00.000Z");
  });
});

describe("contextItemRetentionExpiresAt", () => {
  it("has no day while the Company has none", () => {
    expect(contextItemRetentionExpiresAt(null, day("2026-01-01"))).toBeNull();
  });

  it("keeps the Company's day for an item received before it", () => {
    expect(
      iso(contextItemRetentionExpiresAt(day("2026-04-10"), day("2026-01-01"))),
    ).toBe("2026-04-10T00:00:00.000Z");
  });

  it("gives an item received after the Company's day passed its own 90 days", () => {
    expect(
      iso(contextItemRetentionExpiresAt(day("2026-04-10"), day("2026-06-01"))),
    ).toBe("2026-08-30T00:00:00.000Z");
  });

  it("redacts an old item of a long quiet Company at once and keeps a new one", () => {
    const company = day("2026-01-10");
    const now = day("2026-06-01");
    const old = contextItemRetentionExpiresAt(company, day("2025-11-01"));
    const fresh = contextItemRetentionExpiresAt(company, day("2026-05-30"));
    expect(old!.getTime()).toBeLessThanOrEqual(now.getTime());
    expect(fresh!.getTime()).toBeGreaterThan(now.getTime());
  });
});

describe("parseContextDeletionRequest", () => {
  const company = "10000000-0000-4000-8000-000000000001";
  const connection = "10000000-0000-4000-8000-000000000002";
  const item = "10000000-0000-4000-8000-000000000003";

  it("accepts each scope with exactly the ids it names", () => {
    expect(
      parseContextDeletionRequest({
        scope: "item",
        companyId: company,
        connectionId: null,
        itemId: item,
      }),
    ).toStrictEqual({
      ok: true,
      value: {
        scope: "item",
        companyId: company,
        connectionId: null,
        itemId: item,
      },
    });
    expect(
      parseContextDeletionRequest({
        scope: "connection",
        companyId: company,
        connectionId: connection,
        itemId: null,
      }),
    ).toStrictEqual({
      ok: true,
      value: {
        scope: "connection",
        companyId: company,
        connectionId: connection,
        itemId: null,
      },
    });
    expect(
      parseContextDeletionRequest({
        scope: "company",
        companyId: company,
        connectionId: null,
        itemId: null,
      }),
    ).toStrictEqual({
      ok: true,
      value: {
        scope: "company",
        companyId: company,
        connectionId: null,
        itemId: null,
      },
    });
  });

  it.each([
    ["an unknown scope", { scope: "everything", itemId: null }],
    ["a missing scope", { scope: undefined, itemId: null }],
    ["an item scope with no item", { scope: "item", itemId: null }],
    [
      "an item scope that also names a connection",
      { scope: "item", itemId: item, connectionId: connection },
    ],
    [
      "a connection scope with no connection",
      { scope: "connection", connectionId: null },
    ],
    [
      "a connection scope that also names an item",
      { scope: "connection", connectionId: connection, itemId: item },
    ],
    ["a company scope that names an item", { scope: "company", itemId: item }],
    [
      "a company scope that names a connection",
      { scope: "company", connectionId: connection },
    ],
    ["an item id that is not a uuid", { scope: "item", itemId: "abc" }],
    ["a company id that is not a uuid", { scope: "company", companyId: "x" }],
    [
      "an upper-case id",
      { scope: "company", companyId: "A0000000-0000-4000-8000-00000000000A" },
    ],
  ])("refuses %s", (_name, overrides) => {
    expect(
      parseContextDeletionRequest({
        companyId: company,
        connectionId: null,
        itemId: null,
        ...overrides,
      }),
    ).toStrictEqual({ ok: false, code: "invalid_request" });
  });
});
