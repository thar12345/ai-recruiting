import { describe, expect, it } from "vitest";

import { calendlyLinkOwnership } from "../src/booking-sync/calendly-link-ownership.ts";

const own = "https://calendly.com/jane-doe";

describe("calendlyLinkOwnership", () => {
  it.each([
    "https://calendly.com/jane-doe",
    "https://calendly.com/jane-doe/",
    "https://calendly.com/jane-doe/30min",
    "https://calendly.com/jane-doe/30min/",
    "https://www.calendly.com/jane-doe/30min",
    "https://CALENDLY.com/Jane-Doe/30min",
    "http://calendly.com/jane-doe/30min",
    "calendly.com/jane-doe/30min",
    "https://calendly.com/jane-doe/30min?month=2026-12#top",
    "https://calendly.com//jane-doe//30min",
  ])("owns %s", (link) => {
    expect(calendlyLinkOwnership(link, own)).toBe("owned");
  });

  it.each([
    "https://calendly.com/jane-doe-team/30min",
    "https://calendly.com/jane/30min",
    "https://calendly.com/d/abc-123/30min",
    "https://calendly.com/acme-recruiting/round-robin",
    "https://calendly.com/",
    "https://calendly.com/30min/jane-doe",
  ])("does not own %s", (link) => {
    expect(calendlyLinkOwnership(link, own)).toBe("not_owned");
  });

  it("accepts a scheduling URL with www, a trailing slash or a different case", () => {
    expect(
      calendlyLinkOwnership(
        "https://calendly.com/jane-doe/30min",
        "https://www.calendly.com/Jane-Doe/",
      ),
    ).toBe("owned");
  });

  it.each([
    "https://cal.com/jane-doe/30min",
    "https://calendly.com.evil.example/jane-doe/30min",
    "https://evilcalendly.com/jane-doe/30min",
    "https://jane.calendly.com/jane-doe/30min",
    "https://calendly.com:8443/jane-doe/30min",
    "ftp://calendly.com/jane-doe/30min",
    "mailto:jane-doe@calendly.com",
    "",
    "not a url at all",
  ])("is unknown for a link not on calendly.com: %j", (link) => {
    expect(calendlyLinkOwnership(link, own)).toBe("unknown");
  });

  it.each([null, "", "https://calendly.com/", "https://example.test/jane-doe"])(
    "is unknown without a usable scheduling URL: %j",
    (schedulingUrl) => {
      expect(
        calendlyLinkOwnership(
          "https://calendly.com/jane-doe/30min",
          schedulingUrl,
        ),
      ).toBe("unknown");
    },
  );
});
