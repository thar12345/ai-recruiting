/**
 * The saved profile behind one card is read from this route when the card
 * becomes the current one. The server and the browser both import this file.
 */
export function autonomousSourcingResultProfilePath(
  roleId: string,
  resultId: string,
): string {
  return `/api/beta/autonomous-sourcing/${encodeURIComponent(roleId)}/profile?result=${encodeURIComponent(resultId)}`;
}

/** The fields a decision form posts, and the one place their names are written. */
export const autonomousSourcingReviewFormFields = Object.freeze({
  dwellMs: "dwellMs",
  expectedDecisionId: "expectedDecisionId",
  idempotencyKey: "idempotencyKey",
  note: "note",
  quickPicks: "quickPicks",
  resultId: "resultId",
  roleId: "roleId",
} as const);
