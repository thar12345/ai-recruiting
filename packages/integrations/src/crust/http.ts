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
