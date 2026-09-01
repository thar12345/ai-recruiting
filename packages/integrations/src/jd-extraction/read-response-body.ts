import { Readable } from "node:stream";
import {
  createBrotliDecompress,
  createGunzip,
  createInflate,
  type BrotliDecompress,
  type Gunzip,
  type Inflate,
} from "node:zlib";

import {
  JD_MAX_COMPRESSED_BYTES,
  JD_MAX_DECOMPRESSED_BYTES,
} from "./constants.ts";
import {
  isSafeJdExtractionFailure,
  SafeJdExtractionFailure,
  type JdHttpResponse,
} from "./internal-types.ts";

type BodyMeasurements = {
  compressedBytes: number;
  decodedBytes: number;
};

type Decoder = BrotliDecompress | Gunzip | Inflate;

function decoderFor(contentEncoding: string | undefined): Decoder | undefined {
  const normalized = contentEncoding?.trim().toLowerCase();
  switch (normalized) {
    case undefined:
    case "":
    case "identity":
      return undefined;
    case "br":
      return createBrotliDecompress();
    case "deflate":
      return createInflate();
    case "gzip":
    case "x-gzip":
      return createGunzip();
    default:
      throw new SafeJdExtractionFailure("unsupported_mime");
  }
}

function declaredLength(
  headers: JdHttpResponse["headers"],
): number | undefined {
  const value = headers["content-length"];
  if (value === undefined || !/^\d+$/u.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

async function* enforceCompressedLimit(
  body: AsyncIterable<Uint8Array>,
  signal: AbortSignal,
  measurements: BodyMeasurements,
): AsyncGenerator<Uint8Array> {
  for await (const chunk of body) {
    if (signal.aborted) throw new SafeJdExtractionFailure("timeout");
    measurements.compressedBytes += chunk.byteLength;
    if (measurements.compressedBytes > JD_MAX_COMPRESSED_BYTES) {
      throw new SafeJdExtractionFailure("too_large");
    }
    yield chunk;
  }
}

export async function readResponseBody(
  response: JdHttpResponse,
  signal: AbortSignal,
  measurements: BodyMeasurements,
): Promise<string> {
  if (signal.aborted) {
    response.close();
    throw new SafeJdExtractionFailure("timeout");
  }

  const contentLength = declaredLength(response.headers);
  if (contentLength !== undefined && contentLength > JD_MAX_COMPRESSED_BYTES) {
    measurements.compressedBytes = contentLength;
    response.close();
    throw new SafeJdExtractionFailure("too_large");
  }

  const closeOnAbort = (): void => response.close();
  signal.addEventListener("abort", closeOnAbort, { once: true });
  const compressedStream = Readable.from(
    enforceCompressedLimit(response.body, signal, measurements),
  );
  let decoder: Decoder | undefined;

  try {
    decoder = decoderFor(response.headers["content-encoding"]);
    const decodedStream =
      decoder === undefined ? compressedStream : compressedStream.pipe(decoder);
    const chunks: Uint8Array[] = [];

    for await (const chunk of decodedStream) {
      if (signal.aborted) throw new SafeJdExtractionFailure("timeout");
      if (!(chunk instanceof Uint8Array)) {
        throw new SafeJdExtractionFailure("extraction_failed");
      }
      measurements.decodedBytes += chunk.byteLength;
      if (measurements.decodedBytes > JD_MAX_DECOMPRESSED_BYTES) {
        throw new SafeJdExtractionFailure("too_large");
      }
      chunks.push(chunk);
    }

    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks),
      );
    } catch {
      throw new SafeJdExtractionFailure("extraction_failed");
    }
  } catch (error) {
    if (isSafeJdExtractionFailure(error)) throw error;
    throw new SafeJdExtractionFailure("extraction_failed");
  } finally {
    signal.removeEventListener("abort", closeOnAbort);
    decoder?.destroy();
    compressedStream.destroy();
    response.close();
  }
}

export type { BodyMeasurements };
