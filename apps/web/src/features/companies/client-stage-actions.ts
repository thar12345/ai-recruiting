"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import { setClientCompanyStage } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { autonomousSourcingStageRoundOrder } from "@provena/domain";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import {
  type CompanyClientStageActionState,
  type CompanyClientStageErrorCode,
  type CompanyClientStageField,
} from "@/features/companies/client-stage-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const maximumSlugLength = 200;
const maximumHeadcount = 10_000_000;
const minimumGrowthBasisPoints = -10_000;
const maximumGrowthBasisPoints = 100_000_000;

const keys = new Set([
  "companyId",
  "companySlug",
  "expectedLockVersion",
  "fundingTotalUsd",
  "growthPercent",
  "headcount",
  "idempotencyKey",
  "latestRound",
]);
const schema = z
  .object({
    companyId: z.uuid(),
    companySlug: z.string().min(1).max(maximumSlugLength),
    expectedLockVersion: z.string().regex(/^(0|[1-9]\d{0,17})$/u),
    fundingTotalUsd: z.string().max(32),
    growthPercent: z.string().max(16),
    headcount: z.string().max(16),
    idempotencyKey: z.uuid(),
    latestRound: z.string().max(32),
  })
  .strict();

function failed(
  code: CompanyClientStageErrorCode,
  field: CompanyClientStageField | null = null,
): CompanyClientStageActionState {
  return Object.freeze({ code, field, status: "error" });
}

/** A blank field is unknown; anything else is a whole number in range or a refusal. */
function wholeNumber(value: string, maximum: number): number | null | "bad" {
  const text = value.trim();
  if (text === "") return null;
  if (!/^\d{1,16}$/u.test(text)) return "bad";
  const number = Number(text);
  return Number.isSafeInteger(number) && number <= maximum ? number : "bad";
}

/**
 * Growth is typed as a percent with at most two decimals, 180 for 180%, and stored in basis
 * points so the comparison is integer arithmetic.
 */
function growthBasisPoints(value: string): number | null | "bad" {
  const text = value.trim();
  if (text === "") return null;
  if (!/^-?\d{1,7}(?:\.\d{1,2})?$/u.test(text)) return "bad";
  const basisPoints = Math.round(Number(text) * 100);
  return basisPoints >= minimumGrowthBasisPoints &&
    basisPoints <= maximumGrowthBasisPoints
    ? basisPoints
    : "bad";
}

function revalidateCompany(slug: string): void {
  try {
    // A failure here must not hide a stage that is already stored.
    revalidatePath(`/companies/${slug}`);
  } catch {
    // The page shows the stored stage on its next read.
  }
}

/**
 * Enter the client Company's size and funding by hand. The form is an untrusted boundary:
 * exactly the expected keys, each posted once, every figure parsed before the database is
 * opened. Who is entering comes from the session, never from the form, and the database door
 * re-checks the Member, the Company and the lock version. A Member's figures are never
 * replaced by a provider's.
 */
export async function setClientCompanyStageAction(
  _previous: CompanyClientStageActionState,
  formData: FormData,
): Promise<CompanyClientStageActionState> {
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

  const headcount = wholeNumber(parsed.data.headcount, maximumHeadcount);
  if (headcount === "bad") return failed("invalid", "headcount");
  const fundingTotalUsd = wholeNumber(
    parsed.data.fundingTotalUsd,
    Number.MAX_SAFE_INTEGER,
  );
  if (fundingTotalUsd === "bad") return failed("invalid", "fundingTotalUsd");
  const growth = growthBasisPoints(parsed.data.growthPercent);
  if (growth === "bad") return failed("invalid", "growthPercent");
  const latestRound =
    parsed.data.latestRound === "" ? null : parsed.data.latestRound;
  if (
    latestRound !== null &&
    !(autonomousSourcingStageRoundOrder as readonly string[]).includes(
      latestRound,
    )
  ) {
    return failed("invalid", "latestRound");
  }
  // A stage is known by a headcount, a round or a total funding; growth alone is not one.
  if (headcount === null && latestRound === null && fundingTotalUsd === null) {
    return failed("invalid", "headcount");
  }

  // Outside the try block: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let stored: CompanyClientStageActionState | null = null;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await setClientCompanyStage(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      companyId: parsed.data.companyId,
      correlationId: randomUUID(),
      expectedLockVersion: Number(parsed.data.expectedLockVersion),
      fundingTotalUsd,
      growthBasisPoints: growth,
      headcount,
      idempotencyKey: parsed.data.idempotencyKey,
      latestRound,
    });
    switch (result.outcome) {
      case "saved":
      case "replayed":
        stored = Object.freeze({
          status: "success",
          wasReplayed: result.wasReplayed,
        });
        revalidateCompany(parsed.data.companySlug);
        return stored;
      case "invalid_request":
        return failed("invalid");
      case "actor_forbidden":
        return failed("forbidden");
      case "company_not_found":
        return failed("not-found");
      case "state_conflict":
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
