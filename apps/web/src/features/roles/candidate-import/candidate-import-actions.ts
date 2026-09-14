"use server";

import "server-only";

import { createHash, randomUUID } from "node:crypto";

import {
  candidateImportNameLookupMaximumCreditsMilli,
  commitCandidateImport,
  loadCandidateImports,
  repairCandidateImportRow,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  candidateImportArtifactSchema,
  type CandidateImportArtifact,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import {
  candidateImportMaximumBytes,
  candidateImportPreviewIsWithinBounds,
  checksumCandidateImportSelection,
  parseCandidateCsv,
  parseCandidateLinkedInUrls,
  normalizeSuppressionLinkedInUrl,
} from "@provena/domain";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { CandidateImportActionState } from "./candidate-import-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";
import {
  downloadCandidateImportObject,
  removeCandidateImportObject,
  uploadCandidateImportObject,
} from "@/server/candidate-import-storage";

async function withDatabase<T>(
  run: (database: Database) => Promise<T>,
): Promise<T | null> {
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

const failed = (code: string): CandidateImportActionState =>
  Object.freeze({ code, status: "error" });

function selectedRows(form: FormData): number[] | null {
  const values = form.getAll("selectedRow");
  const selected = values.map((value) => Number(value));
  return selected.length > 0 &&
    selected.every(
      (value) => Number.isInteger(value) && value > 0 && value <= 51,
    )
    ? selected
    : null;
}

/** Authorize first; only then decode and parse private candidate input. */
export async function candidateImportAction(
  previous: CandidateImportActionState,
  form: FormData,
): Promise<CandidateImportActionState> {
  const actor = await requireActiveMember();
  const roleId = form.get("roleId");
  const source = form.get("source");
  const intent = form.get("intent");
  const idempotencyKey = form.get("idempotencyKey");
  if (
    typeof roleId !== "string" ||
    typeof idempotencyKey !== "string" ||
    (source !== "candidate_csv" && source !== "linkedin_urls") ||
    (intent !== "preview" && intent !== "commit")
  )
    return failed("invalid_input");

  const authorization = await withDatabase((database) =>
    loadCandidateImports(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    }),
  );
  if (authorization === null) return failed("unavailable");
  if (authorization.outcome === "forbidden") redirect("/not-authorized");
  if (authorization.outcome !== "ready") return failed(authorization.outcome);

  if (intent === "commit") {
    if (previous.status !== "preview" || previous.inputKind !== source)
      return failed("preview_required");
    let artifact: CandidateImportArtifact | null = null;
    let bytes: Uint8Array;
    let text: string;
    if (source === "candidate_csv") {
      const parsedArtifact = candidateImportArtifactSchema.safeParse(
        previous.artifact,
      );
      if (!parsedArtifact.success) return failed("preview_required");
      artifact = parsedArtifact.data;
      const downloaded = await downloadCandidateImportObject(artifact);
      if (!downloaded.ok) return failed("storage_unavailable");
      bytes = downloaded.bytes;
      if (
        bytes.byteLength < 1 ||
        bytes.byteLength > candidateImportMaximumBytes
      )
        return failed("preview_changed");
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        return failed("preview_changed");
      }
    } else {
      const value = form.get("candidateUrls");
      if (typeof value !== "string") return failed("preview_required");
      bytes = new TextEncoder().encode(value);
      if (bytes.byteLength > candidateImportMaximumBytes)
        return failed("preview_changed");
      text = value;
    }
    const inputSha256 = createHash("sha256").update(bytes).digest("hex");
    if (
      inputSha256 !== previous.inputSha256 ||
      (artifact !== null &&
        (artifact.sha256 !== inputSha256 ||
          artifact.sizeBytes !== bytes.byteLength))
    )
      return failed("preview_changed");
    const commitPreview =
      source === "candidate_csv"
        ? parseCandidateCsv(text)
        : parseCandidateLinkedInUrls(text);
    if (!candidateImportPreviewIsWithinBounds(commitPreview))
      return failed("preview_changed");
    const selection = selectedRows(form);
    if (selection === null || selection.length !== new Set(selection).size)
      return failed("invalid_selection");
    const selected = commitPreview.rows.filter(
      (row) => selection.includes(row.rowNumber) && row.selectable,
    );
    const selectionSha256 = await checksumCandidateImportSelection(
      commitPreview,
      selection,
    );
    if (
      selectionSha256 === null ||
      selected.length === 0 ||
      selected.length !== selection.length
    )
      return failed("invalid_selection");
    const correlationId = randomUUID();
    const result = await withDatabase((database) =>
      commitCandidateImport(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        artifact,
        correlationId,
        idempotencyKey,
        inputSha256,
        roleId,
        rows: selected.map((row) => ({
          normalized: row.normalized,
          raw: row.raw as Record<string, string>,
          rowNumber: row.rowNumber,
        })),
        selectionSha256,
        source,
      }),
    );
    const artifactWasCommitted =
      artifact !== null &&
      result !== null &&
      (result.outcome === "created" || result.outcome === "replayed") &&
      result.artifactId === artifact.artifactId;
    const artifactWasDefinitelyRefused =
      artifact !== null &&
      result !== null &&
      ["conflict", "forbidden", "not_found", "validation"].includes(
        result.outcome,
      );
    if (
      artifact !== null &&
      !artifactWasCommitted &&
      (artifactWasDefinitelyRefused ||
        result?.outcome === "created" ||
        result?.outcome === "replayed")
    )
      await removeCandidateImportObject(artifact);
    if (result === null) return failed("unavailable");
    if (result.outcome === "forbidden") redirect("/not-authorized");
    if (result.outcome !== "created" && result.outcome !== "replayed")
      return failed(result.outcome);
    scheduleCommittedOutboxWake({
      correlationId,
      outboxEventId: result.outboxEventId,
    });
    // No revalidatePath: it would render the whole Sourcing page into this
    // response, and React holds the queued result until every panel has
    // streamed. The import panel refreshes the route after showing it.
    return Object.freeze({
      importId: result.importId,
      runId: result.runId,
      status: "queued",
    });
  }

  if (previous.status === "preview" && previous.artifact !== null)
    await removeCandidateImportObject(previous.artifact);

  let bytes: Uint8Array;
  let originalFilename: string;
  let text: string;
  if (source === "candidate_csv") {
    const file = form.get("candidateFile");
    if (
      !(file instanceof File) ||
      file.size < 1 ||
      file.size > candidateImportMaximumBytes
    )
      return failed(
        file instanceof File && file.size > candidateImportMaximumBytes
          ? "file_too_large"
          : "invalid_input",
      );
    bytes = new Uint8Array(await file.arrayBuffer());
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return failed("invalid_utf8");
    }
    originalFilename = file.name.slice(0, 255) || "candidates.csv";
  } else {
    const value = form.get("candidateUrls");
    if (typeof value !== "string") return failed("invalid_input");
    bytes = new TextEncoder().encode(value);
    if (bytes.byteLength > candidateImportMaximumBytes)
      return failed("file_too_large");
    text = value;
    originalFilename = "linkedin-urls.txt";
  }
  const preview =
    source === "candidate_csv"
      ? parseCandidateCsv(text)
      : parseCandidateLinkedInUrls(text);
  const inputSha256 = createHash("sha256").update(bytes).digest("hex");
  if (!candidateImportPreviewIsWithinBounds(preview))
    return Object.freeze({
      artifact: null,
      inputKind: source,
      inputSha256,
      lookupMaximumMilliCredits: 0,
      preview,
      scoringAttemptCeiling: 0,
      selectedRowNumbers: Object.freeze([]),
      status: "preview" as const,
      urlLookupBlockedCount: 0,
    });
  const selection = preview.rows
    .filter((row) => row.selectable)
    .map((row) => row.rowNumber);
  const selected = preview.rows.filter(
    (row) => selection.includes(row.rowNumber) && row.selectable,
  );
  const lookupRows = selected.filter(
    (row) =>
      row.normalized.fullName !== null && row.normalized.company !== null,
  );
  const blockedRows = selected.filter(
    (row) =>
      row.normalized.fullName === null || row.normalized.company === null,
  );
  let artifact: CandidateImportArtifact | null = null;
  if (source === "candidate_csv") {
    const artifactId = randomUUID();
    const uploaded = await uploadCandidateImportObject({
      artifactId,
      bytes,
      companyId: authorization.workspace.companyId,
      roleId,
    });
    if (!uploaded.ok) return failed("storage_unavailable");
    artifact = {
      artifactId,
      bucket: uploaded.object.bucket,
      mediaType: "text/csv",
      objectPath: uploaded.object.objectPath,
      originalFilename,
      sha256: inputSha256,
      sizeBytes: bytes.byteLength,
    };
  }
  return Object.freeze({
    artifact,
    inputKind: source,
    inputSha256,
    lookupMaximumMilliCredits:
      lookupRows.length * candidateImportNameLookupMaximumCreditsMilli,
    preview,
    scoringAttemptCeiling: selected.length,
    selectedRowNumbers: Object.freeze(selection),
    status: "preview" as const,
    urlLookupBlockedCount: blockedRows.length,
  });
}

