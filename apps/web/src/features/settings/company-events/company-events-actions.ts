"use server";

import "server-only";

import { randomUUID } from "node:crypto";

import {
  importCompanyEventsCsv,
  type ImportCompanyEventsCsvResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  companyEventImportPolicyV1,
  companyEventSources,
  type CompanyEventSource,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { CompanyEventsImportState } from "./company-events-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";

const expectedKeys = new Set(["eventsFile", "source"]);

function failure(
  code:
    | "file_missing"
    | "file_too_large"
    | "invalid_source"
    | "invalid_utf8"
    | "unavailable",
): CompanyEventsImportState {
  return Object.freeze({ code, status: "error" as const });
}

function isSource(value: unknown): value is CompanyEventSource {
  return (
    typeof value === "string" &&
    (companyEventSources as readonly string[]).includes(value)
  );
}

/** Imports one attributed CSV. The whole file is accepted or nothing is written. */
export async function importCompanyEventsAction(
  _previous: CompanyEventsImportState,
  formData: FormData,
): Promise<CompanyEventsImportState> {
  const actor = await requireActiveMember();
  const keys = Array.from(formData.keys()).filter(
    (key) => !key.startsWith("$ACTION_"),
  );
  if (
    keys.length !== expectedKeys.size ||
    keys.some(
      (key) => !expectedKeys.has(key) || formData.getAll(key).length !== 1,
    )
  )
    return failure("unavailable");
  const source = formData.get("source");
  if (!isSource(source)) return failure("invalid_source");
  const file = formData.get("eventsFile");
  if (!(file instanceof File) || file.size < 1) return failure("file_missing");
  if (file.size > companyEventImportPolicyV1.maximumBytes)
    return failure("file_too_large");
  let csv: string;
  try {
    csv = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
  } catch {
    return failure("invalid_utf8");
  }

  let database: Database | undefined;
  let result: ImportCompanyEventsCsvResult;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    result = await importCompanyEventsCsv(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: randomUUID(),
      csv,
      source,
    });
  } catch {
    return failure("unavailable");
  } finally {
    await database?.close().catch(() => undefined);
  }

  switch (result.outcome) {
    case "imported":
      revalidatePath("/settings/company-events");
      return Object.freeze({
        duplicateCount: result.duplicateCount,
        insertedCount: result.insertedCount,
        status: "success" as const,
      });
    case "forbidden":
      redirect("/not-authorized");
    case "invalid_file":
      return Object.freeze({
        code: "invalid_file" as const,
        issue: result.issue,
        status: "error" as const,
      });
    case "invalid_file_rows":
      return Object.freeze({
        code: "invalid_rows" as const,
        rows: result.rows.map(({ issue, rowNumber }) =>
          Object.freeze({ issue, rowNumber }),
        ),
        status: "error" as const,
      });
    case "invalid_rows":
      return Object.freeze({
        code: "invalid_rows" as const,
        rows: result.invalidRows.map((rowNumber) =>
          Object.freeze({ issue: null, rowNumber }),
        ),
        status: "error" as const,
      });
    default:
      return failure("unavailable");
  }
}
