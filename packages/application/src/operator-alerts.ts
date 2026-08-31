/**
 * Durable work that stops needs a human, not a log line. ADR 0005 requires a
 * dead-lettered outbox row to create an operator task, and the same is true of a
 * webhook event type Provena does not understand and a provider effect that
 * cannot be reconciled.
 *
 * The task carries identifiers and a controlled reason code only. It is rendered
 * in the product and read by whoever is on call, so it is exactly the wrong
 * place for a provider payload or a candidate's details.
 */

export type OperatorAlertSubjectType =
  "outbox_event" | "provider_connection" | "webhook_inbox";

export type OperatorAlert = Readonly<{
  /**
   * `app.operator_tasks.dedupe_key`. A partial unique index keeps one open task
   * per key, so a sweep that observes the same stuck row every minute raises one
   * task rather than a thousand.
   */
  dedupeKey: string;
  reasonCode: string;
  /** Null for a fleet-wide signal such as a backlog alarm, which names no row. */
  subjectId: string | null;
  subjectType: OperatorAlertSubjectType;
  /** `app.operator_tasks.type`. */
  type: "provider_failure";
}>;

export interface OperatorAlertPort {
  readonly raise: (alert: OperatorAlert) => Promise<void>;
}
