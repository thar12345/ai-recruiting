"use server";
import "server-only";
import { randomUUID } from "node:crypto";
import {
  strategyIndexedPreflightRequestSchema,
  type StrategyIndexedPreflightResponse,
} from "@provena/contracts";
import { revalidatePath } from "next/cache";
import { requireActiveMember } from "@/lib/auth/require-member";
import { requestStrategyIndexedPreflight } from "@/lib/workflows/strategy-preflight-client";

export async function checkStrategyIndexedValuesAction(
  _previous: StrategyIndexedPreflightResponse | null,
  form: FormData,
): Promise<StrategyIndexedPreflightResponse> {
  const actor = await requireActiveMember();
  const parsed = strategyIndexedPreflightRequestSchema.safeParse({
    actorMemberId: actor.id,
    actorAuthUserId: actor.authUserId,
    roleId: form.get("roleId"),
    strategyVersionId: form.get("strategyVersionId"),
    correlationId: randomUUID(),
  });
  if (!parsed.success)
    return {
      outcome: "unavailable",
      checkedCount: 0,
      remainingCount: null,
      retryAfterSeconds: null,
    };
  const result = await requestStrategyIndexedPreflight(parsed.data);
  revalidatePath(`/roles/${parsed.data.roleId}/sourcing`);
  return result;
}
