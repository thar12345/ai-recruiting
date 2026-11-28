export type EmailThreadDay = "today" | "yesterday" | "earlier";

const dayMs = 86_400_000;

function utcDay(epochMs: number): number {
  return Math.floor(epochMs / dayMs);
}

/** Which calendar day (UTC, like the app's time zone) a message was sent on. */
export function threadDay(sentAt: number, asOf: number): EmailThreadDay {
  const daysAgo = utcDay(asOf) - utcDay(sentAt);

  if (daysAgo <= 0) return "today";

  return daysAgo === 1 ? "yesterday" : "earlier";
}
