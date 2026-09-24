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
    ).toEqual({
      bodyText: "Hello & welcome\n\nNext",
      contentUnavailable: false,
    });
  });

  it("preserves every plain-text blank line and the single-line closing", () => {
    expect(
      normalizeReplyContent(
        "Hi Sarah,\r\n\r\nYes, I am interested.\r\n\r\nThanks,\r\nAlex",
        null,
      ),
    ).toEqual({
      bodyText: "Hi Sarah,\n\nYes, I am interested.\n\nThanks,\nAlex",
      contentUnavailable: false,
    });
  });

  it("keeps Gmail div/br blank lines without adding gaps around nested containers", () => {
    expect(
      normalizeReplyContent(
        null,
        "<div><div>Hi Sarah,</div><div><br></div><div>Yes, I am interested.</div><div><br></div><div>Thanks,</div><div>Alex</div></div>",
      ),
    ).toEqual({
      bodyText: "Hi Sarah,\n\nYes, I am interested.\n\nThanks,\nAlex",
      contentUnavailable: false,
    });
  });

  it("keeps paragraph spacing and explicit repeated breaks", () => {
    expect(
      normalizeReplyContent(
        null,
        "<p>First<br>line</p><p>Second<br><br><br>last</p>",
      ),
    ).toEqual({
      bodyText: "First\nline\n\nSecond\n\n\nlast",
      contentUnavailable: false,
    });
  });

  it("marks a reply unavailable when neither representation has text", () => {
    expect(normalizeReplyContent(" ", "<img src=x><style>x{}</style>")).toEqual(
      { bodyText: "", contentUnavailable: true },
    );
  });
});
