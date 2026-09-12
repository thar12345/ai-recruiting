"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import {
  strategyPoolProbeRequestSchema,
  type StrategyPoolProbeResponse,
} from "@provena/contracts";
import { requireActiveMember } from "@/lib/auth/require-member";
import { requestStrategyPoolProbe } from "@/lib/workflows/strategy-pool-probe-client";

export async function estimateStrategyPoolSizeAction(
  _previous: StrategyPoolProbeResponse | null,
  form: FormData,
): Promise<StrategyPoolProbeResponse> {
  const actor = await requireActiveMember();
  const parsed = strategyPoolProbeRequestSchema.safeParse({
    actorMemberId: actor.id,
    actorAuthUserId: actor.authUserId,
    roleId: form.get("roleId"),
    strategyVersionId: form.get("strategyVersionId"),
    correlationId: randomUUID(),
  });
  if (!parsed.success)
    return {
      outcome: "unavailable",
      totalCount: null,
      observedAt: null,
      routes: [],
    };
  return requestStrategyPoolProbe(parsed.data);
}
