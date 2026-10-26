import { describe, expect, it } from "vitest";
import {
  composeFormattedTranscriptMessages,
  composeReadableTranscriptMessages,
} from "../../src/slack/compose/index.ts";

const input = (body: string) => ({
  candidate: "Synthetic Candidate",
  date: "Oct 26",
  lines: [{ author: "Synthetic Sender", at: "Oct 26", body }],
});
const paragraphs = (body: string) =>
  composeReadableTranscriptMessages(input(body))
    .flatMap((message) =>
      message.blocks.flatMap((block) =>
        block.type === "section" && block.text.type === "plain_text"
          ? [block.text.text]
          : [],
      ),
    )
    .join("");

describe("readable Slack email transcripts", () => {
  it("converts provider HTML into paragraphs and preserves useful link destinations", () => {
    const body =
      '<p>Hi,</p><p>Build &amp; ship.<br>Read <a href="https://example.invalid/role">the role</a>.</p><script>untrusted()</script>';
    expect(paragraphs(body)).toBe(
      "Hi,\n\nBuild & ship.\nRead the role (https://example.invalid/role).",
    );
    expect(composeFormattedTranscriptMessages(input(body))[0]!.text).toContain(
      "<p>Hi,</p>",
    );
  });
  it("omits the repeated quoted tail, including a wrapped sender attribution", () => {
    expect(
      paragraphs(
        "Happy to chat tomorrow.\n\nOn Mon, Oct 26, Sender <sender@example.invalid>\nwrote:\n\n> Earlier outreach.",
      ),
    ).toBe("Happy to chat tomorrow.");
  });
  it("keeps literal plain text and inline responses", () => {
    const body =
      "Hello <!channel>, *literal*.\n\n> What time?\nTomorrow works.";
    expect(paragraphs(body)).toBe(body);
    expect(
      paragraphs("Contact <a@example.invalid> or <p@example.invalid>."),
    ).toBe("Contact <a@example.invalid> or <p@example.invalid>.");
    expect(paragraphs("<h2>Details</h2>")).toBe("Details");
  });
  it("hides an HTML quoted tail without dropping quote-only messages", () => {
    expect(
      paragraphs(
        "<p>Yes, interested.</p><blockquote><p>Earlier email</p></blockquote>",
      ),
    ).toBe("Yes, interested.");
    expect(paragraphs("> The only content")).toBe("> The only content");
  });
  it("explains missing content and does not retain script or unsafe link markup", () => {
    expect(paragraphs("")).toBe("Email content is unavailable.");
    expect(
      paragraphs('<p><a href="javascript:alert(1)">Read this</a></p>'),
    ).toBe("Read this");
    expect(paragraphs("<script>untrusted()</script>")).toBe(
      "Email content is unavailable.",
    );
  });
  it("uses the shared policy for flattened quoted history", () => {
    expect(
      paragraphs(
        "No thanks. > On Mon, Oct 26, 2026 Sender <sender@example.invalid> wrote: > Earlier outreach",
      ),
    ).toBe("No thanks.");
  });
  it("keeps list items and signature lines separate in Slack's plain-text renderer", () => {
    const body = "\nHighlights:\n• First\n• Second\n\nSender\nFounder";
    const parts = composeReadableTranscriptMessages(input(body)).flatMap(
      (message) =>
        message.blocks.flatMap((block) =>
          block.type === "section" && block.text.type === "plain_text"
            ? [block.text.text]
            : [],
        ),
    );
    expect(parts.join("")).toBe(body);
    expect(parts.map((part) => part.trim())).toEqual([
      "Highlights:",
      "• First",
      "• Second",
      "Sender",
      "Founder",
    ]);
  });
  it("splits long emails at word boundaries without losing content or exceeding Slack limits", () => {
    const body = "A readable sentence with 🧑🏽‍💻 Unicode. ".repeat(350);
    const messages = composeReadableTranscriptMessages(input(body));
    const parts = messages.flatMap((message) =>
      message.blocks.flatMap((block) =>
        block.type === "section" && block.text.type === "plain_text"
          ? [block.text.text]
          : [],
      ),
    );
    expect(parts.join("")).toBe(body);
    expect(parts.slice(0, -1).every((part) => /\s$/u.test(part))).toBe(true);
    for (const message of messages) {
      expect(message.text.length).toBeLessThanOrEqual(4000);
      expect(message.blocks.length).toBeLessThanOrEqual(50);
      for (const block of message.blocks)
        if (block.type === "section")
          expect(block.text.text.length).toBeLessThanOrEqual(3000);
    }
  });
});
