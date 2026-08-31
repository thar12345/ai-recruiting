import { reportOutboxHealth } from "@provena/application";
import { beforeEach, describe, expect, it } from "vitest";

import {
  RecordingOperatorAlerts,
  StubOutboxHealth,
  syntheticPersonalDataValues,
} from "../src/index.js";

const observedAt = new Date("2026-08-31T12:00:00.000Z");

function ageing(ms: number): Date {
  return new Date(observedAt.getTime() - ms);
}

describe("reportOutboxHealth", () => {
  let alerts: RecordingOperatorAlerts;

  beforeEach(() => {
    alerts = new RecordingOperatorAlerts();
  });

  it("raises no operator work when the outbox is healthy", async () => {
    const health = new StubOutboxHealth({
      deadLetteredCount: 0,
      lanes: [
        { eligibleCount: 3, lane: "bulk", oldestEligibleSince: ageing(5_000) },
      ],
      observedAt,
    });

    const report = await reportOutboxHealth({ alerts, health }, observedAt);

    expect(report.alarms).toEqual([]);
    expect(alerts.alerts).toEqual([]);
  });

  it("pages on a synthetic dead letter and on interactive latency", async () => {
    const health = new StubOutboxHealth({
      deadLetteredCount: 2,
      lanes: [
        {
          eligibleCount: 1,
          lane: "interactive",
          oldestEligibleSince: ageing(90_000),
        },
      ],
      observedAt,
    });

    const report = await reportOutboxHealth({ alerts, health }, observedAt);

    expect(report.raised.map(({ code }) => code)).toEqual([
      "outbox_dead_letter",
      "outbox_interactive_latency",
    ]);
    expect(alerts.openDedupeKeys).toEqual([
      "outbox_health:outbox_dead_letter",
      "outbox_health:outbox_interactive_latency",
    ]);
  });

  it("reports a backlog warning without paging on it", async () => {
    const health = new StubOutboxHealth({
      deadLetteredCount: 0,
      lanes: [
        {
          eligibleCount: 140,
          lane: "bulk",
          oldestEligibleSince: ageing(200_000),
        },
      ],
      observedAt,
    });

    const report = await reportOutboxHealth({ alerts, health }, observedAt);

    expect(report.alarms.map(({ code }) => code)).toEqual([
      "outbox_backlog_age",
      "outbox_backlog_depth",
    ]);
    expect(report.raised).toEqual([]);
    expect(alerts.alerts).toEqual([]);
  });

  it("raises an alert body that names identifiers and codes only", async () => {
    const health = new StubOutboxHealth({
      deadLetteredCount: 1,
      lanes: [],
      observedAt,
    });

    await reportOutboxHealth({ alerts, health }, observedAt);

    const serialized = JSON.stringify(alerts.alerts);
    for (const value of syntheticPersonalDataValues) {
      expect(serialized).not.toContain(value);
    }
    expect(alerts.alerts[0]).toEqual({
      dedupeKey: "outbox_health:outbox_dead_letter",
      reasonCode: "outbox_dead_letter",
      subjectId: null,
      subjectType: "outbox_event",
      type: "provider_failure",
    });
  });
});
