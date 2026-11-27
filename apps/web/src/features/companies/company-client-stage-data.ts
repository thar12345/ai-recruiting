import "server-only";

import { loadClientCompanyStage } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

/** What the card draws of the client's stage; instants cross as ISO strings. */
export type CompanyClientStageCardView = Readonly<{
  companyId: string;
  companyName: string;
  companySlug: string;
  /** The version the next edit compares: `"0"` while the Company has no stage. */
  lockVersion: string;
  /** Null while no figure is known, which also stops every cycle for the Company's Roles. */
  stage: Readonly<{
    fundingTotalUsd: number | null;
    /** Twelve-month growth in basis points: 180% is 18000. */
    growthBasisPoints: number | null;
    headcount: number | null;
    latestRound: string | null;
    latestRoundOn: string | null;
    observedAt: string | null;
    source: "member" | "provider";
  }> | null;
  /** How the newest read of the figures from the providers went; null when none was made. */
  capture: Readonly<{
    settledAt: string | null;
    status:
      | "ambiguous"
      | "dispatching"
      | "failed"
      | "found"
      | "interrupted"
      | "not_returned"
      | "not_sent";
  }> | null;
}>;

export type CompanyClientStageState =
  | Readonly<{ status: "ready"; view: CompanyClientStageCardView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

/**
 * Load the client Company's stage for the page card, or a state that says why it cannot be
 * shown. It runs on its own handle so a failing read leaves the Brain, Roles and operations
 * rendering, and `unavailable` is never drawn as an unknown stage: unknown is a statement the
 * card makes only when the database said so.
 */
export async function loadCompanyClientStageData(
  identity: Readonly<{ companyId: string; name: string; slug: string }>,
): Promise<CompanyClientStageState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadClientCompanyStage(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      identity.companyId,
    );
    if (result.outcome === "company_not_found") {
      return Object.freeze({ status: "not_found" });
    }
    // The page's own guard admitted this Member a moment ago; a refusal now is a
    // revocation in flight, and the card says nothing rather than guessing.
    if (result.outcome !== "loaded") {
      return Object.freeze({ status: "unavailable" });
    }
    const { capture, lockVersion, stage } = result.view;
    return Object.freeze({
      status: "ready",
      view: Object.freeze({
        capture:
          capture === null
            ? null
            : Object.freeze({
                settledAt: capture.settledAt?.toISOString() ?? null,
                status: capture.status,
              }),
        companyId: identity.companyId,
        companyName: identity.name,
        companySlug: identity.slug,
        lockVersion: String(lockVersion),
        stage:
          stage === null
            ? null
            : Object.freeze({
                fundingTotalUsd: stage.fundingTotalUsd,
                growthBasisPoints: stage.growthBasisPoints,
                headcount: stage.headcount,
                latestRound: stage.latestRound,
                latestRoundOn: stage.latestRoundOn,
                observedAt: stage.observedAt?.toISOString() ?? null,
                source: stage.source,
              }),
      }),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
