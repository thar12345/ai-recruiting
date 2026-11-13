import { redactPersonalData } from "@provena/domain";

import { boundedText } from "./bounded-text.ts";

const ellipsis = "…";
const encoder = new TextEncoder();

/** The bytes `value` takes once serialized as JSON, as the model projection is measured. */
export function jsonByteLength(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length;
}

/**
 * A name or a requirement label, as a model may read it: personal data masked,
 * then cut to `maximum` UTF-16 units. The value arrives whole, so masking sees
 * every address in it and a cut cannot leave half of one behind. Text that a
 * database door has already cut goes through `maskedExcerpt` instead.
 */
export function maskedText(value: string, maximum: number): string {
  return boundedText(redactPersonalData(value), maximum);
}

/**
 * A Brain item or a job description, as a model may read it. The database door
 * reads such text a margin past `maximum`, so an address or number that
 * straddles `maximum` is whole here: the text is masked first and only then cut
 * to `maximum` UTF-16 units. When `sourceCut` says the door cut the text, its
 * last word may be a fragment of an address or number that masking cannot
 * recognise, so that word is dropped before masking. `cut` is true when the
 * result is not the whole of the source text.
 */
export function maskedExcerpt(
  value: string,
  maximum: number,
  sourceCut: boolean,
): Readonly<{ cut: boolean; text: string }> {
  const read = sourceCut ? value.replace(/\S+$/u, "") : value;
  const masked = redactPersonalData(read);
  const text = boundedText(masked, maximum);
  return Object.freeze({ cut: sourceCut || text !== masked, text });
}

/**
 * Cut `value` so its JSON string, quotes and escapes included, is at most
 * `maximumBytes`, without splitting a code point, and mark the cut. The cost of
 * each code point is counted once, so a long text is cut in linear time.
 */
export function cutToJsonBytes(value: string, maximumBytes: number): string {
  if (jsonByteLength(value) <= maximumBytes) return value;
  const marker = jsonByteLength(ellipsis) - 2;
  let used = 2 + marker;
  let kept = "";
  for (const point of value) {
    const cost = jsonByteLength(point) - 2;
    if (used + cost > maximumBytes) break;
    used += cost;
    kept += point;
  }
  return `${kept}${ellipsis}`;
}

/**
 * Keep the leading items of `items` that fit in `budgetBytes` as JSON, cutting
 * the text of the first item that does not fit when enough room is left for it
 * to say something. `truncated` is true when anything was left out or cut.
 */
export function fitTextItems<T extends Readonly<{ text: string }>>(
  items: readonly T[],
  budgetBytes: number,
): Readonly<{ items: readonly T[]; truncated: boolean }> {
  const minimumText = 24;
  const kept: T[] = [];
  let used = 0;
  let truncated = false;
  for (const item of items) {
    const cost = jsonByteLength(item) + 1;
    if (used + cost <= budgetBytes) {
      kept.push(item);
      used += cost;
      continue;
    }
    const overhead = cost - jsonByteLength(item.text);
    const room = budgetBytes - used - overhead;
    if (room >= minimumText) {
      kept.push({ ...item, text: cutToJsonBytes(item.text, room) });
    }
    truncated = true;
    break;
  }
  return Object.freeze({
    items: Object.freeze(kept),
    truncated: truncated || kept.length < items.length,
  });
}
