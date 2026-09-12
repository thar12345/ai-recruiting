import { describe, expect, it, vi } from "vitest";

import {
  executeSourcingEnrichmentCall,
  registerSourcingEnrichmentWork,
  unavailableSourcingPersonEnrich,
  type SourcingEnrichmentStore,
  type SourcingPersonEnrichOutcome,
  type SourcingPersonEnrichPort,
} from "../src/index.ts";

const runId = "77000000-0000-4000-8000-000000000040";
const correlationId = "77000000-0000-4000-8000-000000000050";
const attemptId = "77000000-0000-4000-8000-000000000101";
const claimToken = "77000000-0000-4000-8000-000000000102";
const workItemId = "77000000-0000-4000-8000-000000000103";
const profileUrl = "https://www.linkedin.com/in/synthetic-candidate";
const command = Object.freeze({
  correlationId,
  includeDevPlatform: true,
  sourcingRunId: runId,
});
const now = new Date("2026-09-12T12:00:00.000Z");
const clock = Object.freeze({ now: () => now });
const counts = {
  calling: 0,
  cancelled: 0,
  failed: 0,
  items: 1,
  loaded: 1,
  notFound: 0,
  pending: 0,
  redacted: 0,
  skipped: 0,
  stage2Registered: 1,
  stage2Unavailable: 0,
};

function calling(
  phase: "profile" | "dev_platform" = "profile",
  leaseExpiresAt = "2026-09-12T12:02:00.000Z",
) {
  return {
    attemptId,
    claimToken,
    expectedProviderPersonId: 4242,
    generation: 1 as const,
    leaseExpiresAt,
    maxCreditsMilli: phase === "profile" ? (1000 as const) : (2000 as const),
    outcome: "calling" as const,
    phase,
    profileUrl,
    requestHash: "a".repeat(64),
    schemaVersion: 1 as const,
    workItemId,
  };
}

function person(overrides: Record<string, unknown> = {}) {
  return {
    crustdata_person_id: 4242,
    basic_profile: {
      name: "Synthetic Candidate",
      headline: "Senior Software Engineer",
      current_title: "Senior Software Engineer",
      summary: "Builds payment systems. Leads the ledger team.",
      location: { raw: "New York, New York, United States" },
    },
    social_handles: {
      professional_network_identifier: { profile_url: profileUrl },
    },
    experience: {
      employment_details: {
        current: [
          {
            name: "Synthetic Payments",
            title: "Senior Software Engineer",
            description: "Owned the ledger. Migrated it to an event log.",
            start_date: "2022-01-01T00:00:00",
          },
        ],
        past: [],
      },
    },
    education: { schools: [] },
    skills: { professional_network_skills: ["Go", "Kafka"] },
    ...overrides,
  };
}

function store(
  admission: Awaited<
    ReturnType<SourcingEnrichmentStore["admitSourcingEnrichmentCall"]>
  >,
): SourcingEnrichmentStore {
  return {
    admitSourcingEnrichmentCall: vi.fn(async () => admission),
    recoverSourcingEnrichmentWork: vi.fn(),
    registerSourcingEnrichmentWork: vi.fn(),
    settleSourcingEnrichmentCall: vi.fn(async (input) => ({
      attemptState:
        input.result.outcome === "accepted"
          ? ("succeeded" as const)
          : input.result.outcome === "ambiguous"
            ? ("unknown" as const)
            : input.result.dispatched
              ? ("refused" as const)
              : ("failed_before_dispatch" as const),
      itemState: "loaded" as const,
      outcome: "settled" as const,
      schemaVersion: 1 as const,
      stage2: "registered" as const,
    })),
    skipSourcingEnrichmentWork: vi.fn(),
    requestSourcingRunEnrichment: vi.fn(),
  };
}

function provider(
  outcome: SourcingPersonEnrichOutcome,
): SourcingPersonEnrichPort {
  return { enrich: vi.fn(async () => outcome), provider: "crust" };
}

const metadata = Object.freeze({
  creditsUsedMilli: 1000,
  privateRequestId: "synthetic-request-1",
  rateRemaining: 14,
  retryAfterMs: null,
});

function matched(personData: unknown): SourcingPersonEnrichOutcome {
  return {
    dispatched: true,
    metadata,
    outcome: "accepted",
    value: {
      matchStatus: "matched",
      personData,
      responseBytes: 2048,
      responseChecksum: "b".repeat(64),
    },
  };
}

function settled(fake: SourcingEnrichmentStore) {
  return vi.mocked(fake.settleSourcingEnrichmentCall).mock.calls[0]?.[0].result;
}

