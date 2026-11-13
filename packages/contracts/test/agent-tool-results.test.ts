import { describe, expect, it } from "vitest";

import {
  isToolResultKind,
  toolRefusalCodes,
  toolResultDataSchemas,
  toolResultKinds,
  toolResultSchemas,
} from "../src/index.js";

const guid = "00000000-0000-4000-8000-000000000001";
const company = { companyId: guid, name: "Northwind", slug: "northwind" };

const samples = {
  conversation_focus: {
    companyId: guid,
    companyName: "Northwind",
    roleId: guid,
    roleTitle: "Staff Engineer",
  },
  conversation_title: { applied: true, title: "Northwind staff engineer" },
  company_detail: {
    companyId: guid,
    logoVersion: null,
    name: "Northwind",
    primaryDomain: null,
    roleCounts: { active: 1, archived: 0, draft: 2 },
    slug: "northwind",
  },
  company_list: {
    companies: [
      {
        companyId: guid,
        logoVersion: "3",
        name: "Northwind",
        primaryDomain: "northwind.example.test",
        slug: "northwind",
      },
    ],
  },
  member_identity: {
    displayName: null,
    focus: { companyId: null, roleId: null },
    memberId: guid,
  },
  sourcing_run_proposal: {
    companyName: "Northwind",
    costCapMicroUsd: 2_500_000,
    expiresAt: "2026-11-13T10:30:00.000Z",
    proposalId: guid,
    requestedMatchCount: 50,
    roleId: guid,
    roleTitle: "Staff Engineer",
    thread: { number: 2, title: null },
    versionNumber: 3,
  },
  role_detail: {
    company,
    roleId: guid,
    setup: {
      hiringManagerConfigured: false,
      jobDescription: null,
      schedulingConfigured: false,
      slackChannelConfigured: true,
      weeklyApprovalTarget: 5,
    },
    status: "active",
    title: "Staff Engineer",
  },
  role_list: {
    company: null,
    counts: { active: 1, archived: 0, draft: 0 },
    roles: [
      {
        assignee: null,
        company,
        health: null,
        roleId: guid,
        status: "paused",
        title: "Staff Engineer",
      },
    ],
    status: "active",
  },
} as const satisfies Record<(typeof toolResultKinds)[number], unknown>;

describe("tool result kinds", () => {
  it("is a frozen list of unique lowercase tokens", () => {
    expect(Object.isFrozen(toolResultKinds)).toBe(true);
    expect(new Set(toolResultKinds).size).toBe(toolResultKinds.length);
    for (const kind of toolResultKinds) {
      expect(kind).toMatch(/^[a-z][a-z0-9_]*$/u);
    }
  });

  it("narrows a string to a kind only when it is registered", () => {
    expect(isToolResultKind("role_list")).toBe(true);
    expect(isToolResultKind("sourcing_run")).toBe(false);
    expect(isToolResultKind("toString")).toBe(false);
  });
});

describe("tool refusal codes", () => {
  it("is a frozen list of unique lowercase tokens", () => {
    expect(Object.isFrozen(toolRefusalCodes)).toBe(true);
    expect(new Set(toolRefusalCodes).size).toBe(toolRefusalCodes.length);
    for (const code of toolRefusalCodes) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/u);
    }
  });
});

