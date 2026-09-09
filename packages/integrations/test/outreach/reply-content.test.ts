import { describe, expect, it } from "vitest";

import { normalizeReplyContent } from "../../src/outreach/reply-content.ts";

describe("reply content normalization", () => {
  it("prefers provider plain text", () => {
    expect(
      normalizeReplyContent("  Hello\r\nthere  ", "<p>ignored</p>"),
    ).toEqual({ bodyText: "Hello\nthere", contentUnavailable: false });
  });

  it("extracts HTML-only replies without scripts or markup", () => {
    expect(
      normalizeReplyContent(
        null,
        "<p>Hello &amp; welcome</p><script>secret()</script><div>Next</div>",
      ),
    ).toEqual({ bodyText: "Hello & welcome\nNext", contentUnavailable: false });
  });

  it("marks a reply unavailable when neither representation has text", () => {
    expect(normalizeReplyContent(" ", "<img src=x><style>x{}</style>")).toEqual(
      { bodyText: "", contentUnavailable: true },
    );
  });
});
