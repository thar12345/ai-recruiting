import { describe, expect, it } from "vitest";
import {
  composeFormattedTranscriptMessages,
  composeMailClientTranscriptMessages,
  composeReadableTranscriptMessages,
} from "../../src/slack/compose/index.ts";

const input = (body: string) => ({
  candidate: "Synthetic Candidate",
  date: "Oct 26",
  lines: [{ author: "Synthetic Sender", at: "Oct 26", body }],
});
const bodies = (
  messages: ReturnType<typeof composeReadableTranscriptMessages>,
) =>
  messages.flatMap((message) =>
    message.blocks.flatMap((block) =>
      block.type === "rich_text"
        ? block.elements.flatMap((section) =>
            section.elements.map((text) => text.text),
          )
        : [],
    ),
  );
const paragraphs = (body: string) =>
  bodies(composeReadableTranscriptMessages(input(body))).join("");
const mail = (body: string) =>
  bodies(composeMailClientTranscriptMessages(input(body))).join("");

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
  it("retains compact bullets and signatures without adding paragraph gaps or interpreting markup", () => {
    const body = "\nHighlights:\n• First\n• Second\n\nSender\nFounder";
    const messages = composeReadableTranscriptMessages(input(body));
    expect(bodies(messages)).toEqual([body]);
    expect(messages[0]!.blocks).toHaveLength(4);
    const literal = "Hello <!channel>, *literal*.\n<@U0MENTION>";
    expect(
      composeReadableTranscriptMessages(input(literal))[0]!.blocks[3],
    ).toEqual({
      type: "rich_text",
      elements: [
        {
          type: "rich_text_section",
          elements: [{ type: "text", text: literal }],
        },
      ],
    });
  });
  it("splits long emails at word boundaries without losing content or exceeding Slack limits", () => {
    const body = "A readable sentence with 🧑🏽‍💻 Unicode. ".repeat(350);
    const messages = composeReadableTranscriptMessages(input(body));
    const parts = bodies(messages);
    expect(parts.join("")).toBe(body);
    expect(parts.every((part) => part.length <= 2400)).toBe(true);
    expect(parts.slice(0, -1).every((part) => /\s$/u.test(part))).toBe(true);
    for (const message of messages) {
      expect(message.text.length).toBeLessThanOrEqual(4000);
      expect(message.blocks.length).toBeLessThanOrEqual(50);
      for (const block of message.blocks)
        if (block.type === "section")
          expect(block.text.text.length).toBeLessThanOrEqual(3000);
    }
  });
  describe("version 4 with provider-shaped bodies", () => {
    const outbound = [
      '<!DOCTYPE html><html><head><meta charset="utf-8">',
      "<title>Quick question about the Platform role</title>",
      "<style>p { margin: 0 }</style></head><body>",
      "<div>Hi Synthetic,</div>\n<div><br></div>",
      "<div>I lead hiring at Example Labs. We are building:</div>",
      "<ul>\n  <li>a <b>data platform</b> for clinics</li>\n  <li><div>an open API</div></li>\n</ul>",
      '<div>See <a href="https://example.invalid/jobs/42?ref=mail">the role</a>',
      ' or <a href="https://example.invalid/">https://example.invalid/</a>.</div>',
      "<div>&nbsp;</div>",
      "<div>Best,</div><div>Sam Synthetic</div><div>Founder, Example Labs</div>",
      '<div><a href="mailto:sam@example.invalid">sam@example.invalid</a> | +1 555 0100</div>',
      "</body></html>",
    ].join("");
    const followUp =
      "<html><head><title>Follow up</title></head><body><p>Hi Synthetic,</p>" +
      "<p>Following up on my note.<br>Happy to share more.</p>" +
      "<p>Thanks,<br>Sam</p></body></html>";
    const gmailReply =
      '<div dir="ltr"><div>Thanks Sam, this sounds interesting.</div><div>I am free Thursday.</div></div><br>' +
      '<div class="gmail_quote"><div dir="ltr" class="gmail_attr">On Mon, Oct 26, 2026 at 9:00 AM Sam Synthetic &lt;' +
      '<a href="mailto:sam@example.invalid">sam@example.invalid</a>&gt; wrote:<br></div>' +
      '<blockquote class="gmail_quote" style="margin:0 0 0 .8ex"><div>Hi Synthetic,</div>' +
      "<div>I lead hiring at Example Labs.</div></blockquote></div>";
    const blockquoteReply =
      "<html><body><p>Yes, let's talk.</p><p>Synthetic Candidate</p>" +
      "<blockquote><p>Hi Synthetic,</p><p>Following up.</p></blockquote></body></html>";
    const wroteReply =
      "<html><body><p>Yes, let's talk.</p><p>Synthetic Candidate</p>" +
      "<p>On Tue, Oct 27, 2026, Sam Synthetic wrote:</p>" +
      "<p>&gt; Hi Synthetic,<br>&gt; Following up.</p></body></html>";

    it("keeps paragraphs, single line breaks, bullets and a compact signature", () => {
      expect(mail(outbound)).toBe(
        [
          "Hi Synthetic,",
          "",
          "I lead hiring at Example Labs. We are building:",
          "",
          "• a data platform for clinics",
          "• an open API",
          "",
          "See the role (https://example.invalid/jobs/42?ref=mail) or https://example.invalid/.",
          "",
          "Best,",
          "Sam Synthetic",
          "Founder, Example Labs",
          "sam@example.invalid | +1 555 0100",
        ].join("\n"),
      );
      expect(mail(followUp)).toBe(
        "Hi Synthetic,\n\nFollowing up on my note.\nHappy to share more.\n\nThanks,\nSam",
      );
    });

    it("omits quoted history in blockquote and attribution forms", () => {
      expect(mail(gmailReply)).toBe(
        "Thanks Sam, this sounds interesting.\nI am free Thursday.",
      );
      expect(mail(blockquoteReply)).toBe(
        "Yes, let's talk.\n\nSynthetic Candidate",
      );
      expect(mail(wroteReply)).toBe("Yes, let's talk.\n\nSynthetic Candidate");
    });

    it("leaves version 3 output as already deployed runtimes render it", () => {
      expect(paragraphs(outbound)).toContain(
        "Best,\n\nSam Synthetic\n\nFounder, Example Labs",
      );
      for (const body of [
        '<p>Hi,</p><p>Build &amp; ship.<br>Read <a href="https://example.invalid/role">the role</a>.</p><script>untrusted()</script>',
        "Happy to chat tomorrow.\n\nOn Mon, Oct 26, Sender <sender@example.invalid>\nwrote:\n\n> Earlier outreach.",
        "Hello <!channel>, *literal*.\n\n> What time?\nTomorrow works.",
        "<h2>Details</h2>",
        "<p>Yes, interested.</p><blockquote><p>Earlier email</p></blockquote>",
        "> The only content",
        "",
        '<p><a href="javascript:alert(1)">Read this</a></p>',
        "<script>untrusted()</script>",
        "No thanks. > On Mon, Oct 26, 2026 Sender <sender@example.invalid> wrote: > Earlier outreach",
      ])
        expect(mail(body)).toBe(paragraphs(body));
    });

    it("keeps the spaces just inside a link and separates table cells", () => {
      expect(
        mail(
          '<p>Visit<a href="https://x.example.invalid/"> our site</a> today</p>',
        ),
      ).toBe("Visit our site (https://x.example.invalid/) today");
      expect(
        mail(
          '<p>Go to<a href="https://x.example.invalid/"> https://x.example.invalid/</a></p>',
        ),
      ).toBe("Go to https://x.example.invalid/");
      expect(
        mail(
          "<table><tr><td>Sam Synthetic</td><td>Founder</td></tr><tr><td>Example Labs</td></tr></table>",
        ),
      ).toBe("Sam Synthetic Founder\nExample Labs");
    });

    it("renders a body of many short lines without losing any", () => {
      const body = Array.from(
        { length: 20_000 },
        (_, index) => `<div>Line ${index} </div>`,
      ).join("");
      const text = mail(body);
      expect(text.split("\n")).toHaveLength(20_000);
      expect(text.startsWith("Line 0\nLine 1\n")).toBe(true);
      expect(text.endsWith("Line 19999")).toBe(true);
    });

    it("splits a long thread within Slack limits with no markup or missing-content notice", () => {
      const sent = [
        outbound,
        followUp,
        gmailReply,
        blockquoteReply,
        wroteReply,
      ];
      const lines = Array.from({ length: 60 }, (_, index) => ({
        author: index % 2 === 0 ? "Sam Synthetic" : "Synthetic Candidate",
        at: "Oct 26",
        body:
          index % 7 === 6
            ? `<p>${"A long paragraph of synthetic outreach text. ".repeat(120)}</p>`
            : sent[index % sent.length]!,
      }));
      const messages = composeMailClientTranscriptMessages({
        candidate: "Synthetic Candidate",
        date: "Oct 26",
        lines,
      });
      expect(messages.length).toBeGreaterThan(1);
      const texts = bodies(messages);
      for (const text of texts) {
        expect(text.length).toBeLessThanOrEqual(2400);
        expect(text).not.toMatch(/<\/?[a-z][^>]*>|&nbsp;|&amp;|&gt;/iu);
        expect(text).not.toContain("Email content is unavailable");
        expect(text).not.toMatch(/^> /mu);
      }
      for (const message of messages) {
        expect(message.blocks.length).toBeLessThanOrEqual(50);
        expect(message.text.length).toBeLessThanOrEqual(4000);
        for (const block of message.blocks) {
          if (block.type === "section")
            expect(block.text.text.length).toBeLessThanOrEqual(3000);
          if (block.type === "context")
            for (const element of block.elements)
              if (element.type === "mrkdwn")
                expect(element.text.length).toBeLessThanOrEqual(2000);
          if (block.type === "rich_text")
            expect(block.elements).toHaveLength(1);
        }
      }
    });
  });
});
