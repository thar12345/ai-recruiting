export type SlackBoundedBody =
  | Readonly<{ ok: true; bytes: Uint8Array; text: string }>
  | Readonly<{ ok: false; reason: "invalid_utf8" | "too_large" }>;

/**
 * Read a request body once, refusing it before `maxBytes` is exceeded rather
 * than after the whole body is held. The bytes are what `verifySlackSignature`
 * hashes, because Slack signed exactly those; the text is what the parser
 * reads once the signature holds.
 */
export async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<SlackBoundedBody> {
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return Object.freeze({ ok: false, reason: "too_large" });
  }
  if (request.body === null) {
    return Object.freeze({ bytes: new Uint8Array(), ok: true, text: "" });
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return Object.freeze({ ok: false, reason: "too_large" });
    }
    chunks.push(chunk.value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return Object.freeze({
      bytes,
      ok: true,
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    });
  } catch {
    return Object.freeze({ ok: false, reason: "invalid_utf8" });
  }
}
