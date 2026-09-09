/**
 * What the Sending observation router hands a fact reducer, stated narrowly.
 *
 * SND-12 owns the router and the canonical, wider copy of these declarations.
 * This module states the same contract in the fields the bounce and complaint
 * reducers actually read, so those reducers can be written and tested before the
 * router lands: a reducer that requires fewer context fields stays assignable to
 * the router's wider handler type. When the router merges these declarations are
 * deleted and re-exported from it rather than kept in two places.
 *
 * The router records the observation and finalizes the webhook inbox row. A
 * reducer receives an observation that already exists, reduces it, and records
 * its own application marker.
 */

/**
 * `pending_consumer` is a success, not a failure: the fact is known, durable and
 * deliberately not applied, so the observation stays `pending` and no operator
 * task is raised. `rejected` with `permanent: false` returns the delivery to the
 * queue; `permanent: true` dead-letters it as operator evidence. An error code
 * never carries provider detail, an address or a payload fragment.
 */
export type SendingFactHandlerResult =
  | Readonly<{ outcome: "applied" }>
  | Readonly<{ outcome: "pending_consumer"; reasonCode: string }>
  | Readonly<{ errorCode: string; outcome: "rejected"; permanent: boolean }>;

/**
 * `observationState` is the router's answer to duplicate delivery of one fact:
 * `applied` means an earlier delivery of this exact content already reduced, so
 * the reducer must do nothing at all rather than repeat a side effect.
 */
export type MatchedSendingFactContext = Readonly<{
  correlationId: string;
  match: Readonly<{ sequenceEnrollmentId: string }>;
  now: Date;
  observationId: string;
  observationState: "applied" | "pending";
}>;
