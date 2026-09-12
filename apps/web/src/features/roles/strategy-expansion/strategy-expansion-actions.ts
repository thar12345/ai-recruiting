"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  confirmStrategyExpansion,
  rejectStrategyExpansion,
  requestStrategyExpansion,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  strategyContentV2Schema,
  strategyContentV3Schema,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import type { StrategyExpansionActionState } from "./strategy-expansion-state";

async function withDatabase<T>(run: (database: Database) => Promise<T>) {
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    return await run(database);
  } catch {
    return null;
  } finally {
    await database?.close().catch(() => undefined);
  }
}

const error = (code: string): StrategyExpansionActionState =>
  Object.freeze({ code, status: "error" });
const success = (code: string): StrategyExpansionActionState =>
  Object.freeze({ code, status: "success" });

export async function requestStrategyExpansionAction(
  _previous: StrategyExpansionActionState,
  form: FormData,
): Promise<StrategyExpansionActionState> {
  const actor = await requireActiveMember();
  const roleId = String(form.get("roleId") ?? "");
  const correlationId = randomUUID();
  const result = await withDatabase((database) =>
    requestStrategyExpansion(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      baseStrategyVersionId: String(form.get("baseStrategyVersionId") ?? ""),
      completionRevisionId: String(form.get("completionRevisionId") ?? ""),
      correlationId,
      countsChecksum: String(form.get("countsChecksum") ?? ""),
      idempotencyKey: String(form.get("idempotencyKey") ?? ""),
      roleId,
      sourcingRunId: String(form.get("sourcingRunId") ?? ""),
      strategyRootLockVersion: Number(form.get("strategyRootLockVersion")),
      ...(form.get("retryProposalId") === null
        ? {}
        : {
            retry: {
              proposalId: String(form.get("retryProposalId") ?? ""),
              aiRunId: String(form.get("retryAiRunId") ?? ""),
              generation: 1 as const,
              reservationMilliUsd: Number(form.get("retryReservationMilliUsd")),
            },
          }),
    }),
  );
  if (result === null) return error("unavailable");
  if (result.outcome === "forbidden") redirect("/not-authorized");
  if (result.outcome === "queued" && result.outboxEventId !== undefined)
    scheduleCommittedOutboxWake({
      correlationId,
      outboxEventId: result.outboxEventId,
    });
  if (
    result.outcome !== "queued" &&
    result.outcome !== "replayed" &&
    result.outcome !== "evidence_limited"
  )
    return error(result.outcome);
  revalidatePath(`/roles/${roleId}/sourcing`);
  return success(result.outcome);
}

export async function confirmStrategyExpansionAction(
  _previous: StrategyExpansionActionState,
  form: FormData,
): Promise<StrategyExpansionActionState> {
  const actor = await requireActiveMember();
  const roleId = String(form.get("roleId") ?? "");
  let afterState: unknown;
  try {
    afterState = JSON.parse(String(form.get("afterState") ?? ""));
  } catch {
    return error("invalid_json");
  }
  const v3AfterState = strategyContentV3Schema.safeParse(afterState);
  const parsedAfterState = v3AfterState.success
    ? v3AfterState
    : strategyContentV2Schema.safeParse(afterState);
  if (!parsedAfterState.success) return error("invalid_input");
  const result = await withDatabase((database) =>
    confirmStrategyExpansion(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      afterState: parsedAfterState.data,
      baseStrategyVersionId: String(form.get("baseStrategyVersionId") ?? ""),
      completionRevisionId: String(form.get("completionRevisionId") ?? ""),
      correlationId: randomUUID(),
      countsChecksum: String(form.get("countsChecksum") ?? ""),
      idempotencyKey: String(form.get("idempotencyKey") ?? ""),
      memberReason: String(form.get("memberReason") ?? ""),
      proposalChecksum: String(form.get("proposalChecksum") ?? ""),
      proposalId: String(form.get("proposalId") ?? ""),
      roleId,
      strategyRootLockVersion: Number(form.get("strategyRootLockVersion")),
      warningAcknowledged: form.get("warningAcknowledged") === "on",
    }),
  );
  if (result === null) return error("unavailable");
  if (result.outcome === "forbidden") redirect("/not-authorized");
  if (
    result.outcome !== "confirmed" &&
    result.outcome !== "replayed" &&
    result.outcome !== "no_change"
  )
    return error(result.outcome);
  revalidatePath(`/roles/${roleId}/sourcing`);
  return success(result.outcome);
}

export async function rejectStrategyExpansionAction(
  _previous: StrategyExpansionActionState,
  form: FormData,
): Promise<StrategyExpansionActionState> {
  const actor = await requireActiveMember();
  const roleId = String(form.get("roleId") ?? "");
  const result = await withDatabase((database) =>
    rejectStrategyExpansion(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      idempotencyKey: String(form.get("idempotencyKey") ?? ""),
      memberReason: String(form.get("memberReason") ?? ""),
      proposalChecksum: String(form.get("proposalChecksum") ?? ""),
      proposalId: String(form.get("proposalId") ?? ""),
      roleId,
    }),
  );
  if (result === null) return error("unavailable");
  if (result.outcome === "forbidden") redirect("/not-authorized");
  if (result.outcome !== "rejected" && result.outcome !== "replayed")
    return error(result.outcome);
  revalidatePath(`/roles/${roleId}/sourcing`);
  return success(result.outcome);
}
