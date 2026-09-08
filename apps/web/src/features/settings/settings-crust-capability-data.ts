import "server-only";

import {
  loadCrustCapabilitySummary,
  type CrustCapabilityReadPort,
  type CrustCapabilityReadStatus,
  type CrustCapabilitySummary,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

export type SettingsCrustCapabilityStatus = CrustCapabilityReadStatus;
export type SettingsCrustCapabilityView = CrustCapabilitySummary;

export type SettingsCrustCapabilityStore = CrustCapabilityReadPort &
  Readonly<{
    close(): Promise<void>;
  }>;

const unavailableCapability = Object.freeze({
  effectiveRateLimitRpm: null,
  status: "unavailable" as const,
});

const unavailableView: SettingsCrustCapabilityView = Object.freeze({
  provider: "crust",
  global: Object.freeze({
    status: "unavailable",
    observedAt: null,
    creditsRemaining: null,
    tokenLimitRpm: null,
  }),
  capabilities: Object.freeze({
    search: unavailableCapability,
    profileEnrich: unavailableCapability,
    contactEnrichment: unavailableCapability,
  }),
});

/** Capability evidence has its own protected handle and cannot erase CE health. */
export async function loadSettingsCrustCapabilityData(
  createStore: () => SettingsCrustCapabilityStore = () =>
    createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    }),
): Promise<SettingsCrustCapabilityView> {
  const actor = await requireActiveMember();
  let store: SettingsCrustCapabilityStore | undefined;
  try {
    store = createStore();
    return (
      (await loadCrustCapabilitySummary(store, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
      })) ?? unavailableView
    );
  } catch {
    return unavailableView;
  } finally {
    await store?.close().catch(() => undefined);
  }
}
