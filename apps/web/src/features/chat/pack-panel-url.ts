import {
  packPanelTabs,
  type PackPanelTab,
} from "@/features/chat/pack-panel-contract";

/**
 * Where the pack panel is, kept in the chat's own URL so Back closes it and a
 * reload reopens it at the same tab and candidate: `?pack=<runId>&role=<roleId>
 * &call=<toolCallId>`, then `&tab=` and `&candidate=<resultId>`. Opening and
 * closing push a history entry (Back closes the panel); a tab or candidate
 * change replaces the current one (a reload keeps the place). Every value is
 * checked as a UUID or a known tab, and a URL with an invalid `pack`, `role` or
 * `call` leaves the panel closed rather than guessing.
 */
export type PackPanelLocation = Readonly<{
  /** The result the Member is looking at, when one is chosen. */
  candidateId: string | null;
  packId: string;
  roleId: string;
  tab: PackPanelTab;
  toolCallId: string;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export const packPanelParameters = [
  "pack",
  "role",
  "call",
  "tab",
  "candidate",
] as const;

/** One value for a key, or null when it is missing or repeated. */
function single(params: URLSearchParams, key: string): string | null {
  const values = params.getAll(key);
  return values.length === 1 ? (values[0] ?? null) : null;
}

function uuid(value: string | null): string | null {
  return value !== null && uuidPattern.test(value) ? value.toLowerCase() : null;
}

export function parsePackPanelLocation(
  params: URLSearchParams,
): PackPanelLocation | null {
  const packId = uuid(single(params, "pack"));
  const roleId = uuid(single(params, "role"));
  const toolCallId = uuid(single(params, "call"));
  if (packId === null || roleId === null || toolCallId === null) return null;
  const tab = single(params, "tab");
  return Object.freeze({
    candidateId: uuid(single(params, "candidate")),
    packId,
    roleId,
    tab:
      tab === "approved" || tab === "rejected"
        ? "decided"
        : (packPanelTabs.find((known) => known === tab) ?? "matches"),
    toolCallId,
  });
}

/**
 * The URL for a location, keeping every other parameter, or the URL with the
 * panel's five parameters removed for null. A default tab is written out, so
 * what the reload reads is what the page showed.
 */
export function writePackPanelLocation(
  href: string,
  location: PackPanelLocation | null,
): string {
  const url = new URL(href, "https://panel.invalid");
  for (const key of packPanelParameters) url.searchParams.delete(key);
  if (location !== null) {
    url.searchParams.set("pack", location.packId);
    url.searchParams.set("role", location.roleId);
    url.searchParams.set("call", location.toolCallId);
    url.searchParams.set("tab", location.tab);
    if (location.candidateId !== null)
      url.searchParams.set("candidate", location.candidateId);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
