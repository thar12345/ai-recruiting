/**
 * The immutable Sourcing Run route policies a Run pins, mirrored from
 * `app.sourcing_run_route_policies`.
 *
 * V1 planned every route at 25 or more rows, so four routes filled a 100-row
 * batch at 25 each whatever their shares. A share is at least 10 percent and a
 * batch at least 100 rows, so V2's 10-row minimum lets every valid share be
 * planned by its share at every batch size. V2 also counts a released company
 * cohort's cohort condition alone (a second 30 milli-credit `limit: 1` count)
 * and matches a recently-left cohort's title includes against past roles.
 */
export const sourcingRunRoutePolicyV1 = Object.freeze({
  id: "sourcing-run-routes-2026-09-12-v1",
  minimumRouteLimit: 25,
  cohortProbeMilliCreditsPerRoute: 30,
  cohortOnlyPersonProbe: false,
  recentlyLeftTitleScope: "current",
} as const);

export const sourcingRunRoutePolicyV2 = Object.freeze({
  id: "sourcing-run-routes-2026-09-13-v2",
  minimumRouteLimit: 10,
  cohortProbeMilliCreditsPerRoute: 60,
  cohortOnlyPersonProbe: true,
  recentlyLeftTitleScope: "past",
} as const);

/** New Runs pin this policy. */
export const sourcingRunRoutePolicy = sourcingRunRoutePolicyV2;

/** The smallest per-route row minimum any policy applies. */
export const sourcingRunRouteLimitFloor =
  sourcingRunRoutePolicyV2.minimumRouteLimit;
