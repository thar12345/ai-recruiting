/**
 * The kinds of source a client can allow Provena to ask their assistant about.
 * The set is closed: the database checks the same six values, so a change here
 * needs a migration.
 */
export const clientContextSourceGroups = Object.freeze([
  "slack",
  "google_drive",
  "gmail",
  "notion",
  "meeting_notes",
  "other_documents",
] as const);

export type ClientContextSourceGroup =
  (typeof clientContextSourceGroups)[number];

export function isClientContextSourceGroup(
  value: unknown,
): value is ClientContextSourceGroup {
  return (
    typeof value === "string" &&
    (clientContextSourceGroups as readonly string[]).includes(value)
  );
}

export type ClientSourceGroupSelection =
  | Readonly<{ ok: true; groups: readonly ClientContextSourceGroup[] }>
  | Readonly<{ ok: false }>;

/**
 * A client must tick at least one source. The selection is a non-empty list of
 * known groups with no repeats, returned in the canonical order whatever order
 * the form sent it in.
 */
export function normalizeClientSourceGroupSelection(
  raw: unknown,
): ClientSourceGroupSelection {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false };
  const chosen = new Set<string>();
  for (const value of raw) {
    if (!isClientContextSourceGroup(value) || chosen.has(value)) {
      return { ok: false };
    }
    chosen.add(value);
  }
  return {
    ok: true,
    groups: clientContextSourceGroups.filter((group) => chosen.has(group)),
  };
}
