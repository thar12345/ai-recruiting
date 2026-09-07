import { describe, expect, it } from "vitest";
import {
  parseEnrichmentMemberFacets,
  parseEnrichmentMemberFacetsQuery,
} from "../src/enrichment-member-facets.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-09-07T10:00:00.000Z";
const earlier = "2026-09-07T09:00:00.000Z";
const query = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  campaignId: id(3),
  pageMembershipIds: [id(10), id(11)],
};
function fixture() {
  const product = {
    schemaVersion: 1,
    publishedCount: 2,
    excludedCount: 0,
    verifiedCount: 1,
    missingHistoryCount: 0,
  };
  return {
    kind: "available",
    value: {
      schemaVersion: 1,
      companyId: id(4),
      roleId: id(5),
      campaignId: id(3),
      observedAt: at,
      pendingSlowAfterMinutes: 15,
      members: [
        {
          membershipId: id(10),
          batchId: id(6),
          baseStatus: "pending_enrichment",
          summary: { baseStatus: "pending_enrichment", bucket: "failed" },
        },
        {
          membershipId: id(11),
          batchId: id(6),
          baseStatus: "completed",
          summary: null,
        },
      ],
      batches: [
        {
          batchId: id(6),
          generation: 1,
          requestOutboxId: id(7),
          generationStartedAt: earlier,
          registeredAt: earlier,
          parentClaimedAt: earlier,
          halt: null,
          memberCount: 2,
          pendingCount: 1,
          failedCount: 1,
          stillFindingCount: 0,
          retryableMemberCount: 1,
          activeAttemptCount: 0,
          retryEligibility: {
            kind: "allowed",
            expectedGeneration: 1,
            reasonCode: null,
            retryAfter: null,
          },
          productFigure: {
            ...product,
            scope: { kind: "batch", campaignId: id(3), batchId: id(6) },
          },
        },
      ],
      details: [
        {
          membershipId: id(10),
          currentWork: {
            workItemId: id(20),
            membershipId: id(10),
            generation: 1,
            requestOutboxId: id(7),
            state: "failed",
            reasonCode: "dispatch_failed",
            currentAttemptId: null,
            nextEligibleAt: null,
            leaseExpiresAt: null,
            updatedAt: earlier,
          },
          attemptCount: 0,
          currentGenerationAttemptCount: 0,
          latestAttempt: null,
          failure: { kind: "work", reasonCode: "dispatch_failed" },
        },
        {
          membershipId: id(11),
          currentWork: null,
          attemptCount: 1,
          currentGenerationAttemptCount: 0,
          latestAttempt: {
            attemptId: id(31),
            membershipId: id(11),
            workItemId: id(21),
            generation: 0,
            attemptNumber: 1,
            status: "succeeded",
            outcome: "verified_personal",
            errorCode: null,
            identityMatch: "matched",
            requestedAt: earlier,
            completedAt: earlier,
          },
          failure: { kind: "none" },
        },
      ],
      summary: {
        failedCount: 1,
        stillFindingCount: 0,
        productFigure: {
          ...product,
          scope: { kind: "campaign", campaignId: id(3) },
        },
      },
    },
  };
}
function changed(path: readonly (string | number)[], value: unknown) {
  const result = fixture();
  let cursor: unknown = result;
  for (const key of path.slice(0, -1)) {
    if (typeof cursor !== "object" || cursor === null)
      throw new Error("Invalid synthetic path.");
    cursor = Reflect.get(cursor, key);
  }
  const key = path.at(-1);
  if (typeof cursor !== "object" || cursor === null || key === undefined)
    throw new Error("Invalid synthetic path.");
  Reflect.set(cursor, key, value);
  return result;
}
function parse(input: unknown = fixture()) {
  return parseEnrichmentMemberFacets(input, query);
}

