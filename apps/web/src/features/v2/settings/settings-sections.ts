import type { SampleSettings } from "../sample-data/settings";

export const settingsSectionIds = [
  "members",
  "connections",
  "sending",
  "enrichment",
  "policy",
] as const;

export type SettingsSectionId = (typeof settingsSectionIds)[number];

const defaultSection: SettingsSectionId = "members";

/** The `view` query value a section opens on. Anything unknown opens Members. */
export function parseSettingsSection(
  view: string | readonly string[] | undefined,
): SettingsSectionId {
  return settingsSectionIds.find((id) => id === view) ?? defaultSection;
}

/** `?state=unavailable` shows every section as unable to load. */
export function parseSettingsPreview(
  state: string | readonly string[] | undefined,
): "unavailable" | null {
  return state === "unavailable" ? "unavailable" : null;
}

/** The connections that are degraded or disconnected. Null when unreadable. */
export function needsAttentionCount(
  connections: SampleSettings["connections"],
): number | null {
  if (connections.status === "unavailable") return null;

  return connections.items.filter(
    ({ status }) => status === "degraded" || status === "disconnected",
  ).length;
}

/** The mailboxes that have started sending. Null when unreadable. */
export function sendingMailboxCount(
  sending: SampleSettings["sending"],
): number | null {
  if (sending.status === "unavailable") return null;

  return sending.mailboxes.filter(({ status }) => status !== "notStarted")
    .length;
}
