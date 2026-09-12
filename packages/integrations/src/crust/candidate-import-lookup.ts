import "server-only";

import { z } from "zod";
import {
  normalizeProfessionalSearchReceiptRows,
  unavailableCandidateImportLookup,
  type CandidateImportLookupPort,
  type CandidateImportLookupResult,
  type CandidateImportLookupReceipt,
} from "@provena/application";
import { sourcingProfessionalSearchProjectionV1 } from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import {
  createCrustBoundedSearch,
  type CrustProfessionalSearchOptions,
} from "./professional-search.ts";

const literal = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) =>
      value === value.trim().normalize("NFC") && !/[\p{Cc}\p{Cs}]/u.test(value),
  );
const inputSchema = z
  .object({
    company: literal,
    fullName: literal,
    limit: z.literal(2),
    maximumCreditsMilli: z.literal(60),
  })
  .strict();

/** Separate identity lookup shape; the normal Strategy compiler never accepts names. */
export function parseCrustImportNameSearchRequest(input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false as const,
      errorCode: "provider_invalid_request" as const,
    };
  return {
    ok: true as const,
    value: {
      fields: [...sourcingProfessionalSearchProjectionV1],
      filters: {
        op: "and",
        conditions: [
          {
            field: "basic_profile.name",
            type: "=",
            value: parsed.data.fullName,
          },
          {
            field: "experience.employment_details.current.company_name",
            type: "=",
            value: parsed.data.company,
          },
        ],
      },
      limit: 2,
      sorts: [{ field: "crustdata_person_id", order: "asc" }],
    },
  };
}

async function hash(value: unknown) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalStrategyJson(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** One fixed-origin, two-result Search only. Durable admission belongs to the worker. */
export function createCrustCandidateImportLookup(
  options: CrustProfessionalSearchOptions,
): CandidateImportLookupPort {
  if (!options.apiKey?.trim()) return unavailableCandidateImportLookup;
  const transport = createCrustBoundedSearch(
    options,
    parseCrustImportNameSearchRequest,
  );
  const now = options.now ?? Date.now;
  return Object.freeze({
    async lookupExactNameAndCompany(
      input: Parameters<
        CandidateImportLookupPort["lookupExactNameAndCompany"]
      >[0],
    ): Promise<CandidateImportLookupResult> {
      const requestHash = await hash({
        company: input.company,
        fullName: input.fullName,
        limit: input.limit,
        schemaVersion: 1,
      });
      const result = await transport.search(input, {
        correlationId: "candidate-import-private-lookup",
        deadline: new Date(now() + 30_000),
      });
      const receipt: CandidateImportLookupReceipt = {
        requestHash,
        endpoint: "search",
        maximumCreditsMilli: 60,
        requestCardinality: 2,
        providerDispatched: result.dispatched,
        providerRequestId: result.metadata.privateRequestId,
        creditsUsedMilli: result.dispatched
          ? result.metadata.creditsUsedMilli
          : null,
        usageOutcome: !result.dispatched
          ? "not_dispatched"
          : result.metadata.creditsUsedMilli === null
            ? "unknown"
            : "known",
        cursorState: null,
        totalCount: null,
        evidence: null,
        evidenceChecksum: null,
        retryAfterMs: result.metadata.retryAfterMs,
        rateRemaining: result.metadata.rateRemaining,
        providerErrorCode:
          result.outcome === "accepted" ? null : result.errorCode,
        providerOutcome: result.outcome,
      };
      if (result.outcome !== "accepted")
        return { observation: { outcome: "failed" }, receipt };
      const normalized = await normalizeProfessionalSearchReceiptRows(
        result.value.profiles,
        { observedAt: new Date(now()).toISOString() },
      );
      // Import lookup requests the V1 projection, so every accepted row is a
      // version-1 snapshot; anything else fails closed as a lookup failure.
      const candidates = normalized.accepted.flatMap((row) =>
        row.record.snapshot.schemaVersion === 1 ? [row.record.snapshot] : [],
      );
      const evidence = {
        profiles: candidates,
        cursorState: result.value.cursorState,
        totalCount: result.value.totalCount,
      };
      return {
        observation:
          normalized.quarantined.length === 0 &&
          candidates.length === normalized.accepted.length
            ? {
                outcome: "found",
                candidates,
                cursorState: result.value.cursorState,
                totalCount: result.value.totalCount,
              }
            : { outcome: "failed" },
        receipt: {
          ...receipt,
          cursorState: result.value.cursorState,
          totalCount: result.value.totalCount,
          evidence,
          evidenceChecksum: await hash(evidence),
        },
      };
    },
  });
}
