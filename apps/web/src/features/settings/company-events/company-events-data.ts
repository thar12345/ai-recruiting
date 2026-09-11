import "server-only";

import {
  loadCompanyEvents,
  type CompanyEventsReadStore,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import type {
  CompanyEventView,
  LoadCompanyEventsResult,
} from "@provena/contracts";
import { createDatabase } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export type CompanyEventsView =
  | Readonly<{
      status: "ready";
      events: readonly CompanyEventView[];
      totalCount: number;
    }>
  | Readonly<{ status: "unavailable" }>;

export type CompanyEventsStore = CompanyEventsReadStore &
  Readonly<{ close(): Promise<void> }>;

const unavailable: CompanyEventsView = Object.freeze({
  status: "unavailable",
});

/** Recent attributed events through the protected read; failure stays visible. */
export async function loadCompanyEventsData(
  createStore: () => CompanyEventsStore = () =>
    createDatabase(loadWebServerConfig().databaseUrl, { runtime: "web" }),
): Promise<CompanyEventsView> {
  const actor = await requireActiveMember();
  let store: CompanyEventsStore | undefined;
  let result: LoadCompanyEventsResult | Readonly<{ outcome: "unavailable" }>;
  try {
    store = createStore();
    result = await loadCompanyEvents(store, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
  } catch {
    return unavailable;
  } finally {
    await store?.close().catch(() => undefined);
  }
  if (result.outcome === "forbidden") redirect("/not-authorized");
  if (result.outcome !== "ready") return unavailable;
  return Object.freeze({
    events: result.events,
    status: "ready",
    totalCount: result.totalCount,
  });
}
