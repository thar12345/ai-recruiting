import { describe, expect, it } from "vitest";

import { companyLogoUrl } from "./company-logo-url";

describe("companyLogoUrl", () => {
  it("builds a favicon service URL from a lower-cased domain", () => {
    expect(companyLogoUrl("Acme.Example")).toBe(
      "https://www.google.com/s2/favicons?domain=acme.example&sz=64",
    );
    expect(companyLogoUrl("  rippling.com ")).toBe(
      "https://www.google.com/s2/favicons?domain=rippling.com&sz=64",
    );
  });

  it("encodes an internationalised domain in its ASCII form", () => {
    expect(companyLogoUrl("xn--bcher-kva.example")).toBe(
      "https://www.google.com/s2/favicons?domain=xn--bcher-kva.example&sz=64",
    );
  });

  it.each([
    null,
    "",
    "   ",
    "https://unsafe.example/path",
    "unsafe.example/path",
    "localhost",
    "intranet",
    "1.2.3.4",
    "a.example&sz=1",
    "user@unsafe.example",
  ])("has no source for %j", (domain) => {
    expect(companyLogoUrl(domain)).toBeNull();
  });
});
