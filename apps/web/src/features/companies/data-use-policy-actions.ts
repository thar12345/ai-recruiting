"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { recordCompanyDataUsePolicy } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  type CompanyDataUsePolicyActionState,
  type CompanyDataUsePolicyErrorCode,
  type CompanyDataUsePolicyField,
} from "@/features/companies/data-use-policy-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const maximumSlugLength = 200;
// Transport bounds sit above the domain's so the domain names the field.
const maximumDocumentReferenceTransportLength = 1_000;
const maximumNoteTransportLength = 4_000;

const keys = new Set([
  "basisCode",
  "companyId",
  "companySlug",
  "documentReference",
  "effectiveFrom",
  "expectedLockVersion",
  "idempotencyKey",
  "note",
  "trainingUse",
]);
const schema = z
  .object({
    basisCode: z.string().max(64),
    companyId: z.uuid(),
    companySlug: z.string().min(1).max(maximumSlugLength),
    documentReference: z.string().max(maximumDocumentReferenceTransportLength),
    effectiveFrom: z.string().max(32),
    expectedLockVersion: z.string().regex(/^(0|[1-9]\d{0,17})$/u),
    idempotencyKey: z.uuid(),
    note: z.string().max(maximumNoteTransportLength),
    trainingUse: z.string().max(32),
  })
  .strict();

const invalidFields: Readonly<Record<string, CompanyDataUsePolicyField>> = {
  invalid_basis_code: "basisCode",
  invalid_document_reference: "documentReference",
  invalid_effective_from: "effectiveFrom",
  invalid_note: "note",
  invalid_training_use: "trainingUse",
};

function failed(
  code: CompanyDataUsePolicyErrorCode,
  field: CompanyDataUsePolicyField | null = null,
): CompanyDataUsePolicyActionState {
  return Object.freeze({ code, field, status: "error" });
}

function revalidateCompany(slug: string): void {
  try {
    // A failure here must not hide a policy that is already stored.
    revalidatePath(`/companies/${slug}`);
  } catch {
    // The page shows the stored history on its next read.
  }
}

/**
 * Record one data-use policy for a Company. The form is an untrusted boundary:
 * exactly the expected keys, each posted once. Who is recording comes from the
 * session, never from the form, and the database door re-checks the Member,
 * the Company and the lock_version.
 */
export async function recordCompanyDataUsePolicyAction(
  _previous: CompanyDataUsePolicyActionState,
  formData: FormData,
): Promise<CompanyDataUsePolicyActionState> {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return failed("invalid");
  }
  const parsed = schema.safeParse(
    Object.fromEntries(submitted.map((key) => [key, formData.get(key)])),
  );
  if (!parsed.success) return failed("invalid");

  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let stored: CompanyDataUsePolicyActionState | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await recordCompanyDataUsePolicy(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      basisCode: parsed.data.basisCode,
      companyId: parsed.data.companyId,
      correlationId: randomUUID(),
      documentReference: parsed.data.documentReference,
      effectiveFrom: parsed.data.effectiveFrom,
      expectedLockVersion: parsed.data.expectedLockVersion,
      idempotencyKey: parsed.data.idempotencyKey,
      note: parsed.data.note,
      now: new Date(),
      trainingUse: parsed.data.trainingUse,
    });
    switch (result.outcome) {
      case "recorded":
        stored = Object.freeze({
          status: "success",
          wasReplayed: result.wasReplayed,
        });
        revalidateCompany(parsed.data.companySlug);
        return stored;
      case "invalid_input":
        return failed("invalid", invalidFields[result.code] ?? null);
      case "invalid_request":
        return failed("invalid");
      case "actor_forbidden":
        return failed("forbidden");
      case "not_found":
        return failed("not-found");
      case "company_inactive":
        return failed("company-inactive");
      case "lock_conflict":
      case "idempotency_conflict":
        return failed("conflict");
      default:
        return failed("unavailable");
    }
  } catch {
    // A thrown error after a confirmed write must not read as a failed write.
    return stored ?? failed("unavailable");
  } finally {
    await database?.close().catch(() => undefined);
  }
}
