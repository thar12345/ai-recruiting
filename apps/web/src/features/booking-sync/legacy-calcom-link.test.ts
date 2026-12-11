// @vitest-environment node
import { describe, expect, it } from "vitest";

import { redirectLegacyCalcomLink } from "./legacy-calcom-link";

const token = "Ab-".repeat(14) + "A";

describe("the cal.com link path an earlier build sent", () => {
  it("sends an existing link to the calendar page without caching or referrer", () => {
    const response = redirectLegacyCalcomLink(token);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`/connect/calendar/${token}`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it.each(["x".repeat(42), "x".repeat(44), `${"x".repeat(42)}!`, "callback"])(
    "redirects nowhere for %s",
    (value) => {
      const response = redirectLegacyCalcomLink(value);
      expect(response.status).toBe(404);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    },
  );
});
