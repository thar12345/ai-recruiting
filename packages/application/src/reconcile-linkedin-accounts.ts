import { normalizeSuppressionLinkedInUrl } from "@provena/domain";
import type { HeyReachLoginPort } from "./heyreach-login-port.ts";
import type { LinkedInAccountHealthPort } from "./client-linkedin-health.ts";

export type LinkedInHealthCounts = Readonly<{
  claimed: number;
  observed: number;
  unavailable: number;
  stale: number;
  deferred: number;
}>;

/** Readback stays within the caller's private step. Only counts leave it. */
export async function reconcileLinkedInAccounts(
  repository: LinkedInAccountHealthPort,
  provider: Pick<HeyReachLoginPort, "observe"> | null,
  workspaceId: string | undefined,
  now: () => number = Date.now,
): Promise<LinkedInHealthCounts> {
  const counts = {
    claimed: 0,
    observed: 0,
    unavailable: 0,
    stale: 0,
    deferred: 0,
  };
  if (provider === null || workspaceId === undefined) return counts;
  const startedAt = now();
  const claims = await repository.claimLinkedInAccountHealth({
    providerWorkspaceId: workspaceId,
    limit: 10,
  });
  counts.claimed = claims.length;
  for (const claim of claims) {
    // Leave room for one bounded provider read before the step's 240s limit.
    if (now() - startedAt >= 180_000) {
      counts.deferred =
        claims.length - counts.observed - counts.unavailable - counts.stale;
      break;
    }
    let status: "connected" | "disconnected" | "unknown" = "unknown";
    let profileUrl: string | null = null;
    try {
      if (claim.providerWorkspaceId === workspaceId) {
        const result = await provider.observe({
          providerAccountId: claim.providerAccountId,
        });
        if (
          result.outcome === "observed" &&
          result.observation.providerAccountId === claim.providerAccountId
        ) {
          const observedProfile = normalizeSuppressionLinkedInUrl(
            result.observation.profile?.profileUrl,
          );
          const expectedProfile = normalizeSuppressionLinkedInUrl(
            claim.expectedProfileUrl,
          );
          if (result.observation.status === "disconnected") {
            status = "disconnected";
          } else if (
            result.observation.status === "connected" &&
            observedProfile.ok &&
            expectedProfile.ok &&
            observedProfile.value.normalizedValue ===
              expectedProfile.value.normalizedValue
          ) {
            status = "connected";
            profileUrl = `https://www.${observedProfile.value.normalizedValue}/`;
          }
        }
      }
    } catch {
      // A failed read revokes readiness without persisting provider error data.
      status = "unknown";
    }
    const settlement = await repository.settleLinkedInAccountHealth({
      senderAccountId: claim.senderAccountId,
      claimToken: claim.claimToken,
      generation: claim.generation,
      status,
      profileUrl,
    });
    if (settlement === "stale") counts.stale += 1;
    else if (status === "unknown") counts.unavailable += 1;
    else counts.observed += 1;
  }
  return counts;
}
