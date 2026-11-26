"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  setMarketCompanyListedOn,
  type SetMarketCompanyListedOnResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  MarketCompanyListingActionState,
  MarketCompanyListingCurrent,
} from "./market-signals-action-state";
import { utcDayOf } from "./market-signals-view-model";

const earliestListingDay = "1900-01-01";
const lockVersionSchema = z.string().regex(/^(0|[1-9]\d{0,17})$/u);
const dayShape = /^\d{4}-\d{2}-\d{2}$/u;

/** A day that exists on the calendar, not only one that looks like a date. */
function isCalendarDay(value: string): boolean {
  if (!dayShape.test(value)) return false;
  const moment = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(moment.getTime()) && utcDayOf(moment) === value;
}

const baseFields = {
  expectedLockVersion: lockVersionSchema,
  idempotencyKey: z.uuid(),
  marketCompanyId: z.uuid(),
};
const setSchema = z
  .object({
    ...baseFields,
    intent: z.literal("set"),
    listedOn: z.string().refine(isCalendarDay),
  })
  .strict();
const clearSchema = z
  .object({ ...baseFields, intent: z.literal("clear") })
  .strict();
const clearKeys = new Set([
  "marketCompanyId",
  "intent",
  "expectedLockVersion",
  "idempotencyKey",
]);
const setKeys = new Set([...clearKeys, "listedOn"]);

/**
 * Framework fields ($ACTION_*) are not part of the contract. Everything else must be exactly the
 * expected keys for the intent, each posted once, so a client cannot add an actor id or any other
 * field the command did not ask for. The day is required with the intent to set and refused with
 * the intent to clear.
 */
function readForm(
  formData: FormData,
): z.output<typeof setSchema> | z.output<typeof clearSchema> | null {
  const submitted = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    submitted.some((key) => formData.getAll(key).length !== 1) ||
    new Set(submitted).size !== submitted.length
  ) {
    return null;
  }
  const keys = formData.get("intent") === "set" ? setKeys : clearKeys;
  if (
    submitted.length !== keys.size ||
    submitted.some((key) => !keys.has(key))
  ) {
    return null;
  }
  const fields = Object.fromEntries(
    submitted.map((key) => [key, formData.get(key)]),
  );
  const parsed =
    fields.intent === "set"
      ? setSchema.safeParse(fields)
      : clearSchema.safeParse(fields);
  return parsed.success ? parsed.data : null;
}

function revalidateScreens(marketCompanyId: string): void {
  for (const path of [
    `/beta/market-signals/${marketCompanyId}`,
    "/beta/market-signals",
  ]) {
    try {
      // A failure here must not hide a write that is already stored.
      revalidatePath(path);
    } catch {
      // The screens show the stored day on their next load regardless.
    }
  }
}

function currentOf(
  result: Extract<
    SetMarketCompanyListedOnResult,
    { outcome: "conflict" | "idempotency_conflict" }
  >,
): MarketCompanyListingCurrent {
  return Object.freeze({
    listedOn: result.listedOn,
    lockVersion: result.lockVersion.toString(),
    origin: result.listedOnOrigin,
  });
}

/**
 * Sets, changes or clears the day a company was listed. A day in the future or before 1900, and
 * anything the form could not have sent, is refused here before any database is opened. The
 * company's score follows at the next daily evaluation, so nothing is woken.
 */
export async function setMarketCompanyListedOnAction(
  _state: MarketCompanyListingActionState,
  formData: FormData,
): Promise<MarketCompanyListingActionState> {
  const fields = readForm(formData);
  if (fields === null) {
    return { code: "invalid", current: null, status: "error" };
  }
  const listedOn = fields.intent === "set" ? fields.listedOn : null;
  const outOfRange =
    listedOn !== null &&
    (listedOn < earliestListingDay || listedOn > utcDayOf(new Date()));
  if (outOfRange) {
    return { code: "date_out_of_range", current: null, status: "error" };
  }

  // Outside the try block below: an unauthenticated caller is redirected by a thrown
  // control-flow error that must not be swallowed.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: SetMarketCompanyListedOnResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await setMarketCompanyListedOn(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(fields.expectedLockVersion),
      idempotencyKey: fields.idempotencyKey,
      listedOn,
      marketCompanyId: fields.marketCompanyId,
    });
  } catch {
    return { code: "unavailable", current: null, status: "error" };
  } finally {
    await database?.close().catch(() => undefined);
  }

  switch (result.outcome) {
    case "actor_forbidden":
      return redirect("/not-authorized");
    case "set":
    case "cleared":
    case "unchanged":
      revalidateScreens(fields.marketCompanyId);
      return {
        listedOn: result.listedOn,
        lockVersion: result.lockVersion.toString(),
        outcome: result.outcome,
        status: "success",
      };
    case "conflict":
    case "idempotency_conflict":
      return {
        code: "conflict",
        current: currentOf(result),
        status: "error",
      };
    case "not_found":
      return { code: "not_found", current: null, status: "error" };
    case "invalid_request":
      // The checks above already refused a day out of range by this server's clock. A door that
      // still refuses today is on the other side of UTC midnight from it, so the day is too late.
      return {
        code:
          listedOn !== null && listedOn >= utcDayOf(new Date())
            ? "date_out_of_range"
            : "invalid",
        current: null,
        status: "error",
      };
    default:
      return { code: "unavailable", current: null, status: "error" };
  }
}
