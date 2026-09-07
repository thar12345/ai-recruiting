import {
  isSendingCount,
  sendingAvailable,
  sendingDayNumber,
  sendingUnavailable,
  type SendingModelResult,
} from "./day-policy.ts";
import { sendingPolicyDayAt } from "./calendar.ts";

export type SendingExecutionObligation = Readonly<{
  executionId: string;
  plannedDay: string;
  state: "scheduled" | "ambiguous" | "definitely_refused";
}>;

export type SendingPhysicalSend = Readonly<{
  /** A proven immutable physical-message identity, not enrollment/current position. */
  sendId: string;
  executionId: string | null;
  occurredAt: Date;
  /** The execution's planned day, never the enrollment's release day. */
  plannedDay: string | null;
}>;

export type SendingDayAccounting = Readonly<{
  policyDay: string;
  totalAllowance: number;
  sentCount: number;
  /** Proven carryover subset; incomplete while a send's planned day is unknown. */
  carriedOverCount: number;
  carryOverComplete: boolean;
  outstandingCount: number;
  ambiguousCount: number;
  committedCount: number;
  admissionHeadroom: number;
  overAllowance: boolean;
  overbooked: boolean;
}>;

const hasIdentity = (value: string) =>
  value.trim().length > 0 && value === value.trim();

/**
 * Caller supplies a coherent, complete snapshot, including all unresolved adds.
 * An overdue unconsumed obligation follows into today; a proved send consumes its
 * obligation, but remains spent as a physical fact. Neither input array is mutated.
 */
export function accountForSendingDay(
  input: Readonly<{
    policyDay: string;
    timeZone: string;
    totalAllowance: number;
    observedThrough: Date;
    actualSendsComplete: boolean;
    obligationsComplete: boolean;
    sends: readonly SendingPhysicalSend[];
    obligations: readonly SendingExecutionObligation[];
  }>,
): SendingModelResult<SendingDayAccounting> {
  const day = sendingDayNumber(input.policyDay);
  if (day === null) return sendingUnavailable("invalid_day");
  if (!isSendingCount(input.totalAllowance))
    return sendingUnavailable("invalid_accounting");
  if (input.actualSendsComplete !== true || input.obligationsComplete !== true)
    return sendingUnavailable("evidence_incomplete");
  const observedDay = sendingPolicyDayAt(input.observedThrough, input.timeZone);
  if (observedDay.status === "unavailable") return observedDay;
  if (observedDay.value < input.policyDay)
    return sendingUnavailable("evidence_incomplete");
  const facts = new Map<string, SendingPhysicalSend>();
  const consumed = new Set<string>();
  let sentCount = 0;
  let carriedOverCount = 0;
  let carryOverComplete = true;
  for (const fact of input.sends) {
    const occurred = fact.occurredAt.getTime();
    if (
      !hasIdentity(fact.sendId) ||
      (fact.executionId !== null && !hasIdentity(fact.executionId)) ||
      !Number.isFinite(occurred) ||
      occurred > input.observedThrough.getTime() ||
      (fact.plannedDay !== null && sendingDayNumber(fact.plannedDay) === null)
    ) {
      return sendingUnavailable("evidence_conflict");
    }
    const previous = facts.get(fact.sendId);
    if (previous !== undefined) {
      if (
        previous.executionId !== fact.executionId ||
        previous.occurredAt.getTime() !== occurred ||
        previous.plannedDay !== fact.plannedDay
      ) {
        return sendingUnavailable("evidence_conflict");
      }
      continue;
    }
    facts.set(fact.sendId, fact);
    const sentDay = sendingPolicyDayAt(fact.occurredAt, input.timeZone);
    if (sentDay.status === "unavailable") return sentDay;
    if (sentDay.value <= input.policyDay && fact.executionId !== null)
      consumed.add(fact.executionId);
    if (sentDay.value !== input.policyDay) continue;
    sentCount += 1;
    if (fact.plannedDay === null) carryOverComplete = false;
    if (fact.plannedDay !== null && fact.plannedDay < input.policyDay)
      carriedOverCount += 1;
  }
  const obligations = new Map<string, SendingExecutionObligation>();
  let outstandingCount = 0;
  let ambiguousCount = 0;
  for (const obligation of input.obligations) {
    if (
      !hasIdentity(obligation.executionId) ||
      sendingDayNumber(obligation.plannedDay) === null ||
      !["scheduled", "ambiguous", "definitely_refused"].includes(
        obligation.state,
      )
    ) {
      return sendingUnavailable("invalid_accounting");
    }
    const previous = obligations.get(obligation.executionId);
    if (previous !== undefined) {
      if (
        previous.plannedDay !== obligation.plannedDay ||
        previous.state !== obligation.state
      ) {
        return sendingUnavailable("evidence_conflict");
      }
      continue;
    }
    obligations.set(obligation.executionId, obligation);
    if (obligation.state === "definitely_refused") {
      if (consumed.has(obligation.executionId))
        return sendingUnavailable("evidence_conflict");
      continue;
    }
    if (
      consumed.has(obligation.executionId) ||
      obligation.plannedDay > input.policyDay
    )
      continue;
    outstandingCount += 1;
    if (obligation.state === "ambiguous") ambiguousCount += 1;
  }
  const committedCount = sentCount + outstandingCount;
  return sendingAvailable(
    Object.freeze({
      policyDay: input.policyDay,
      totalAllowance: input.totalAllowance,
      sentCount,
      carriedOverCount,
      carryOverComplete,
      outstandingCount,
      ambiguousCount,
      committedCount,
      admissionHeadroom: Math.max(0, input.totalAllowance - committedCount),
      overAllowance: sentCount > input.totalAllowance,
      overbooked: committedCount > input.totalAllowance,
    }),
  );
}

