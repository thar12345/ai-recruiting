export class MalformedBodyError extends Error {}
export class DeadlineError extends Error {}

export async function readJson(
  response: Response,
  signal: AbortSignal,
  byteLimit: number,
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
        break;
      }
      bytes += value.byteLength;
      if (bytes > byteLimit) {
        throw new MalformedBodyError();
      }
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
    // A decoder/read failure must close unfinished consumption before the abort
    // listener and lock go away; a later outer abort cannot reach this reader.
    cancel();
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
