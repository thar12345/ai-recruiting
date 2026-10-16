export const companyLogoMaximumBytes = 262_144;

export const companyLogoMediaTypes = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

export type CompanyLogoMediaType = (typeof companyLogoMediaTypes)[number];

export type CompanyLogoParseErrorCode = "empty" | "too_large" | "unsupported";

export type ParsedCompanyLogo = Readonly<{
  bytes: Uint8Array;
  mediaType: CompanyLogoMediaType;
}>;

export type CompanyLogoParseResult =
  | Readonly<{ ok: true; value: ParsedCompanyLogo }>
  | Readonly<{
      error: Readonly<{ code: CompanyLogoParseErrorCode }>;
      ok: false;
    }>;

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const jpegSignature = [0xff, 0xd8, 0xff];
const riffSignature = [0x52, 0x49, 0x46, 0x46];
const webpSignature = [0x57, 0x45, 0x42, 0x50];

function startsWith(
  bytes: Uint8Array,
  signature: readonly number[],
  offset = 0,
): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function failure(code: CompanyLogoParseErrorCode): CompanyLogoParseResult {
  return Object.freeze({ error: Object.freeze({ code }), ok: false as const });
}

/**
 * The media type comes from the file signature, never from the browser's
 * claimed type or name: a renamed SVG or HTML file must not be served back as
 * an image. Vector formats are refused because they can carry script.
 */
export function sniffCompanyLogoMediaType(
  bytes: Uint8Array,
): CompanyLogoMediaType | null {
  if (startsWith(bytes, pngSignature)) return "image/png";
  if (startsWith(bytes, jpegSignature)) return "image/jpeg";
  if (startsWith(bytes, riffSignature) && startsWith(bytes, webpSignature, 8)) {
    return "image/webp";
  }
  return null;
}

export function isCompanyLogoMediaType(
  value: unknown,
): value is CompanyLogoMediaType {
  return (
    typeof value === "string" &&
    (companyLogoMediaTypes as readonly string[]).includes(value)
  );
}

export function parseCompanyLogo(bytes: Uint8Array): CompanyLogoParseResult {
  if (bytes.byteLength === 0) return failure("empty");
  if (bytes.byteLength > companyLogoMaximumBytes) return failure("too_large");
  const mediaType = sniffCompanyLogoMediaType(bytes);
  if (mediaType === null) return failure("unsupported");
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({ bytes, mediaType }),
  });
}
