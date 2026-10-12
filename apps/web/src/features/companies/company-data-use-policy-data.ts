import "server-only";

import {
  loadCompanyDataUsePolicies,
  type CompanyDataUsePolicyEntry,
} from "@provena/application";
import type { DataUseBasisCode, TrainingUse } from "@provena/domain";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

/** One recorded policy as the card renders it; instants cross as ISO strings. */
export type CompanyDataUsePolicyEntryView = Readonly<{
  basisCode: DataUseBasisCode;
  documentReference: string | null;
  effectiveFrom: string;
  note: string | null;
  policyId: string;
  recordedAt: string;
  recordedByDisplayName: string;
  trainingUse: TrainingUse;
}>;

export type CompanyDataUsePolicyCardView = Readonly<{
  companyId: string;
  companyLockVersion: string;
  companyName: string;
  companySlug: string;
  /** Newest effective policy first; the first entry is the one in force. */
  entries: readonly CompanyDataUsePolicyEntryView[];
  /** The UTC day the date field starts on and cannot pass. */
  todayIsoDate: string;
}>;

export type CompanyDataUsePolicyState =
  | Readonly<{ status: "ready"; view: CompanyDataUsePolicyCardView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

function toEntryView(
  entry: CompanyDataUsePolicyEntry,
): CompanyDataUsePolicyEntryView {
  return Object.freeze({
    basisCode: entry.basisCode,
    documentReference: entry.documentReference,
    effectiveFrom: entry.effectiveFrom.toISOString(),
    note: entry.note,
    policyId: entry.policyId,
    recordedAt: entry.recordedAt.toISOString(),
    recordedByDisplayName: entry.recordedByDisplayName,
    trainingUse: entry.trainingUse,
  });
}

/**
 * Load the Company's data-use policy history for the page card, or a state
 * that says why it cannot be shown. It runs on its own handle so a failing
 * read leaves the Brain, Roles and operations rendering, and `unavailable` is
 * never drawn as an empty history: an empty history means "unknown", which is
 * a statement the card must only make when the database said so.
 */
export async function loadCompanyDataUsePolicyData(
  identity: Readonly<{ companyId: string; name: string; slug: string }>,
): Promise<CompanyDataUsePolicyState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadCompanyDataUsePolicies(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      identity.companyId,
    );
    if (result.outcome === "not_found") {
      return Object.freeze({ status: "not_found" });
    }
    // The page's own guard admitted this Member a moment ago; a refusal now
    // is a revocation in flight, and the card says nothing rather than guessing.
    if (result.outcome !== "loaded") {
      return Object.freeze({ status: "unavailable" });
    }
    return Object.freeze({
      status: "ready",
      view: Object.freeze({
        companyId: identity.companyId,
        companyLockVersion: result.snapshot.companyLockVersion,
        companyName: identity.name,
        companySlug: identity.slug,
        entries: Object.freeze(result.snapshot.policies.map(toEntryView)),
        todayIsoDate: new Date().toISOString().slice(0, 10),
      }),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
