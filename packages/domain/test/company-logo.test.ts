import { describe, expect, it } from "vitest";

import {
  companyLogoMaximumBytes,
  isCompanyLogoMediaType,
  parseCompanyLogo,
} from "../src/index.js";

const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
]);
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const webp = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56,
]);

function padded(prefix: Uint8Array, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(prefix);
  return bytes;
}

describe("Company logo parsing", () => {
  it.each([
    ["image/png", png],
    ["image/jpeg", jpeg],
    ["image/webp", webp],
  ] as const)("accepts %s by its signature", (mediaType, bytes) => {
    expect(parseCompanyLogo(bytes)).toEqual({
      ok: true,
      value: { bytes, mediaType },
    });
  });

  it.each([
    [
      "SVG",
      new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    ],
    ["HTML", new TextEncoder().encode("<!doctype html><script></script>")],
    ["GIF", new TextEncoder().encode("GIF89a")],
    [
      "RIFF that is not WebP",
      Uint8Array.from([
        0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20,
      ]),
    ],
    ["a truncated PNG signature", png.slice(0, 7)],
  ])("refuses %s", (_label, bytes) => {
    expect(parseCompanyLogo(bytes)).toEqual({
      error: { code: "unsupported" },
      ok: false,
    });
  });

  it("refuses an empty file", () => {
    expect(parseCompanyLogo(new Uint8Array())).toEqual({
      error: { code: "empty" },
      ok: false,
    });
  });

  it("accepts the size cap and refuses one byte more", () => {
    expect(parseCompanyLogo(padded(png, companyLogoMaximumBytes)).ok).toBe(
      true,
    );
    expect(parseCompanyLogo(padded(png, companyLogoMaximumBytes + 1))).toEqual({
      error: { code: "too_large" },
      ok: false,
    });
  });

  it("recognizes only the supported media types", () => {
    expect(isCompanyLogoMediaType("image/webp")).toBe(true);
    expect(isCompanyLogoMediaType("image/svg+xml")).toBe(false);
    expect(isCompanyLogoMediaType(null)).toBe(false);
  });
});
