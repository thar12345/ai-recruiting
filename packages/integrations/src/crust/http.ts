export class MalformedBodyError extends Error {}
export class BodySizeLimitError extends MalformedBodyError {}
export class DeadlineError extends Error {}

/** Bounded, fatal-UTF-8 JSON consumption shared by all Crust transports. */
export async function readJson(
  response: Response,
  signal: AbortSignal,
  byteLimit: number,
  onBytesRead?: (bytes: number) => void,
): Promise<unknown> {
  if (!response.body) throw new MalformedBodyError();
  const reader = response.body.getReader();
  let consumed = false;
  let cancelled = false;
  const cancel = () => {
    if (consumed || cancelled) return;
    cancelled = true;
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    if (signal.aborted) throw new DeadlineError();
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new DeadlineError();
      if (done) {
        consumed = true;
        onBytesRead?.(bytes);
        break;
      }
      bytes += value.byteLength;
      if (bytes > byteLimit) throw new BodySizeLimitError();
      try {
        body += decoder.decode(value, { stream: true });
      } catch {
        throw new MalformedBodyError();
      }
    }
    try {
      return JSON.parse(body + decoder.decode());
    } catch {
      throw new MalformedBodyError();
    }
  } finally {
    cancel();
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const length = Math.min(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    const difference = leftBytes[index]! - rightBytes[index]!;
    if (difference !== 0) return difference;
  }
  return leftBytes.length - rightBytes.length;
}

/** Recursively renders JSON with UTF-8/C-ordered object keys and compact syntax. */
export function canonicalCrustJson(value: unknown): string {
  if (value === null || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new TypeError("Non-finite canonical number");
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalCrustJson(item)).join(",")}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).sort(compareUtf8);
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalCrustJson(value[key])}`)
      .join(",")}}`;
  }
  throw new TypeError("Unsupported canonical JSON value");
}

/** A response's deterministic checksum, hashed over its canonical JSON form. */
export async function crustResponseChecksum(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalCrustJson(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