describe("protected page context", () => {
  it("requires explicit bounded canonical distinct IDs, including a real empty page", () => {
    expect(parseEnrichmentMemberFacetsQuery(query)).toEqual(query);
    expect(
      parseEnrichmentMemberFacetsQuery({ ...query, pageMembershipIds: [] }),
    ).not.toBeNull();
    expect(
      parseEnrichmentMemberFacetsQuery({
        ...query,
        pageMembershipIds: Array.from({ length: 100 }, (_, n) => id(n + 100)),
      }),
    ).not.toBeNull();
  });
  it.each([
    undefined,
    {},
    { ...query, pageMembershipIds: undefined },
    { ...query, pageMembershipIds: [id(10), id(10)] },
    { ...query, pageMembershipIds: ["AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"] },
    {
      ...query,
      pageMembershipIds: Array.from({ length: 101 }, (_, n) => id(n + 100)),
    },
    { ...query, pageMembershipIds: ["00000000-0000-0000-0000-000000000000"] },
    { ...query, actorMemberId: "foreign-invalid-id" },
    { ...query, roleId: id(5) },
  ])("refuses missing/expanded/unbounded context %#", (input) => {
    expect(parseEnrichmentMemberFacetsQuery(input)).toBeNull();
  });
});

describe("rich enrichment facet", () => {
  it("keeps a no-call current failure separate from successful prior-generation history", () => {
    expect(parse()).toEqual(fixture());
    const output = parse();
    expect(
      output?.kind === "available" && output.value.details[1],
    ).toMatchObject({
      currentWork: null,
      latestAttempt: { generation: 0 },
      failure: { kind: "none" },
    });
  });
  it("keeps all scope operands on an empty/out-of-range detail page", () => {
    const input = { ...fixture(), value: { ...fixture().value, details: [] } };
    expect(
      parseEnrichmentMemberFacets(input, { ...query, pageMembershipIds: [] }),
    ).toEqual(input);
  });
  it("accepts an empty campaign without invented work, history or percentages", () => {
    const input = fixture();
    const empty = {
      ...input,
      value: {
        ...input.value,
        members: [],
        batches: [],
        details: [],
        summary: {
          failedCount: 0,
          stillFindingCount: 0,
          productFigure: {
            ...input.value.summary.productFigure,
            publishedCount: 0,
            verifiedCount: 0,
          },
        },
      },
    };
    expect(
      parseEnrichmentMemberFacets(empty, { ...query, pageMembershipIds: [] }),
    ).toEqual(empty);
  });
  it("preserves unavailable as unavailable", () => {
    expect(parse({ kind: "unavailable" })).toEqual({ kind: "unavailable" });
  });
  it("keeps a terminal ambiguity eligible for an explicit batch Retry", () => {
    const input = fixture();
    const first = input.value.details[0]!;
    const attempt = {
      attemptId: id(30),
      membershipId: id(10),
      workItemId: id(20),
      generation: 1,
      attemptNumber: 2,
      status: "failed",
      outcome: "error",
      errorCode: "ambiguous",
      identityMatch: null,
      requestedAt: earlier,
      completedAt: earlier,
    };
    const details = [
      {
        ...first,
        currentWork: {
          ...first.currentWork,
          reasonCode: "ambiguous",
          currentAttemptId: id(30),
        },
        attemptCount: 2,
        currentGenerationAttemptCount: 2,
        latestAttempt: attempt,
        failure: { kind: "work", reasonCode: "ambiguous" },
      },
      input.value.details[1],
    ];
    expect(
      parse({ ...input, value: { ...input.value, details } }),
    ).not.toBeNull();
  });
  it("labels a current failed automatic attempt without granting explicit Retry", () => {
    const input = fixture();
    const first = input.value.details[0]!;
    const batch = input.value.batches[0]!;
    const attempt = {
      attemptId: id(30),
      membershipId: id(10),
      workItemId: id(20),
      generation: 1,
      attemptNumber: 1,
      status: "failed",
      outcome: "error",
      errorCode: "provider_rate_limited",
      identityMatch: null,
      requestedAt: earlier,
      completedAt: earlier,
    };
    const details = [
      {
        ...first,
        currentWork: {
          ...first.currentWork,
          state: "waiting",
          reasonCode: "provider_rate_limited",
          currentAttemptId: id(30),
          nextEligibleAt: "2026-09-07T10:01:00.000Z",
        },
        attemptCount: 1,
        currentGenerationAttemptCount: 1,
        latestAttempt: attempt,
        failure: {
          kind: "attempt",
          attemptId: id(30),
          reasonCode: "provider_rate_limited",
        },
      },
      input.value.details[1],
    ];
    const batches = [
      {
        ...batch,
        retryableMemberCount: 0,
        retryEligibility: {
          kind: "unavailable",
          expectedGeneration: 1,
          reasonCode: "batch_in_progress",
          retryAfter: null,
        },
      },
    ];
    expect(
      parse({ ...input, value: { ...input.value, details, batches } }),
    ).not.toBeNull();
    // Changing every summary consistently cannot conceal exact current failure
    // evidence in the page detail while that automatic attempt is waiting.
    expect(
      parse({
        ...input,
        value: {
          ...input.value,
          members: [
            {
              ...input.value.members[0],
              summary: {
                baseStatus: "pending_enrichment",
                bucket: "still_finding",
              },
            },
            input.value.members[1],
          ],
          details: [{ ...details[0], failure: { kind: "none" } }, details[1]],
          batches: [{ ...batches[0], failedCount: 0, stillFindingCount: 1 }],
          summary: {
            ...input.value.summary,
            failedCount: 0,
            stillFindingCount: 1,
          },
        },
      }),
    ).toBeNull();
  });
  it.each([0, 1])(
    "checks full-scope blocked members against product exclusions (%s)",
    (excludedCount) => {
      const input = fixture();
      const batch = input.value.batches[0]!;
      const first = input.value.details[0]!;
      const result = parse({
        ...input,
        value: {
          ...input.value,
          members: [
            { ...input.value.members[0], baseStatus: "blocked", summary: null },
            input.value.members[1],
          ],
          details: [
            {
              ...first,
              currentWork: {
                ...first.currentWork,
                state: "blocked",
                reasonCode: "suppressed",
              },
              failure: { kind: "none" },
            },
            input.value.details[1],
          ],
          batches: [
            {
              ...batch,
              pendingCount: 0,
              failedCount: 0,
              stillFindingCount: 0,
              retryableMemberCount: 0,
              retryEligibility: {
                kind: "unavailable",
                expectedGeneration: 1,
                reasonCode: "nothing_to_retry",
                retryAfter: null,
              },
              productFigure: { ...batch.productFigure, excludedCount },
            },
          ],
          summary: {
            failedCount: 0,
            stillFindingCount: 0,
            productFigure: {
              ...input.value.summary.productFigure,
              excludedCount,
            },
          },
        },
      });
      expect(result === null).toBe(excludedCount === 0);
    },
  );
  it("does not turn fifteen-minute slowness into a failure or Retry", () => {
    const input = fixture();
    const first = input.value.details[0]!;
    const batch = input.value.batches[0]!;
    const details = [
      {
        ...first,
        currentWork: {
          ...first.currentWork,
          state: "queued",
          reasonCode: null,
        },
        failure: { kind: "none" },
      },
      input.value.details[1],
    ];
    const members = [
      {
        ...input.value.members[0],
        summary: { baseStatus: "pending_enrichment", bucket: "still_finding" },
      },
      input.value.members[1],
    ];
    const batches = [
      {
        ...batch,
        failedCount: 0,
        stillFindingCount: 1,
        retryableMemberCount: 0,
        retryEligibility: {
          kind: "unavailable",
          expectedGeneration: 1,
          reasonCode: "batch_in_progress",
          retryAfter: null,
        },
      },
    ];
    expect(
      parse({
        ...input,
        value: {
          ...input.value,
          members,
          details,
          batches,
          summary: {
            ...input.value.summary,
            failedCount: 0,
            stillFindingCount: 1,
          },
        },
      }),
    ).not.toBeNull();
  });
  it.each([0, 1])(
    "checks declared active attempts against the contained processing row (%s)",
    (activeAttemptCount) => {
      const input = fixture();
      const first = input.value.details[0]!;
      const batch = input.value.batches[0]!;
      const attempt = {
        attemptId: id(30),
        membershipId: id(10),
        workItemId: id(20),
        generation: 1,
        attemptNumber: 1,
        status: "processing",
        outcome: null,
        errorCode: null,
        identityMatch: null,
        requestedAt: earlier,
        completedAt: null,
      };
      const details = [
        {
          ...first,
          currentWork: {
            ...first.currentWork,
            state: "processing",
            reasonCode: null,
            currentAttemptId: id(30),
            leaseExpiresAt: "2026-09-07T10:05:00.000Z",
          },
          attemptCount: 1,
          currentGenerationAttemptCount: 1,
          latestAttempt: attempt,
          failure: { kind: "none" },
        },
        input.value.details[1],
      ];
      const members = [
        {
          ...input.value.members[0],
          summary: {
            baseStatus: "pending_enrichment",
            bucket: "still_finding",
          },
        },
        input.value.members[1],
      ];
      const batches = [
        {
          ...batch,
          failedCount: 0,
          stillFindingCount: 1,
          retryableMemberCount: 0,
          activeAttemptCount,
          retryEligibility: {
            kind: "unavailable",
            expectedGeneration: 1,
            reasonCode: "recovering",
            retryAfter: null,
          },
        },
      ];
      const result = parse({
        ...input,
        value: {
          ...input.value,
          members,
          details,
          batches,
          summary: {
            ...input.value.summary,
            failedCount: 0,
            stillFindingCount: 1,
          },
        },
      });
      expect(result === null).toBe(activeAttemptCount === 0);
    },
  );
  it("does not promote historical failure or a batch halt into current failure", () => {
    const input = fixture();
    const first = input.value.details[0]!;
    const batch = input.value.batches[0]!;
    const oldAttempt = {
      attemptId: id(30),
      membershipId: id(10),
      workItemId: id(22),
      generation: 0,
      attemptNumber: 1,
      status: "failed",
      outcome: "error",
      errorCode: "provider_response_malformed",
      identityMatch: null,
      requestedAt: earlier,
      completedAt: earlier,
    };
    const members = [
      {
        ...input.value.members[0],
        summary: { baseStatus: "pending_enrichment", bucket: "still_finding" },
      },
      input.value.members[1],
    ];
    const batches = [
      {
        ...batch,
        failedCount: 0,
        stillFindingCount: 1,
        retryableMemberCount: 0,
        halt: { reasonCode: "provider_not_entitled", haltedAt: earlier },
        retryEligibility: {
          kind: "unavailable",
          expectedGeneration: 1,
          reasonCode: "recovering",
          retryAfter: null,
        },
      },
    ];
    for (const currentWork of [
      null,
      { ...first.currentWork, state: "queued", reasonCode: null },
    ]) {
      const details = [
        {
          ...first,
          currentWork,
          attemptCount: 1,
          latestAttempt: oldAttempt,
          failure: { kind: "none" },
        },
        input.value.details[1],
      ];
      expect(
        parse({
          ...input,
          value: {
            ...input.value,
            members,
            details,
            batches,
            summary: {
              ...input.value.summary,
              failedCount: 0,
              stillFindingCount: 1,
            },
          },
        }),
      ).not.toBeNull();
    }
  });
  it("represents lifecycle-held failure without inventing an attempt", () => {
    const input = fixture();
    const first = input.value.details[0]!;
    const batch = input.value.batches[0]!;
    const details = [
      {
        ...first,
        currentWork: {
          ...first.currentWork,
          state: "held",
          reasonCode: "role_inactive",
        },
        failure: { kind: "work", reasonCode: "role_inactive" },
      },
      input.value.details[1],
    ];
    const batches = [
      {
        ...batch,
        halt: { reasonCode: "role_inactive", haltedAt: earlier },
        retryEligibility: {
          kind: "unavailable",
          expectedGeneration: 1,
          reasonCode: "not_found",
          retryAfter: null,
        },
      },
    ];
    expect(
      parse({ ...input, value: { ...input.value, details, batches } }),
    ).not.toBeNull();
  });
  it("preserves missing historical contact evidence in the independent product figure", () => {
    const input = fixture();
    const product = input.value.summary.productFigure;
    const batch = input.value.batches[0]!;
    expect(
      parse({
        ...input,
        value: {
          ...input.value,
          batches: [
            {
              ...batch,
              productFigure: {
                ...batch.productFigure,
                verifiedCount: 0,
                missingHistoryCount: 1,
              },
            },
          ],
          summary: {
            ...input.value.summary,
            productFigure: {
              ...product,
              verifiedCount: 0,
              missingHistoryCount: 1,
            },
          },
        },
      }),
    ).not.toBeNull();
  });
  it("retains a real rolling-budget time and refuses a fabricated recovery time", () => {
    const after = {
      kind: "after",
      expectedGeneration: 1,
      reasonCode: "retry_budget",
      retryAfter: "2026-09-08T09:00:00.000Z",
    };
    expect(
      parse(changed(["value", "batches", 0, "retryEligibility"], after)),
    ).not.toBeNull();
    expect(
      parse(
        changed(["value", "batches", 0, "retryEligibility"], {
          ...after,
          kind: "unavailable",
          reasonCode: "recovering",
        }),
      ),
    ).toBeNull();
  });
  it.each([
    [["value", "schemaVersion"], 2],
    [["value", "campaignId"], id(99)],
    [["value", "companyId"], "invalid"],
    [["value", "roleId"], null],
    [["value", "observedAt"], "2026-02-30T00:00:00.000Z"],
    [["value", "pendingSlowAfterMinutes"], 0],
    [["value", "summary", "failedCount"], 0],
    [["value", "summary", "stillFindingCount"], 1],
    [["value", "summary", "productFigure", "verifiedCount"], 0],
    [["value", "summary", "productFigure", "scope", "campaignId"], id(99)],
    [["value", "members", 0, "batchId"], id(99)],
    [["value", "members", 0, "summary", "bucket"], "queued"],
    [["value", "members", 0, "baseStatus"], "failed"],
    [
      ["value", "members", 1, "summary"],
      { baseStatus: "pending_enrichment", bucket: "failed" },
    ],
    [["value", "batches", 0, "generation"], 0],
    [["value", "batches", 0, "memberCount"], 1],
    [["value", "batches", 0, "pendingCount"], 2],
    [["value", "batches", 0, "failedCount"], 0],
    [["value", "batches", 0, "retryableMemberCount"], 0],
    [["value", "batches", 0, "activeAttemptCount"], 1],
    [["value", "batches", 0, "registeredAt"], null],
    [["value", "batches", 0, "requestOutboxId"], null],
    [
      ["value", "batches", 0, "halt"],
      { reasonCode: "provider_raw_message", haltedAt: earlier },
    ],
    [
      ["value", "batches", 0, "halt"],
      {
        reasonCode: "provider_not_entitled",
        haltedAt: "2026-09-08T00:00:00.000Z",
      },
    ],
    [["value", "batches", 0, "productFigure", "scope", "batchId"], id(99)],
    [["value", "details", 0, "currentWork", "generation"], 0],
    [["value", "details", 0, "currentWork", "requestOutboxId"], id(99)],
    [["value", "details", 0, "currentWork", "membershipId"], id(11)],
    [["value", "details", 0, "currentWork", "state"], "unknown"],
    [["value", "details", 0, "currentWork", "claimToken"], id(88)],
    [["value", "details", 0, "currentWork", "leaseExpiresAt"], at],
    [["value", "details", 0, "attemptCount"], 1],
    [["value", "details", 0, "failure"], { kind: "none" }],
    [
      ["value", "details", 0, "failure"],
      { kind: "work", reasonCode: "ambiguous" },
    ],
    [["value", "details", 1, "currentGenerationAttemptCount"], 1],
    [["value", "details", 1, "latestAttempt", "membershipId"], id(10)],
    [["value", "details", 1, "latestAttempt", "generation"], 2],
    [["value", "details", 1, "latestAttempt", "identityMatch"], "uncertain"],
    [["value", "details", 1, "latestAttempt", "errorCode"], "provider_timeout"],
    [["value", "details", 1, "latestAttempt", "completedAt"], null],
    [
      ["value", "details", 1, "latestAttempt", "emailAddress"],
      "synthetic@example.invalid",
    ],
    [
      ["value", "details", 1, "latestAttempt", "providerRequestId"],
      "not-for-the-member-surface",
    ],
    [
      ["value", "details", 1, "failure"],
      { kind: "attempt", attemptId: id(31), reasonCode: "ambiguous" },
    ],
  ] as const)(
    "refuses incoherent or private field at %j",
    (path, replacement) => {
      expect(parse(changed(path, replacement))).toBeNull();
    },
  );
  it("rejects duplicate, missing and foreign detail IDs without truncating totals", () => {
    const input = fixture();
    for (const details of [
      [],
      [input.value.details[0], input.value.details[0]],
      [...input.value.details, input.value.details[0]],
      [
        { ...input.value.details[0], membershipId: id(99) },
        input.value.details[1],
      ],
    ])
      expect(
        parse({ ...input, value: { ...input.value, details } }),
      ).toBeNull();
    expect(
      parse({
        ...input,
        value: {
          ...input.value,
          members: [input.value.members[0], input.value.members[0]],
        },
      }),
    ).toBeNull();
    expect(
      parse({
        ...input,
        value: {
          ...input.value,
          batches: [...input.value.batches, input.value.batches[0]],
        },
      }),
    ).toBeNull();
  });
});
