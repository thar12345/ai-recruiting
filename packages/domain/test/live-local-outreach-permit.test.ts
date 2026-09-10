import { describe, expect, it } from "vitest";

import {
  canonicalLiveLocalOutreachPermitClaimsBytes,
  canonicalLiveLocalSendingPlanBytes,
  canonicalLiveLocalTestRecipientAddress,
  liveLocalOutreachPermitMaximumTtlMs,
  normalizeSendingIdentity,
  parseLiveLocalOutreachPermitClaimsV1,
  parseLiveLocalSendingPlanV1,
} from "../src/index.js";

const ids = {
  campaign: "44444444-4444-4444-8444-444444444444",
  campaignVersion: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  candidacy: "55555555-5555-4555-8555-555555555555",
  candidacy2: "99999999-9999-4999-8999-999999999999",
  candidacy3: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  company: "22222222-2222-4222-8222-222222222222",
  person: "66666666-6666-4666-8666-666666666666",
  person2: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  person3: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  role: "33333333-3333-4333-8333-333333333333",
  run: "11111111-1111-4111-8111-111111111111",
};

function subjects() {
  return [
    {
      candidacyId: ids.candidacy,
      personId: ids.person,
      testRecipient: {
        digest: `hmac-sha256:${"b".repeat(64)}`,
        kind: "hmac-sha256",
      },
    },
    {
      candidacyId: ids.candidacy2,
      personId: ids.person2,
      testRecipient: {
        digest: `hmac-sha256:${"c".repeat(64)}`,
        kind: "hmac-sha256",
      },
    },
    {
      candidacyId: ids.candidacy3,
      personId: ids.person3,
      testRecipient: {
        digest: `hmac-sha256:${"d".repeat(64)}`,
        kind: "hmac-sha256",
      },
    },
  ];
}

function claims(overrides: Record<string, unknown> = {}) {
  return {
    actorMemberId: "88888888-8888-4888-8888-888888888888",
    audience: "provena-live-local-outreach",
    bounds: {
      campaignMutations: 0,
      contactEnrichmentCalls: 0,
      contactEnrichmentCredits: 0,
      orders: 0,
      recipients: 1,
      sends: 1,
    },
    campaignId: ids.campaign,
    campaignVersionId: ids.campaignVersion,
    capabilities: ["email_send", "recipient_release"],
    companyId: ids.company,
    databaseIdentity: `sha256:${"a".repeat(64)}`,
    expiresAt: "2026-09-10T12:10:00.000Z",
    issuedAt: "2026-09-10T12:00:00.000Z",
    phase: "outreach_execution",
    roleId: ids.role,
    runId: ids.run,
    schemaVersion: 1,
    sendingInboxId: "77777777-7777-4777-8777-777777777777",
    subjects: subjects(),
    ...overrides,
  };
}

function enrichmentClaims(overrides: Record<string, unknown> = {}) {
  const value = claims({
    bounds: {
      campaignMutations: 0,
      contactEnrichmentCalls: 3,
      contactEnrichmentCredits: 6,
      orders: 0,
      recipients: 0,
      sends: 0,
    },
    capabilities: ["contact_enrichment"],
    phase: "contact_enrichment",
    subjects: subjects(),
    ...overrides,
  });
  if (!Object.hasOwn(overrides, "sendingInboxId"))
    Reflect.deleteProperty(value, "sendingInboxId");
  if (!Object.hasOwn(overrides, "campaignVersionId"))
    Reflect.deleteProperty(value, "campaignVersionId");
  return value;
}

