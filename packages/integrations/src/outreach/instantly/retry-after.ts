// Retry-After is delay-seconds or HTTP-date (RFC 9110 sections 10.2.3/5.6.7).
// Date.parse alone also accepts malformed numeric delays as calendar dates.
export function parseInstantlyRetryAfter(
  header: string | null,
  receivedAt: number,
): number | null {
  if (header === null) return null;
  if (/^\d+$/u.test(header)) {
    const milliseconds = Number(header) * 1_000;
    return Number.isSafeInteger(milliseconds) ? milliseconds : null;
  }
  let normalized = header;
  const obsolete =
    /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/u.exec(
      header,
    );
  const asctime =
    /^([A-Z][a-z]{2}) ([A-Z][a-z]{2}) ([ \d]\d) (\d{2}:\d{2}:\d{2}) (\d{4})$/u.exec(
      header,
    );
  if (obsolete !== null) {
    const [, weekday = "", day = "", month = "", shortYear = "", time = ""] =
      obsolete;
    const currentYear = new Date(receivedAt).getUTCFullYear();
    let year = Math.floor(currentYear / 100) * 100 + Number(shortYear);
    const futureBoundary = new Date(receivedAt);
    futureBoundary.setUTCFullYear(currentYear + 50);
    if (
      Date.parse(`${day} ${month} ${String(year)} ${time} GMT`) >
      futureBoundary.getTime()
    )
      year -= 100;
    normalized = `${weekday.slice(0, 3)}, ${day} ${month} ${String(year)} ${time} GMT`;
  } else if (asctime !== null) {
    const [, weekday = "", month = "", day = "", time = "", year = ""] =
      asctime;
    normalized = `${weekday}, ${day.trim().padStart(2, "0")} ${month} ${year} ${time} GMT`;
  }
  if (
    !/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/u.test(
      normalized,
    )
  )
    return null;
  const timestamp = Date.parse(normalized);
  // Date.parse normalizes impossible dates; never turn one into a cooldown.
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toUTCString() !== normalized
  )
    return null;
  const milliseconds = Math.max(0, timestamp - receivedAt);
  return Number.isSafeInteger(milliseconds) ? milliseconds : null;
}