describe("tool result data schemas", () => {
  it("has exactly one frozen schema for every kind", () => {
    expect(Object.isFrozen(toolResultDataSchemas)).toBe(true);
    expect(Object.keys(toolResultDataSchemas).toSorted()).toEqual(
      [...toolResultKinds].toSorted(),
    );
  });

  it.each(toolResultKinds)(
    "parses a sample %s and refuses an extra key",
    (kind) => {
      const sample = samples[kind];

      expect(toolResultDataSchemas[kind].safeParse(sample).success).toBe(true);
      expect(
        toolResultDataSchemas[kind].safeParse({ ...sample, extra: true })
          .success,
      ).toBe(false);
    },
  );

  it("accepts a focus that names a Company only, and one that names nothing", () => {
    for (const focus of [
      { ...samples.conversation_focus, roleId: null, roleTitle: null },
      {
        companyId: null,
        companyName: null,
        roleId: null,
        roleTitle: null,
      },
    ]) {
      expect(
        toolResultDataSchemas.conversation_focus.safeParse(focus).success,
      ).toBe(true);
    }
  });

  it("refuses a focus with a malformed id and a title that is empty or missing", () => {
    expect(
      toolResultDataSchemas.conversation_focus.safeParse({
        ...samples.conversation_focus,
        roleId: "not-an-id",
      }).success,
    ).toBe(false);
    expect(
      toolResultDataSchemas.conversation_title.safeParse({
        applied: false,
        title: "",
      }).success,
    ).toBe(false);
    expect(
      toolResultDataSchemas.conversation_title.safeParse({ applied: true })
        .success,
    ).toBe(false);
  });

  it("refuses a sourcing proposal with an unreadable expiry, an unknown key or a bad number", () => {
    const proposal = toolResultDataSchemas.sourcing_run_proposal;
    expect(proposal.safeParse(samples.sourcing_run_proposal).success).toBe(
      true,
    );
    for (const changed of [
      { expiresAt: "tomorrow" },
      { versionNumber: 0 },
      { requestedMatchCount: 0 },
      { costCapMicroUsd: -1 },
      { roleId: "not-an-id" },
      { thread: { number: 0, title: null } },
      { thread: { number: 1 } },
      { cost: "free" },
    ])
      expect(
        proposal.safeParse({ ...samples.sourcing_run_proposal, ...changed })
          .success,
      ).toBe(false);
  });

  it("refuses a status outside the Role lifecycle", () => {
    expect(
      toolResultDataSchemas.role_detail.safeParse({
        ...samples.role_detail,
        status: "deleted",
      }).success,
    ).toBe(false);
  });
});

describe("tool result envelope schemas", () => {
  const resource = {
    currentLockVersion: null,
    expectedLockVersion: "6",
    resourceId: guid,
    resourceType: "candidate",
  };

  it("has exactly one frozen schema for every kind", () => {
    expect(Object.isFrozen(toolResultSchemas)).toBe(true);
    expect(Object.keys(toolResultSchemas).toSorted()).toEqual(
      [...toolResultKinds].toSorted(),
    );
  });

  it.each(toolResultKinds)("parses every status of a %s result", (kind) => {
    const schema = toolResultSchemas[kind];
    const data = samples[kind];

    for (const result of [
      { data, replayed: false, status: "ok" },
      { data, proposalId: guid, status: "proposed" },
      { reason: "stale_version", resource, status: "conflict" },
      { code: "not_found", reason: "role_not_found", status: "refused" },
      { reason: "database_down", retryable: true, status: "unavailable" },
    ]) {
      expect(schema.safeParse(result).success, result.status).toBe(true);
    }
  });

  it.each(toolResultKinds)("refuses a %s result it does not know", (kind) => {
    const schema = toolResultSchemas[kind];
    const data = samples[kind];

    for (const result of [
      { data, replayed: false, status: "queued" },
      { data, replayed: false },
      { code: "teapot", reason: "x", status: "refused" },
      { code: "not_found", reason: 1, status: "refused" },
      {
        reason: "lock_conflict",
        resource: { ...resource, resourceId: 1 },
        status: "conflict",
      },
      { reason: "other", resource, status: "conflict" },
      { reason: "x", retryable: "yes", status: "unavailable" },
      { data, extra: true, replayed: false, status: "ok" },
      { data: { ...data, extra: true }, replayed: false, status: "ok" },
      null,
      "ok",
    ]) {
      expect(schema.safeParse(result).success).toBe(false);
    }
  });

  it("keeps an unknown conflict resource type, which readers word generically", () => {
    expect(
      toolResultSchemas.role_detail.safeParse({
        reason: "lock_conflict",
        resource: { ...resource, resourceType: "something_new" },
        status: "conflict",
      }).success,
    ).toBe(true);
  });
});
