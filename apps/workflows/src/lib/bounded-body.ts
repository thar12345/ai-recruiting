export type BoundedBody =
  | Readonly<{ ok: true; text: string }>
  | Readonly<{ ok: false; reason: "too_large" }>;

/**
 * Read at most `maximumBytes` from the request. A declared length above the cap
 * is refused before any byte is read; an undeclared or understated length is
 * caught as the stream is drained.
 */
export async function readBoundedBody(
  request: Request,
  maximumBytes: number,
): Promise<BoundedBody> {
  const tooLarge = Object.freeze({ ok: false, reason: "too_large" } as const);
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    return tooLarge;
  }
  if (request.body === null) {
    return Object.freeze({ ok: true, text: "" });
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    receivedBytes += value.byteLength;
    if (receivedBytes > maximumBytes) {
      await reader.cancel();
      return tooLarge;
    }
    chunks.push(value);
  }
  return Object.freeze({
    ok: true,
    text: new TextDecoder().decode(Buffer.concat(chunks)),
  });
}
