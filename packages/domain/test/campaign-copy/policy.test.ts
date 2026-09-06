import { describe, expect, it } from "vitest";

import {
  allowedCampaignLinkSchemes,
  allowedCampaignTagNames,
  campaignLinkHrefForDomain,
  campaignVariableNames,
  campaignVariableRegistry,
  findUnregisteredCampaignVariables,
  isRawTextCampaignTag,
  isRegisteredCampaignVariable,
  matchCampaignVariableTokens,
  validateCampaignLinkHref,
} from "../../src/index.js";

describe("campaign copy policy", () => {
  it("allows exactly the five tags and the two link schemes", () => {
    expect(allowedCampaignTagNames).toStrictEqual(["a", "br", "li", "p", "ul"]);
    expect(allowedCampaignLinkSchemes).toStrictEqual(["https:", "mailto:"]);
  });

  it("registers exactly the five variables, each with its source", () => {
    expect(campaignVariableNames).toStrictEqual([
      "{first_name}",
      "{sender_first_name}",
      "{sender_title}",
      "{role_title}",
      "{company_name}",
    ]);
    expect(
      campaignVariableRegistry.map((variable) => variable.source),
    ).toStrictEqual([
      "candidate",
      "sending_mailbox",
      "sending_mailbox",
      "role",
      "company",
    ]);
  });

  it("treats the raw-text elements as content to remove rather than to keep", () => {
    expect(isRawTextCampaignTag("script")).toBe(true);
    expect(isRawTextCampaignTag("style")).toBe(true);
    expect(isRawTextCampaignTag("noscript")).toBe(true);
    expect(isRawTextCampaignTag("div")).toBe(false);
    expect(isRawTextCampaignTag("p")).toBe(false);
  });

  it("matches any braced token, not only plausible ones", () => {
    expect(
      matchCampaignVariableTokens("{first_name} {compnay_name} {} {a b}"),
    ).toStrictEqual(["{first_name}", "{compnay_name}", "{}", "{a b}"]);
    expect(isRegisteredCampaignVariable("{first_name}")).toBe(true);
    expect(isRegisteredCampaignVariable("{First_Name}")).toBe(false);
  });

  it("names each unregistered token once, in the order it appears", () => {
    expect(
      findUnregisteredCampaignVariables(
        "{company} then {first_name} then {company} then {hook}",
      ),
    ).toStrictEqual(["{company}", "{hook}"]);
  });

  it("leaves a lone brace alone, because it is not a token", () => {
    expect(
      findUnregisteredCampaignVariables("costs { 5 per seat"),
    ).toStrictEqual([]);
  });

  it("accepts https and mailto, and stores the authored form", () => {
    expect(
      validateCampaignLinkHref("  https://warp.com/careers  "),
    ).toStrictEqual({ href: "https://warp.com/careers", ok: true });
    expect(validateCampaignLinkHref("mailto:sarah@warp.com")).toStrictEqual({
      href: "mailto:sarah@warp.com",
      ok: true,
    });
  });

  it("does not normalise the stored href through the URL parser", () => {
    expect(validateCampaignLinkHref("https://warp.com")).toStrictEqual({
      href: "https://warp.com",
      ok: true,
    });
  });

  it.each([
    ["http://warp.com", "link_scheme_refused"],
    ["javascript:alert(1)", "link_scheme_refused"],
    ["data:text/plain,x", "link_scheme_refused"],
    ["ftp://warp.com", "link_scheme_refused"],
    ["/careers", "link_malformed"],
    ["warp.com", "link_malformed"],
    ["https://{company_name}.com", "link_contains_variable"],
    ["mailto:{first_name}@warp.com", "link_contains_variable"],
  ])("refuses %s as %s", (href, code) => {
    const result = validateCampaignLinkHref(href);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.code).toBe(code);
  });

  it("names the variable before the scheme, because that is the real fault", () => {
    const result = validateCampaignLinkHref("ftp://{company_name}.com");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.code).toBe("link_contains_variable");
  });
});

/**
 * `screens.md` SC9. The toolbar's Company-website insert composes its address
 * from a bare stored hostname, so the composition is the only place an insert
 * could produce a body the save command would then refuse.
 */
describe("composing a campaign link from a Company's domain", () => {
  it.each([
    ["warp.dev", "https://warp.dev"],
    ["  Warp.Dev  ", "https://warp.dev"],
    ["careers.warp.co.uk", "https://careers.warp.co.uk"],
    ["warp-labs.dev", "https://warp-labs.dev"],
  ])("composes %s as %s", (domain, href) => {
    expect(campaignLinkHrefForDomain(domain)).toBe(href);
  });

  // `https://https://warp.dev` is a URL whose host is `https`, so a value that
  // already carries a scheme has to be refused before one is added rather than
  // after: the composed address would otherwise satisfy the link policy and
  // link somewhere nobody chose.
  it.each([
    ["", "empty"],
    ["   ", "blank"],
    ["https://warp.dev", "already carrying a scheme"],
    ["warp.dev/careers", "carrying a path"],
    ["warp.dev:443", "carrying a port"],
    ["warp", "a single label"],
    ["{company_name}.com", "a variable"],
    ["-warp.dev", "a leading hyphen"],
    ["warp .dev", "an inner space"],
    [`${"a".repeat(250)}.dev`, "longer than DNS allows"],
  ])("refuses %s, which is %s", (domain) => {
    expect(campaignLinkHrefForDomain(domain)).toBeNull();
  });

  // The property the acceptance criterion turns on: whatever this composes,
  // the link check the sanitiser runs accepts, so an inserted address can
  // never come back as a refusal against copy a CPL did not type.
  it("composes only addresses the link policy accepts", () => {
    const composed = [
      "warp.dev",
      "careers.warp.co.uk",
      "warp-labs.dev",
      "a.b.c.d.example",
    ].map((domain) => campaignLinkHrefForDomain(domain));

    for (const href of composed) {
      expect(href).not.toBeNull();
      expect(validateCampaignLinkHref(href ?? "")).toStrictEqual({
        href,
        ok: true,
      });
    }
  });
});
