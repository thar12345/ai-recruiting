const ellipsis = "…";

/**
 * Cut a string to at most `maximum` UTF-16 units, the length zod's `max`
 * counts, without splitting a surrogate pair, and mark the cut.
 */
export function boundedText(value: string, maximum = 80): string {
  if (value.length <= maximum) return value;
  let kept = "";
  for (const point of value) {
    if (kept.length + point.length + ellipsis.length > maximum) break;
    kept += point;
  }
  return `${kept}${ellipsis}`;
}
