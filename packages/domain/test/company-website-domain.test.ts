import { describe, expect, it } from "vitest";

import {
  isEmployerIdentityDomain,
  normalizeCompanyWebsiteDomain,
} from "../src/index.js";

describe("Company website domain normalization", () => {
  it.each([
    ["http://ramp.com", "ramp.com"],
    ["https://www.paribus.co", "paribus.co"],
    ["http://www.oliverwyman.com", "oliverwyman.com"],
    ["http://harvard.edu", "harvard.edu"],
    ["ramp.com/careers", "ramp.com"],
    ["HTTPS://WWW.Ramp.COM/", "ramp.com"],
    ["  https://ramp.com:8443/about?x=1#team  ", "ramp.com"],
    ["https://ramp.com.", "ramp.com"],
    ["https://bücher.example", "xn--bcher-kva.example"],
  ])("reduces %j to %j", (website, domain) => {
    expect(normalizeCompanyWebsiteDomain(website)).toBe(domain);
  });

  it.each([
    null,
    undefined,
    42,
    "",
    "  ",
    "ftp://x.com",
    "http://1.2.3.4",
    "http://[::1]",
    "http://user:pw@x.com",
    "http://localhost",
    "http://a.localhost",
    "http://intranet",
    "www.",
    "https://www.www.ramp.com",
    "https://ramp_co.com",
    "http://",
    `https://ramp.com/${"a".repeat(2_048)}`,
  ])("reads %j as unknown", (website) => {
    expect(normalizeCompanyWebsiteDomain(website)).toBeNull();
  });

  it("keeps reserved example domains, which synthetic fixtures use", () => {
    expect(normalizeCompanyWebsiteDomain("http://www.initech.example")).toBe(
      "initech.example",
    );
  });

  it("is idempotent on its own output", () => {
    for (const website of [
      "http://ramp.com",
      "https://www.paribus.co",
      "HTTPS://WWW.Ramp.COM/",
      "https://bücher.example",
    ]) {
      const domain = normalizeCompanyWebsiteDomain(website);
      expect(domain).not.toBeNull();
      expect(normalizeCompanyWebsiteDomain(domain)).toBe(domain);
    }
  });
});

describe("Employer identity domains", () => {
  it.each([
    "goo.gle",
    "bit.ly",
    "linktr.ee",
    "gtnr.it",
    "r-7.co",
    "careers.linkedin.com",
    "t.co",
    "tinyurl.com",
    "lnkd.in",
    "ow.ly",
    "buff.ly",
    "rebrand.ly",
    "go.bit.ly",
    "app.goo.gle",
    "CAREERS.LINKEDIN.COM",
  ])("refuses %j, a shortener or job board", (domain) => {
    expect(isEmployerIdentityDomain(domain)).toBe(false);
  });

  it.each([
    "ramp.com",
    "linkedin.com",
    "google.com",
    "jobs.linkedin.com",
    "bit.ly.example",
    "orbit.ly",
    "not-t.co",
    "initech.example",
  ])("keeps %j", (domain) => {
    expect(isEmployerIdentityDomain(domain)).toBe(true);
  });

  it("leaves the website normalizer unchanged for the same hosts", () => {
    expect(normalizeCompanyWebsiteDomain("https://bit.ly/abc")).toBe("bit.ly");
    expect(normalizeCompanyWebsiteDomain("careers.linkedin.com")).toBe(
      "careers.linkedin.com",
    );
  });
});
