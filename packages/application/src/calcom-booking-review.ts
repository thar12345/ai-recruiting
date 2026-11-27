import type { OutreachActor } from "./outreach-sending.ts";

export type CalcomRoleBooking = Readonly<{
  candidacyId: string;
  startAt: string;
  endAt: string;
  status: "accepted" | "pending" | "cancelled" | "rejected";
}>;

export type CalcomRoleBookings =
  | Readonly<{
      outcome: "loaded";
      roleId: string;
      bookings: readonly CalcomRoleBooking[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type CalcomAmbiguousBooking = Readonly<{
  id: string;
  startAt: string;
  status: "accepted" | "pending" | "cancelled" | "rejected";
  attendeeEmail: string | null;
  options: readonly Readonly<{
    candidacyId: string;
    candidateName: string;
    roleTitle: string;
    pipelineState: string;
  }>[];
}>;

export type CalcomAmbiguousBookings =
  | Readonly<{ outcome: "loaded"; bookings: readonly CalcomAmbiguousBooking[] }>
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>;

export type CalcomResolveBookingResult = Readonly<{
  outcome:
    | "accepted"
    | "actor_forbidden"
    | "invalid_request"
    | "not_found"
    | "state_conflict";
}>;

/** Member reads and the one Member decision on an ambiguous booking. */
export interface CalcomBookingReviewPort {
  loadRoleCalcomBookings(
    actor: OutreachActor,
    roleId: string,
  ): Promise<CalcomRoleBookings>;
  loadCalcomAmbiguousBookings(
    actor: OutreachActor,
    companyId: string,
  ): Promise<CalcomAmbiguousBookings>;
  resolveCalcomBooking(
    actor: OutreachActor,
    command: Readonly<{
      bookingId: string;
      action: "link" | "dismiss";
      candidacyId: string | null;
      correlationId: string;
    }>,
  ): Promise<CalcomResolveBookingResult>;
}

/** Worker retention for dismissed ambiguous bookings. */
export interface CalcomRetentionStore {
  redactDismissedCalcomBookings(): Promise<number>;
}

export type UnbookedCandidateSweepResult = Readonly<{
  raisedCount: number;
  closedCount: number;
}>;

/**
 * The stored policy owns the three-business-day threshold, the Role's time
 * zone and the connected-hiring-manager rule; the worker passes only the time
 * and a batch bound.
 */
export interface UnbookedCandidateSweepStore {
  raiseUnbookedCandidateTasks(
    input: Readonly<{ now: Date; limit: number }>,
  ): Promise<UnbookedCandidateSweepResult>;
}
