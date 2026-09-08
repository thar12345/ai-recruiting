"use server";

import "server-only";

import { createHeyReachExport } from "@provena/application";
import { parseHeyReachExportRequest } from "@provena/domain";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";

import { requireActiveMember } from "@/lib/auth/require-member";
import { createHeyReachExportStorage } from "@/server/heyreach-export-storage";
import {
  heyReachExportActionResult,
  previousUnknownHeyReachRequest,
  sameHeyReachActionRequest,
  type HeyReachExportActionState,
} from "./heyreach-export-state";

/** PUB08 owns the control/sheet. This guarded command accepts request identity
 * only; actor, fresh artifact, bytes and matching-key snapshot stay server-owned. */
export async function createHeyReachExportAction(
  previous: HeyReachExportActionState,
  form: FormData,
): Promise<HeyReachExportActionState> {
  const actor = await requireActiveMember();
  const prior = previousUnknownHeyReachRequest(previous);
  const invalid = (): HeyReachExportActionState => ({
    status: "error",
    code: prior === null ? "invalid_request" : "export_outcome_unknown",
    request: prior,
    skipped: [],
  });
  const keys = Array.from(form.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== 3 ||
    keys.some(
      (key) =>
        !["roleId", "scope", "idempotencyKey"].includes(key) ||
        form.getAll(key).length !== 1,
    )
  )
    return invalid();
  let scope: unknown;
  try {
    const raw = form.get("scope");
    if (typeof raw !== "string" || raw.length > 256) return invalid();
    scope = JSON.parse(raw);
  } catch {
    return invalid();
  }
  const request = parseHeyReachExportRequest({
    roleId: form.get("roleId"),
    scope,
    idempotencyKey: form.get("idempotencyKey"),
  });
  if (
    request === null ||
    (prior !== null && !sameHeyReachActionRequest(prior, request))
  )
    return invalid();
  let database: Database | undefined;
  let state: HeyReachExportActionState;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const storage = createHeyReachExportStorage();
    const result = await createHeyReachExport(
      {
        actor: { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        request,
        correlationId: crypto.randomUUID(),
      },
      {
        loadExportReplay: database.loadExportReplay,
        loadExportCandidates: database.loadExportCandidates,
        commitExport: database.commitExport,
        allocateArtifactId: () => crypto.randomUUID(),
        uploadExportObject: storage.uploadExportObject,
      },
    );
    state = heyReachExportActionResult(result, prior);
  } catch {
    state = {
      status: "error",
      code: "export_outcome_unknown",
      request,
      skipped: [],
    };
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (state.status === "exported") {
    // Refresh failure cannot turn a known committed result into a retryable write.
    try {
      revalidatePath(`/roles/${request.roleId}/outreach`);
    } catch {
      /* Stored result remains authoritative. */
    }
  }
  return state;
}
