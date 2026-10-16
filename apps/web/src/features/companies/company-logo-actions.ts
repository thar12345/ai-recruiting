"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { uploadCompanyLogo } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { companyLogoMaximumBytes } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  type CompanyLogoActionState,
  type CompanyLogoErrorCode,
} from "@/features/companies/company-logo-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const maximumSlugLength = 200;

const keys = new Set([
  "companyId",
  "companySlug",
  "expectedLockVersion",
  "idempotencyKey",
  "logoFile",
]);
const schema = z
  .object({
    companyId: z.uuid(),
    companySlug: z.string().min(1).max(maximumSlugLength),
    expectedLockVersion: z.string().regex(/^(|0|[1-9]\d{0,17})$/u),
    idempotencyKey: z.uuid(),
  })
  .strict();

function failed(code: CompanyLogoErrorCode): CompanyLogoActionState {
  return Object.freeze({ code, status: "error" });
}

function revalidateCompany(slug: string): void {
  // A failure here must not hide a logo that is already stored.
  for (const path of [`/companies/${slug}`, "/companies"]) {
    try {
      revalidatePath(path);
    } catch {
      // The page shows the stored logo on its next read.
    }
  }
}

/**
 * Upload or replace a Company logo. The form is an untrusted boundary: exactly
 * the expected keys, each posted once, and a file whose size is checked before
 * it is read. Who is uploading comes from the session, never from the form, and
 * the database door re-checks the Member, the Company, the file and the logo
 * version. An empty expected version means the Member saw no uploaded logo.
 */
export async function uploadCompanyLogoAction(
  _previous: CompanyLogoActionState,
  formData: FormData,
): Promise<CompanyLogoActionState> {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key) || formData.getAll(key).length !== 1)
  ) {
    return failed("invalid");
  }
  const file = formData.get("logoFile");
  const parsed = schema.safeParse(
    Object.fromEntries(
      submitted
        .filter((key) => key !== "logoFile")
        .map((key) => [key, formData.get(key)]),
    ),
  );
  if (!parsed.success || !(file instanceof File) || file.size === 0) {
    return failed("invalid");
  }
  if (file.size > companyLogoMaximumBytes) return failed("too-large");

  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let stored: CompanyLogoActionState | null = null;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await uploadCompanyLogo(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      bytes,
      companyId: parsed.data.companyId,
      correlationId: randomUUID(),
      expectedLockVersion:
        parsed.data.expectedLockVersion === ""
          ? null
          : parsed.data.expectedLockVersion,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    switch (result.outcome) {
      case "uploaded":
        stored = Object.freeze({
          lockVersion: result.lockVersion,
          status: "success",
        });
        revalidateCompany(parsed.data.companySlug);
        return stored;
      case "invalid_input":
        if (result.code === "too_large") return failed("too-large");
        if (result.code === "unsupported") return failed("unsupported");
        return failed("invalid");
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