export type SendingDrainHorizon =
  | Readonly<{ state: "incomplete" }>
  | Readonly<{ state: "overbooked" }>
  | Readonly<{
      state: "feasible";
      /** Full remaining-step horizon, already checked for sequence precedence. */
      days: readonly Readonly<{
        policyDay: string;
        queuedEmailCapacity: number;
      }>[];
    }>;

/** A conditional capacity estimate, never a promised physical completion date. */
export function estimateSendingDrain(
  input: Readonly<{
    remainingEmails: number;
    horizon: SendingDrainHorizon;
  }>,
): SendingModelResult<
  Readonly<{ sendingDays: number; lastEstimatedDay: string | null }>
> {
  if (!isSendingCount(input.remainingEmails))
    return sendingUnavailable("invalid_accounting");
  if (input.horizon.state === "incomplete")
    return sendingUnavailable("horizon_incomplete");
  if (input.horizon.state === "overbooked")
    return sendingUnavailable("horizon_overbooked");
  let previous: string | null = null;
  for (const day of input.horizon.days) {
    if (
      sendingDayNumber(day.policyDay) === null ||
      !isSendingCount(day.queuedEmailCapacity) ||
      (previous !== null && previous >= day.policyDay)
    )
      return sendingUnavailable("invalid_accounting");
    previous = day.policyDay;
  }
  if (input.remainingEmails === 0)
    return sendingAvailable(
      Object.freeze({ sendingDays: 0, lastEstimatedDay: null }),
    );
  let remaining = input.remainingEmails;
  let sendingDays = 0;
  for (const day of input.horizon.days) {
    if (day.queuedEmailCapacity === 0) continue;
    sendingDays += 1;
    remaining = Math.max(0, remaining - day.queuedEmailCapacity);
    if (remaining === 0)
      return sendingAvailable(
        Object.freeze({ sendingDays, lastEstimatedDay: day.policyDay }),
      );
  }
  return sendingUnavailable(
    sendingDays === 0 ? "no_capacity" : "horizon_incomplete",
  );
}