function optionalText(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.normalize("NFC").trim().split(/\s+/gu).join(" ");
  return normalized === "" ? null : normalized;
}

/** Append one repair revision; a successful/evaluated row is refused by PostgreSQL. */
export async function repairCandidateImportRowAction(
  form: FormData,
): Promise<void> {
  const actor = await requireActiveMember();
  const suppliedUrl = optionalText(form.get("linkedInUrl"));
  const parsedUrl =
    suppliedUrl === null ? null : normalizeSuppressionLinkedInUrl(suppliedUrl);
  if (parsedUrl !== null && !parsedUrl.ok) return;
  const linkedInUrl =
    parsedUrl?.ok === true ? parsedUrl.value.normalizedValue : null;
  const selection =
    form.get("sourceReceiptId") === null
      ? undefined
      : {
          receiptId: String(form.get("sourceReceiptId") ?? ""),
          providerPersonId: String(form.get("providerPersonId") ?? ""),
        };
  const command = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
    correlationId: randomUUID(),
    expectedRevision: Number(form.get("expectedRevision")),
    idempotencyKey: String(form.get("idempotencyKey") ?? ""),
    importId: String(form.get("importId") ?? ""),
    importRowId: String(form.get("importRowId") ?? ""),
    normalized: {
      company: optionalText(form.get("company")),
      fullName: optionalText(form.get("fullName")),
      linkedInUrl,
      location: optionalText(form.get("location")),
      profileText: optionalText(form.get("profileText")),
      title: optionalText(form.get("title")),
    },
    reason: String(form.get("reason") ?? ""),
    roleId: String(form.get("roleId") ?? ""),
    ...(selection === undefined ? {} : { selection }),
  };
  const result = await withDatabase((database) =>
    repairCandidateImportRow(database, command),
  );
  if (result?.outcome === "forbidden") redirect("/not-authorized");
  if (result?.outcome === "queued" || result?.outcome === "replayed")
    revalidatePath(`/roles/${command.roleId}/sourcing`);
}
