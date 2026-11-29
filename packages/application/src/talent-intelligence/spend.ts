/**
 * The talent intelligence spend ledger as the application sees it: a job reserves an amount for a
 * purpose before a paid call, settles the real cost after it, and a sweep releases what was never
 * settled. The ledger is separate from the market tracker's and has its own daily cap, which a
 * Member's policy sets. A Member reads today's spend and the last 30 days.
 */

import type { TalentIntelligenceSpendPurpose } from "@provena/domain";

export type TalentIntelligenceActor = Readonly<{
  actorMemberId: string;
  actorAuthUserId: string;
}>;

export type TalentIntelligenceReservationRequest = Readonly<{
  /** The caller's own key for the call. A retry of the same call must send the same key. */
  idempotencyKey: string;
  purpose: TalentIntelligenceSpendPurpose;
  /** What to hold, in millionths of a US dollar. The ledger does not price calls. */
  amountMicroUsd: number;
}>;

/** A reservation the ledger already holds an answer for, found by its key. */
export type TalentIntelligenceStoredReservation = Readonly<{
  reservationId: string;
  reservedMicroUsd: number;
  remainingMicroUsd: number;
  releaseAfter: Date;
}>;

export type TalentIntelligenceReservationResult =
  | (TalentIntelligenceStoredReservation &
      Readonly<{
        outcome: "admitted";
        /** True when the key already held this reservation, so no second amount was held. */
        wasReplayed: boolean;
      }>)
  | Readonly<{ outcome: "cap_reached"; remainingMicroUsd: number }>
  | (TalentIntelligenceStoredReservation &
      Readonly<{ outcome: "already_settled" }>)
  | (TalentIntelligenceStoredReservation & Readonly<{ outcome: "released" }>)
  | Readonly<{ outcome: "idempotency_conflict" }>
  | Readonly<{ outcome: "invalid_request" }>;

export type TalentIntelligenceSettlement = Readonly<{
  reservationId: string;
  /** `not_sent` when the call was never made, which costs nothing. */
  outcome: "settled" | "not_sent";
  costMicroUsd: number;
  /** False when the cost is the caller's estimate, as after a crash. */
  costReported: boolean;
}>;

export type TalentIntelligenceSettlementResult = Readonly<{
  outcome:
    | "settled"
    | "not_sent"
    | "late_settled"
    | "unchanged"
    | "not_found"
    | "invalid_request";
}>;

export type TalentIntelligenceReleaseResult =
  | Readonly<{ outcome: "released"; releasedCount: number }>
  | Readonly<{ outcome: "invalid_request" }>;

export type TalentIntelligenceSpendPurposeTotal = Readonly<{
  purpose: TalentIntelligenceSpendPurpose;
  spentMicroUsd: number;
  settledCount: number;
}>;

export type TalentIntelligenceSpendDay = Readonly<{
  /** The UTC day as `YYYY-MM-DD`. */
  date: string;
  capMicroUsd: number;
  spentMicroUsd: number;
  purposes: readonly TalentIntelligenceSpendPurposeTotal[];
}>;

export type TalentIntelligenceSpendSummary = Readonly<{
  /** The UTC day the figures below belong to. */
  today: string;
  capMicroUsd: number;
  spentMicroUsd: number;
  /** Reservations still inside their release time. */
  heldMicroUsd: number;
  remainingMicroUsd: number;
  /** The last 30 UTC days that have a row, newest first. */
  days: readonly TalentIntelligenceSpendDay[];
}>;

/** What a job calls from the workflows runtime. */
export interface TalentIntelligenceSpendLedgerPort {
  reserveTalentIntelligenceSpend: (
    request: TalentIntelligenceReservationRequest,
  ) => Promise<TalentIntelligenceReservationResult>;
  settleTalentIntelligenceSpend: (
    settlement: TalentIntelligenceSettlement,
  ) => Promise<TalentIntelligenceSettlementResult>;
  releaseStaleTalentIntelligenceReservations: (
    limit: number,
  ) => Promise<TalentIntelligenceReleaseResult>;
}

/** What the web runtime calls for a Member. */
export interface TalentIntelligenceSpendReadPort {
  loadTalentIntelligenceSpend: (
    actor: TalentIntelligenceActor,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; spend: TalentIntelligenceSpendSummary }>
    | Readonly<{ outcome: "actor_forbidden" }>
  >;
}

export type ReserveTalentIntelligenceSpendDependencies = Readonly<{
  ledger: Pick<
    TalentIntelligenceSpendLedgerPort,
    "reserveTalentIntelligenceSpend"
  >;
  /** True only when `TALENT_INTELLIGENCE_ENABLED` is exactly `1` for this runtime. */
  paidCallsEnabled: boolean;
}>;

/**
 * Holds room under the day's cap before a paid call. While the gate is closed it answers
 * `gate_closed` without calling the ledger, so no talent intelligence job can make a paid call:
 * this is the one place the gate is enforced. A job whose begin door reserves in SQL, in the same
 * transaction as its own state (the company tracking lookup), does not pass here: its step is gated by
 * its `available` flag instead, and ends without a claim on the ledger when the flag is false. A `cap_reached` answer is how a job learns to stop
 * for the day, and it is not a failure.
 */
export async function reserveTalentIntelligenceSpend(
  dependencies: ReserveTalentIntelligenceSpendDependencies,
  request: TalentIntelligenceReservationRequest,
): Promise<
  TalentIntelligenceReservationResult | Readonly<{ outcome: "gate_closed" }>
> {
  if (!dependencies.paidCallsEnabled) {
    return Object.freeze({ outcome: "gate_closed" as const });
  }
  return dependencies.ledger.reserveTalentIntelligenceSpend(request);
}

/**
 * Records a call's cost. It is not gated: a call that was admitted while the gate was open still
 * has to be settled after the gate closes, or its cost would be lost.
 */
export async function settleTalentIntelligenceSpend(
  ledger: Pick<
    TalentIntelligenceSpendLedgerPort,
    "settleTalentIntelligenceSpend"
  >,
  settlement: TalentIntelligenceSettlement,
) {
  return ledger.settleTalentIntelligenceSpend(settlement);
}

/** Releases reservations nobody settled in time. Not gated, for the same reason as a settle. */
export async function releaseStaleTalentIntelligenceReservations(
  ledger: Pick<
    TalentIntelligenceSpendLedgerPort,
    "releaseStaleTalentIntelligenceReservations"
  >,
  limit: number,
) {
  return ledger.releaseStaleTalentIntelligenceReservations(limit);
}

export async function loadTalentIntelligenceSpend(
  port: Pick<TalentIntelligenceSpendReadPort, "loadTalentIntelligenceSpend">,
  actor: TalentIntelligenceActor,
) {
  return port.loadTalentIntelligenceSpend(actor);
}
