# Server action template

This is a reference to read and copy, not code that is built. The header
comment names the source file it was lifted from and how to retarget the
imports when you copy it into place.

```ts
"use server";
import "server-only";
// Source: the Sourcing tab's approve action (trimmed; the tab was removed). A live
// action of the same shape is apps/web/src/features/chat/pack-decision-actions.ts.
// Copy to apps/web/src/features/<area>/<name>-actions.ts and delete this comment.
// "use server" must stay the first statement of the file: the policy test in
// apps/web/src/lib/auth/route-authorization-policy.test.ts matches it at the
// start of the source.
import { randomUUID } from "node:crypto";
import { approveReviewedCandidate } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireActiveMember } from "@/lib/auth/require-member";
import type {
  ExampleActionState,
  ExampleSavedView,
} from "./action-state-template";

const keys = new Set([
  "roleId",
  "runId",
  "resultId",
  "candidacyId",
  "profileSnapshotId",
  "strategyVersionId",
  "expectedLockVersion",
  "expectedReviewDisposition",
  "idempotencyKey",
]);
const schema = z
  .object({
    roleId: z.uuid(),
    runId: z.uuid(),
    resultId: z.uuid(),
    candidacyId: z.uuid(),
    profileSnapshotId: z.uuid(),
    strategyVersionId: z.uuid(),
    expectedLockVersion: z.string().regex(/^(0|[1-9]\d*)$/u),
    expectedReviewDisposition: z.enum(["pending", "skipped"]),
    idempotencyKey: z.uuid(),
  })
  .strict();

function revalidateRole(roleId: string): void {
  try {
    // A failure here must not hide a write that is already stored.
    revalidatePath(`/roles/${roleId}`, "layout");
  } catch {
    // The screen shows the stored result regardless.
  }
}

export async function exampleAction(
  _state: ExampleActionState,
  formData: FormData,
): Promise<ExampleActionState> {
  // Framework fields ($ACTION_*) are not part of the contract. Everything else
  // must be exactly the expected keys, each posted once, so a client cannot
  // add an actor id or any other field the command did not ask for.
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  )
    return { status: "error", code: "invalid" };
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  if (!parsed.success) return { status: "error", code: "invalid" };

  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let saved: ExampleSavedView | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await approveReviewedCandidate(database, {
      ...parsed.data,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: randomUUID(),
    });
    if (result.outcome !== "approved" && result.outcome !== "replayed") {
      if (result.outcome === "actor_forbidden")
        return { status: "error", code: "forbidden" };
      const conflict = [
        "idempotency_conflict",
        "state_conflict",
        "evidence_conflict",
      ].includes(result.outcome);
      return { status: "error", code: conflict ? "conflict" : "unavailable" };
    }
    saved = Object.freeze({
      actorMemberId: result.receipt.actorMemberId,
      occurredAt: result.receipt.occurredAt.toISOString(),
    });
    revalidateRole(parsed.data.roleId);
    return { status: "success", saved };
  } catch {
    // A thrown error after a confirmed write must not read as a failed write.
    return saved === null
      ? { status: "error", code: "unavailable" }
      : { status: "success", saved };
  } finally {
    await database?.close().catch(() => undefined);
  }
}
```
