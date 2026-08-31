import {
  evaluateOutboxHealth,
  type OutboxAlarm,
  type OutboxHealthSnapshot,
} from "@provena/domain";

import type { OperatorAlertPort } from "./operator-alerts.ts";

/**
 * The outbox and dead-letter alarms the W9 rehearsal requires. The thresholds
 * live in `@provena/domain` so they can be tested against a synthetic aging row;
 * this use case reads a snapshot and turns the critical ones into operator work.
 */

export interface OutboxHealthPort {
  /**
   * Count eligible unpublished rows and dead letters, grouped by the lane the
   * event registry assigns. Reads only; it never claims or mutates a row.
   */
  readonly snapshot: (now: Date) => Promise<OutboxHealthSnapshot>;
}

export type OutboxHealthReport = Readonly<{
  alarms: readonly OutboxAlarm[];
  raised: readonly OutboxAlarm[];
}>;

/**
 * Evaluate one sweep. Only critical alarms create operator tasks; a warning is
 * a dashboard signal, and paging on a two-minute backlog that clears itself
 * would train the team to ignore the page that matters.
 */
export async function reportOutboxHealth(
  ports: Readonly<{ alerts: OperatorAlertPort; health: OutboxHealthPort }>,
  now: Date,
): Promise<OutboxHealthReport> {
  const alarms = evaluateOutboxHealth(await ports.health.snapshot(now));
  const raised: OutboxAlarm[] = [];

  for (const alarm of alarms) {
    if (alarm.severity !== "critical") {
      continue;
    }
    await ports.alerts.raise({
      dedupeKey: `outbox_health:${alarm.code}`,
      reasonCode: alarm.code,
      subjectId: null,
      subjectType: "outbox_event",
      type: "provider_failure",
    });
    raised.push(alarm);
  }

  return Object.freeze({ alarms, raised: Object.freeze(raised) });
}