describe("live-local outreach permit claims", () => {
  it("closes and orders claims before producing deterministic UTF-8 bytes", () => {
    const parsed = parseLiveLocalOutreachPermitClaimsV1(claims());
    expect(parsed?.capabilities).toEqual(["email_send", "recipient_release"]);
    const first = new TextDecoder().decode(
      canonicalLiveLocalOutreachPermitClaimsBytes(parsed!),
    );
    const reordered = parseLiveLocalOutreachPermitClaimsV1({
      ...claims(),
      capabilities: [...claims().capabilities].reverse(),
    });
    expect(
      new TextDecoder().decode(
        canonicalLiveLocalOutreachPermitClaimsBytes(reordered!),
      ),
    ).toBe(first);
    expect(first).toContain(
      '"actorMemberId":"88888888-8888-4888-8888-888888888888"',
    );
    expect(first).toContain('"phase":"outreach_execution"');
  });

  it("canonicalizes an operator-entered test address explicitly", () => {
    expect(canonicalLiveLocalTestRecipientAddress(" Owner@Example.COM ")).toBe(
      "owner@example.com",
    );
    expect(canonicalLiveLocalTestRecipientAddress("not-an-address")).toBeNull();
  });

  it.each([
    ["unknown key", () => claims({ extra: true })],
    ["wrong audience", () => claims({ audience: "other" })],
    ["wrong version", () => claims({ schemaVersion: 2 })],
    ["missing actor", () => ({ ...claims(), actorMemberId: undefined })],
    [
      "noncanonical UUID",
      () => claims({ runId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" }),
    ],
    [
      "raw database URL",
      () => claims({ databaseIdentity: "postgres://secret" }),
    ],
    ["noncanonical time", () => claims({ issuedAt: "2026-09-10T12:00:00Z" })],
    [
      "expired at issue",
      () => claims({ expiresAt: "2026-09-10T12:00:00.000Z" }),
    ],
    [
      "long TTL",
      () =>
        claims({
          expiresAt: new Date(
            Date.parse("2026-09-10T12:00:00.000Z") +
              liveLocalOutreachPermitMaximumTtlMs +
              1,
          ).toISOString(),
        }),
    ],
    ["unknown capability", () => claims({ capabilities: ["root"] })],
    [
      "capability without bound",
      () => claims({ capabilities: ["contact_enrichment"] }),
    ],
    [
      "bound without capability",
      () =>
        claims({
          bounds: {
            ...claims().bounds,
            contactEnrichmentCalls: 1,
            contactEnrichmentCredits: 2,
          },
        }),
    ],
    [
      "absolute bound exceeded",
      () => claims({ bounds: { ...claims().bounds, sends: 10 } }),
    ],
    [
      "recipient count exceeds allowlist",
      () => claims({ bounds: { ...claims().bounds, recipients: 4 } }),
    ],
    [
      "raw recipient address",
      () =>
        claims({
          subjects: [
            {
              ...claims().subjects[0],
              testRecipient: { address: "owner@example.com", kind: "address" },
            },
            ...claims().subjects.slice(1),
          ],
        }),
    ],
    [
      "unkeyed recipient digest",
      () =>
        claims({
          subjects: [
            {
              ...claims().subjects[0],
              testRecipient: {
                digest: `sha256:${"b".repeat(64)}`,
                kind: "hmac-sha256",
              },
            },
            ...claims().subjects.slice(1),
          ],
        }),
    ],
    [
      "duplicate subject",
      () =>
        claims({
          subjects: [
            claims().subjects[0],
            claims().subjects[0],
            claims().subjects[2],
          ],
        }),
    ],
    [
      "fewer than three subjects",
      () => claims({ subjects: subjects().slice(0, 2) }),
    ],
    [
      "more than three subjects",
      () => claims({ subjects: [...subjects(), { ...subjects()[2] }] }),
    ],
    ["missing execution inbox", () => claims({ sendingInboxId: undefined })],
    [
      "missing execution campaign version",
      () => claims({ campaignVersionId: undefined }),
    ],
    [
      "setup plan digest on execution",
      () => claims({ sendingPlanDigest: `sha256:${"c".repeat(64)}` }),
    ],
  ])("refuses %s", (_label, build) => {
    expect(parseLiveLocalOutreachPermitClaimsV1(build())).toBeNull();
  });

  it("accepts a digest recipient with the required provisioned inbox", () => {
    expect(parseLiveLocalOutreachPermitClaimsV1(claims())?.sendingInboxId).toBe(
      "77777777-7777-4777-8777-777777777777",
    );
  });

  it("accepts only an exact plan-bound Instantly order in setup phase", () => {
    const setupWithUndefinedInbox = claims({
      bounds: {
        campaignMutations: 0,
        contactEnrichmentCalls: 0,
        contactEnrichmentCredits: 0,
        orders: 1,
        recipients: 0,
        sends: 0,
      },
      capabilities: ["instantly_order"],
      phase: "sending_setup",
      sendingInboxId: undefined,
      sendingPlanDigest: `sha256:${"c".repeat(64)}`,
    });
    const setup = { ...setupWithUndefinedInbox };
    Reflect.deleteProperty(setup, "sendingInboxId");
    Reflect.deleteProperty(setup, "campaignVersionId");
    expect(parseLiveLocalOutreachPermitClaimsV1(setup)?.phase).toBe(
      "sending_setup",
    );
    const setupWithoutPlan = { ...setup };
    Reflect.deleteProperty(setupWithoutPlan, "sendingPlanDigest");
    expect(parseLiveLocalOutreachPermitClaimsV1(setupWithoutPlan)).toBeNull();
    expect(
      parseLiveLocalOutreachPermitClaimsV1({
        ...setup,
        capabilities: ["instantly_order", "contact_enrichment"],
      }),
    ).toBeNull();
    expect(
      parseLiveLocalOutreachPermitClaimsV1({
        ...setup,
        sendingInboxId: "77777777-7777-4777-8777-777777777777",
      }),
    ).toBeNull();
  });

  it("accepts an exact three-subject CE-only phase without sending state", () => {
    const parsed = parseLiveLocalOutreachPermitClaimsV1(enrichmentClaims());
    expect(parsed).toMatchObject({
      capabilities: ["contact_enrichment"],
      phase: "contact_enrichment",
      subjects: expect.arrayContaining([
        expect.objectContaining({ candidacyId: ids.candidacy }),
        expect.objectContaining({ candidacyId: ids.candidacy2 }),
        expect.objectContaining({ candidacyId: ids.candidacy3 }),
      ]),
    });
    expect(parsed).not.toHaveProperty("sendingInboxId");
    expect(parsed).not.toHaveProperty("sendingPlanDigest");
    expect(
      parseLiveLocalOutreachPermitClaimsV1(
        enrichmentClaims({
          bounds: {
            ...enrichmentClaims().bounds,
            contactEnrichmentCalls: 1,
            contactEnrichmentCredits: 1,
          },
        }),
      )?.bounds,
    ).toMatchObject({ contactEnrichmentCalls: 1, contactEnrichmentCredits: 1 });
  });

  it.each([
    [
      "fewer than three subjects",
      () =>
        enrichmentClaims({ subjects: enrichmentClaims().subjects.slice(0, 2) }),
    ],
    [
      "an inbox",
      () =>
        enrichmentClaims({
          sendingInboxId: "77777777-7777-4777-8777-777777777777",
        }),
    ],
    [
      "a sending plan",
      () => enrichmentClaims({ sendingPlanDigest: `sha256:${"c".repeat(64)}` }),
    ],
    [
      "an extra capability",
      () =>
        enrichmentClaims({
          capabilities: ["contact_enrichment", "recipient_release"],
          bounds: { ...enrichmentClaims().bounds, recipients: 1 },
        }),
    ],
    [
      "zero calls",
      () =>
        enrichmentClaims({
          bounds: {
            ...enrichmentClaims().bounds,
            contactEnrichmentCalls: 0,
            contactEnrichmentCredits: 0,
          },
        }),
    ],
    [
      "more calls than subjects",
      () =>
        enrichmentClaims({
          bounds: {
            ...enrichmentClaims().bounds,
            contactEnrichmentCalls: 4,
          },
        }),
    ],
    [
      "credits below calls",
      () =>
        enrichmentClaims({
          bounds: {
            ...enrichmentClaims().bounds,
            contactEnrichmentCredits: 2,
          },
        }),
    ],
    [
      "more than two credits per subject",
      () =>
        enrichmentClaims({
          bounds: {
            ...enrichmentClaims().bounds,
            contactEnrichmentCredits: 7,
          },
        }),
    ],
    [
      "any non-CE liability",
      () =>
        enrichmentClaims({
          capabilities: ["contact_enrichment", "campaign_mutation"],
          bounds: { ...enrichmentClaims().bounds, campaignMutations: 1 },
        }),
    ],
  ])("refuses a CE phase with %s", (_label, build) => {
    expect(parseLiveLocalOutreachPermitClaimsV1(build())).toBeNull();
  });

  it("keeps CE and order authority out of outreach execution", () => {
    expect(
      parseLiveLocalOutreachPermitClaimsV1(
        claims({
          capabilities: [
            "contact_enrichment",
            "email_send",
            "recipient_release",
          ],
          bounds: {
            ...claims().bounds,
            contactEnrichmentCalls: 1,
            contactEnrichmentCredits: 1,
          },
        }),
      ),
    ).toBeNull();
  });

  it("binds each authorized campaign mutation operation at most once", () => {
    const parsed = parseLiveLocalOutreachPermitClaimsV1(
      claims({
        bounds: { ...claims().bounds, campaignMutations: 5 },
        campaignMutationBounds: {
          activate: 1,
          configureDay: 1,
          create: 1,
          pause: 1,
          update: 1,
        },
        capabilities: ["campaign_mutation", "email_send", "recipient_release"],
      }),
    );
    expect(parsed?.campaignVersionId).toBe(ids.campaignVersion);
    expect(parsed?.campaignMutationBounds).toEqual({
      activate: 1,
      configureDay: 1,
      create: 1,
      pause: 1,
      update: 1,
    });
    expect(
      parseLiveLocalOutreachPermitClaimsV1(
        claims({
          bounds: { ...claims().bounds, campaignMutations: 2 },
          campaignMutationBounds: {
            activate: 2,
            configureDay: 0,
            create: 0,
            pause: 0,
            update: 0,
          },
          capabilities: [
            "campaign_mutation",
            "email_send",
            "recipient_release",
          ],
        }),
      ),
    ).toBeNull();
  });
});

describe("live-local sending plan", () => {
  it("normalizes and deterministically orders the exact phase-one plan", () => {
    const parsed = parseLiveLocalSendingPlanV1({
      domainName: " Careers.Example.COM ",
      mailboxes: [
        {
          firstName: " Sample ",
          lastName: " Operator ",
          localPart: "sample",
          title: " Head  of Talent ",
        },
        {
          firstName: "Test",
          lastName: " Sender",
          localPart: "owner",
          title: "Talent Lead",
        },
      ],
      orderType: "dfy",
      product: "google",
      schemaVersion: 1,
    });
    expect(parsed).toEqual({
      domainName: "careers.example.com",
      mailboxes: [
        {
          firstName: "Test",
          lastName: "Sender",
          localPart: "owner",
          title: "Talent Lead",
        },
        {
          firstName: "Sample",
          lastName: "Operator",
          localPart: "sample",
          title: "Head of Talent",
        },
      ],
      orderType: "dfy",
      product: "google",
      schemaVersion: 1,
    });
    const authoritativeIdentity = normalizeSendingIdentity({
      firstName: "Test",
      lastName: " Sender",
      title: "Talent Lead",
    });
    expect(authoritativeIdentity.ok).toBe(true);
    if (!authoritativeIdentity.ok) throw new Error("invalid test identity");
    expect(parsed?.mailboxes[0]).toEqual({
      ...authoritativeIdentity.value,
      localPart: "owner",
    });
    expect(
      new TextDecoder().decode(canonicalLiveLocalSendingPlanBytes(parsed!)),
    ).toBe(
      '{"domainName":"careers.example.com","mailboxes":[{"firstName":"Test","lastName":"Sender","localPart":"owner","title":"Talent Lead"},{"firstName":"Sample","lastName":"Operator","localPart":"sample","title":"Head of Talent"}],"orderType":"dfy","product":"google","schemaVersion":1}',
    );
  });

  it.each([
    null,
    {},
    {
      domainName: "example.com",
      mailboxes: [],
      orderType: "dfy",
      product: "google",
      schemaVersion: 1,
    },
    {
      domainName: "example.com",
      mailboxes: [
        { firstName: "A", lastName: "B", localPart: "a", title: "C" },
      ],
      orderType: "extra_accounts",
      product: "google",
      schemaVersion: 1,
    },
    {
      domainName: "example.com",
      mailboxes: [{ firstName: "", lastName: "B", localPart: "a", title: "C" }],
      orderType: "dfy",
      product: "google",
      schemaVersion: 1,
    },
    {
      domainName: "example.com",
      mailboxes: [
        {
          firstName: "A",
          lastName: "B",
          localPart: "bad+tag",
          title: "C",
        },
      ],
      orderType: "dfy",
      product: "google",
      schemaVersion: 1,
    },
    {
      domainName: "example.com",
      mailboxes: [{ firstName: "A", lastName: "B", localPart: "a", title: "" }],
      orderType: "dfy",
      product: "google",
      schemaVersion: 1,
    },
  ])("refuses a malformed plan %#", (input) => {
    expect(parseLiveLocalSendingPlanV1(input)).toBeNull();
  });
});
