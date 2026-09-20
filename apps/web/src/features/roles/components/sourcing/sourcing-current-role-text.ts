/**
 * Shared by the results table and the chat preview sample list (F9,
 * PRO-259): "{title} · {company}" when both are known, the one that is,
 * or null when neither is -- the caller renders its own no-current-role copy.
 */
export function currentRoleText(row: {
  currentCompanyName: string | null;
  currentTitle: string | null;
}): string | null {
  if (row.currentTitle !== null && row.currentCompanyName !== null) {
    return `${row.currentTitle} · ${row.currentCompanyName}`;
  }
  return row.currentTitle ?? row.currentCompanyName;
}
