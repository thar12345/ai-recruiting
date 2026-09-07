// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import type {
  ClaimedCompanyBrainOutboxEvent,
  CompanyBrainOutboxDispatchPort,
  OperatorAlertPort,
} from "@provena/application";
import {
  a3CompanyBrainOutboxEventNames,
  campaignMemberEnrichmentRequestedEventName,
  isOutboxEventName,
  publicationEnrichmentRequestedEnvelopeSchema,
} from "@provena/contracts";
import {
  assertNoPersonalData,
  InMemoryOutbox,
  RecordingEventPublisher,
  RecordingOperatorAlerts,
  TestClock,
  testUuid,
} from "@provena/testkit";

import { createA2OutboxDispatcher } from "./a2-outbox-dispatcher";
import { createA4StrategyOutboxDispatcher } from "./a4-strategy-outbox-dispatcher";
import { createCompanyBrainOutboxDispatcher } from "./company-brain-outbox-dispatcher";
import { createOutboxDispatcher } from "./outbox-dispatcher";

const startedAt = new Date("2026-09-07T12:00:00.000Z");
const claimToken = testUuid(90);
const publicationEnrichmentEventName =
  "provena/publication.enrich.requested.v1";

function envelope(outboxEventId: string, roleId: string | null = testUuid(4)) {
  return {
    candidacyId: null,
    causationId: null,
    companyId: testUuid(2),
    correlationId: testUuid(3),
    outboxEventId,
    recordId: outboxEventId,
    roleId,
    schemaVersion: 1,
  };
}

/** The outbox plus the alert port the route hands every dispatcher as one object. */
class FakeOutboxDatabase extends InMemoryOutbox {
  readonly alerts = new RecordingOperatorAlerts();
  readonly recoverStrategyWork = vi.fn().mockResolvedValue([]);
  raise = this.alerts.raise;
}

/**
 * Publish commits the enrichment intent to the same `app.outbox_events` table
 * every lane scans, so lane ownership is the only thing keeping three other
 * dispatchers off it. These runs put one committed intent in front of each real
 * registered dispatcher rather than re-reading the owned name lists.
 */
describe("enrichment outbox lane exclusivity", () => {
  let clock: TestClock;
  let database: FakeOutboxDatabase;
  let publisher: RecordingEventPublisher;

  beforeEach(() => {
    clock = new TestClock(startedAt);
    database = new FakeOutboxDatabase();
    publisher = new RecordingEventPublisher();
  });

  function append(eventType: string, index: number, roleId?: string | null) {
    const id = testUuid(index);
    return database.append(
      { eventType, id, payload: envelope(id, roleId) },
      clock.now(),
    );
  }

  /** One committed Publish intent beside a live row of every other lane. */
  function seed() {
    return {
      companyBrain: append(
        "provena/company-brain.generate.requested.v1",
        13,
        null,
      ),
      enrichment: append(publicationEnrichmentEventName, 11),
      roleBrain: append("provena/role-brain.generate.requested.v1", 12),
      strategy: append("provena/strategy.generate.requested.v1", 14),
    };
  }

  function dependencies() {
    return { claimToken: () => claimToken, now: () => clock.now(), publisher };
  }

  function client(id: string) {
    return new Inngest({ id, isDev: true });
  }

  async function dispatch(
    fn: ReturnType<typeof createOutboxDispatcher>,
  ): Promise<unknown> {
    const outcome = await new InngestTestEngine({ function: fn }).execute({
      events: [
        { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
    expect(outcome.error).toBeUndefined();
    return outcome.result;
  }

  function enrichmentPublications(): readonly unknown[] {
    return publisher.published.filter(
      ({ eventName }) => eventName === publicationEnrichmentEventName,
    );
  }

  it("leaves a committed Publish enrichment intent to the generic lane alone", async () => {
    const rows = seed();
    const claim = vi.spyOn(database, "claim");

    await dispatch(
      createA2OutboxDispatcher(
        client("a2-lane-exclusivity"),
        database,
        dependencies(),
      ),
    );
    await dispatch(
      createA4StrategyOutboxDispatcher(
        client("a4-lane-exclusivity"),
        database,
        dependencies(),
      ),
    );

    expect(claim.mock.calls.length).toBeGreaterThan(0);
    for (const [request] of claim.mock.calls)
      expect(request.eventTypes).not.toContain(publicationEnrichmentEventName);
    expect(rows.enrichment.status).toBe("pending");
    expect(rows.roleBrain.status).toBe("succeeded");
    expect(rows.strategy.status).toBe("succeeded");
    expect(enrichmentPublications()).toHaveLength(0);
  });

  it("keeps the A3 Company Brain reader off the enrichment row without an event list", async () => {
    const rows = seed();
    // The protected A3 claim takes no event list; it hardcodes its own owned
    // name the way this port does, so nothing it reads can widen to enrichment.
    const a3: CompanyBrainOutboxDispatchPort & OperatorAlertPort = {
      claimCompanyBrainOutboxEvents: async (request) =>
        (await database.claim({
          ...request,
          eventTypes: a3CompanyBrainOutboxEventNames,
        })) as readonly ClaimedCompanyBrainOutboxEvent[],
      failCompanyBrainOutboxEvent: database.recordFailure,
      markCompanyBrainOutboxPublished: database.markPublished,
      raise: database.raise,
      recoverCompanyBrainGenerations: async () => [],
    };

    await dispatch(
      createCompanyBrainOutboxDispatcher(
        client("a3-lane-exclusivity"),
        a3,
        dependencies(),
      ),
    );

    expect(rows.companyBrain.status).toBe("succeeded");
    expect(rows.enrichment.status).toBe("pending");
    expect(enrichmentPublications()).toHaveLength(0);
  });

  it("publishes the enrichment intent once from the generic lane under its own row id", async () => {
    const rows = seed();
    const fn = createOutboxDispatcher(
      client("generic-lane-exclusivity"),
      database,
      dependencies(),
    );

    await dispatch(fn);

    expect(rows.enrichment.status).toBe("succeeded");
    expect(rows.roleBrain.status).toBe("pending");
    expect(rows.companyBrain.status).toBe("pending");
    expect(rows.strategy.status).toBe("pending");
    const published = publisher.published.filter(
      ({ eventName }) => eventName === publicationEnrichmentEventName,
    );
    expect(published).toHaveLength(1);
    expect(published[0]?.externalEventId).toBe(rows.enrichment.id);
    expect(
      publicationEnrichmentRequestedEnvelopeSchema.parse(published[0]?.envelope)
        .outboxEventId,
    ).toBe(rows.enrichment.id);
    assertNoPersonalData("enrichment outbox envelope", published[0]?.envelope);

    // A second scan of the same finished row cannot repeat the fanout handoff.
    await dispatch(fn);

    expect(enrichmentPublications()).toHaveLength(1);
  });

  it("keeps the member child event outside every outbox lane", () => {
    expect(isOutboxEventName(campaignMemberEnrichmentRequestedEventName)).toBe(
      false,
    );
  });
});
