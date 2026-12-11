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