describe("Stage-2 Person Enrich paid-call window", () => {
  it("dispatches once and settles a normalized profile-enrich snapshot", async () => {
    const fake = store(calling());
    const port = provider(matched(person()));
    await expect(
      executeSourcingEnrichmentCall(
        { provider: port, store: fake },
        command,
        clock,
      ),
    ).resolves.toEqual({
      attemptState: "succeeded",
      itemState: "loaded",
      outcome: "settled",
      phase: "profile",
      stage2: "registered",
    });
    expect(port.enrich).toHaveBeenCalledExactlyOnceWith(
      { phase: "profile", profileUrl },
      { correlationId, deadline: new Date("2026-09-12T12:00:30.000Z") },
    );
    const result = settled(fake);
    expect(result).toMatchObject({
      creditsUsedMilli: 1000,
      devPlatformEvidence: null,
      dispatched: true,
      errorCode: null,
      matchStatus: "matched",
      outcome: "accepted",
      providerRequestId: "synthetic-request-1",
    });
    expect(result?.snapshotRecord?.snapshot).toMatchObject({
      evidenceScope: "profile_enrich",
      schemaVersion: 2,
    });
  });

  it("refuses an enriched profile that describes another person", async () => {
    const fake = store(calling());
    await executeSourcingEnrichmentCall(
      {
        provider: provider(matched(person({ crustdata_person_id: 9999 }))),
        store: fake,
      },
      command,
      clock,
    );
    expect(settled(fake)).toMatchObject({
      dispatched: true,
      errorCode: "provider_identity_mismatch",
      matchStatus: null,
      outcome: "failed",
      snapshotRecord: null,
    });
  });

  it("settles not found and redacted answers without evidence", async () => {
    for (const matchStatus of ["not_found", "redacted"] as const) {
      const fake = store(calling());
      await executeSourcingEnrichmentCall(
        {
          provider: provider({
            dispatched: true,
            metadata,
            outcome: "accepted",
            value: {
              matchStatus,
              personData: null,
              responseBytes: 64,
              responseChecksum: "c".repeat(64),
            },
          }),
          store: fake,
        },
        command,
        clock,
      );
      expect(settled(fake)).toMatchObject({
        matchStatus,
        outcome: "accepted",
        snapshotRecord: null,
      });
    }
  });

  it("records a matched GitHub answer with no profile as absent evidence", async () => {
    const fake = store(calling("dev_platform"));
    await executeSourcingEnrichmentCall(
      {
        provider: provider(matched({ crustdata_person_id: 4242 })),
        store: fake,
      },
      command,
      clock,
    );
    expect(settled(fake)).toMatchObject({
      devPlatformEvidence: {
        availability: "absent",
        sourceFieldId: "basic_profile.dev_platform",
        truncation: null,
        value: null,
      },
      snapshotRecord: null,
    });
  });

  it("settles a lease too short for the deadline as not dispatched", async () => {
    const fake = store(calling("profile", "2026-09-12T12:00:20.000Z"));
    const port = provider(matched(person()));
    await executeSourcingEnrichmentCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(port.enrich).not.toHaveBeenCalled();
    expect(settled(fake)).toMatchObject({
      dispatched: false,
      errorCode: "provider_timeout",
      outcome: "failed",
    });
  });

  it("treats an adapter exception as a possibly dispatched unknown", async () => {
    const fake = store(calling());
    const port: SourcingPersonEnrichPort = {
      enrich: vi.fn(async () => {
        throw new Error("socket closed");
      }),
      provider: "crust",
    };
    await executeSourcingEnrichmentCall(
      { provider: port, store: fake },
      command,
      clock,
    );
    expect(settled(fake)).toMatchObject({
      dispatched: true,
      errorCode: "provider_unavailable",
      outcome: "ambiguous",
    });
  });

  it("refuses a matched answer without person data", async () => {
    const fake = store(calling());
    await executeSourcingEnrichmentCall(
      {
        provider: provider({
          dispatched: true,
          metadata,
          outcome: "accepted",
          value: {
            matchStatus: "matched",
            personData: null,
            responseBytes: 64,
            responseChecksum: "c".repeat(64),
          } as never,
        }),
        store: fake,
      },
      command,
      clock,
    );
    expect(settled(fake)).toMatchObject({
      errorCode: "provider_response_malformed",
      outcome: "failed",
    });
  });

  it("passes admission outcomes through without a provider call", async () => {
    const port = provider(matched(person()));
    for (const [admission, expected] of [
      [
        { outcome: "wait", retryAfterMs: 4000, schemaVersion: 1 },
        { outcome: "wait", retryAfterMs: 4000 },
      ],
      [
        {
          outcome: "skipped",
          reason: "suppressed",
          schemaVersion: 1,
          workItemId,
        },
        { outcome: "skipped", reason: "suppressed" },
      ],
      [
        { counts, outcome: "complete", schemaVersion: 1 },
        { counts, outcome: "complete" },
      ],
      [
        { outcome: "capability_unavailable", schemaVersion: 1 },
        { outcome: "capability_unavailable" },
      ],
    ] as const) {
      await expect(
        executeSourcingEnrichmentCall(
          { provider: port, store: store(admission as never) },
          command,
          clock,
        ),
      ).resolves.toEqual(expected);
    }
    expect(port.enrich).not.toHaveBeenCalled();
  });

  it("refuses malformed commands before any database work", async () => {
    const fake = store(calling());
    await expect(
      executeSourcingEnrichmentCall(
        { provider: provider(matched(person())), store: fake },
        { ...command, sourcingRunId: "not-a-uuid" },
        clock,
      ),
    ).resolves.toEqual({ outcome: "unavailable" });
    await expect(
      registerSourcingEnrichmentWork(fake, {
        correlationId,
        outboxEventId: "nope",
        sourcingRunId: runId,
      }),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(fake.admitSourcingEnrichmentCall).not.toHaveBeenCalled();
  });

  it("keeps the unavailable port closed", async () => {
    await expect(
      unavailableSourcingPersonEnrich.enrich(
        { phase: "profile", profileUrl },
        { correlationId, deadline: now },
      ),
    ).resolves.toMatchObject({
      dispatched: false,
      errorCode: "provider_not_configured",
      outcome: "failed",
    });
  });
});
