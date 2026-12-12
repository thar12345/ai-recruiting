export type BoundedRequestBytes =
  | Readonly<{ ok: true; bytes: Buffer }>
  | Readonly<{ ok: false; reason: "too_large" }>;

/**
 * Read at most `maximumBytes` of the request as raw bytes, undecoded, so a
 * signature can be checked over exactly what the sender signed. A declared
 * length above the cap is refused before any byte is read; an undeclared or
 * understated length is caught as the stream is drained.
 */
export async function readBoundedRequestBytes(
  request: Request,
  maximumBytes: number,
): Promise<BoundedRequestBytes> {
  const tooLarge = Object.freeze({ ok: false, reason: "too_large" } as const);
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes)
    return tooLarge;
  if (request.body === null)
    return Object.freeze({ ok: true, bytes: Buffer.alloc(0) });

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    receivedBytes += value.byteLength;
    if (receivedBytes > maximumBytes) {
      await reader.cancel();
      return tooLarge;
    }
    chunks.push(value);
  }
  return Object.freeze({ ok: true, bytes: Buffer.concat(chunks) });
}
