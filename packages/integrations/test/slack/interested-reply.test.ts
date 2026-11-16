import type { InterestedReplyAlertContent } from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  composeInterestedReplyAlert,
  interestedReplyAlertCopy,
  interestedReplyAlertReplyLimit,
} from "../../src/slack/compose/index.ts";

const triageUrl =
  "https://app.example.test/triage?thread=44444444-4444-4444-8444-444444444444";

const content = (
  overrides: Partial<InterestedReplyAlertContent> = {},
): InterestedReplyAlertContent => ({
  conversationId: "44444444-4444-4444-8444-444444444444",
  candidateName: "Synthetic Candidate",
  linkedinUrl: "https://linkedin.com/in/synthetic-candidate",
  companyName: "Synthetic Company",
  roleTitle: "Synthetic Role",
  step: { position: 2, count: 3 },
  replyBody: "Yes, I would love to talk next week.",
  ...overrides,
});

type Block = ReturnType<typeof composeInterestedReplyAlert>["blocks"][number];

function markup(blocks: readonly Block[]): string {
  return blocks
    .flatMap((block) => {
      if (block.type === "section") return [block.text.text];
      if (block.type === "context")
        return block.elements.flatMap((element) =>
          element.type === "mrkdwn" ? [element.text] : [],
        );
      return [];
    })
    .join("\n");
}

function literal(blocks: readonly Block[]): string[] {
  return blocks.flatMap((block) =>
    block.type === "rich_text"
      ? block.elements.flatMap((part) => part.elements.map((text) => text.text))
      : [],
  );
}

describe("composeInterestedReplyAlert", () => {
  it("shows who, where, which step and the reply, with a link to the Triage thread", () => {
    const message = composeInterestedReplyAlert(content(), triageUrl);
    const text = markup(message.blocks);
    expect(text).toContain(`<${triageUrl}|Open in Triage>`);
    expect(text).toContain("*Synthetic Candidate*");
    expect(text).toContain(
      "<https://linkedin.com/in/synthetic-candidate|LinkedIn>",
    );
    expect(text).toContain(
      "Synthetic Company · Synthetic Role · Replied to Step 2 of 3",
    );
    expect(literal(message.blocks)).toEqual([
      "Yes, I would love to talk next week.",
    ]);
    expect(message.text).toBe(
      "Interested reply from Synthetic Candidate · Synthetic Role at Synthetic Company",
    );
  });

  it("says plainly when the step, LinkedIn or reply text is not known", () => {
    const message = composeInterestedReplyAlert(
      content({ step: null, linkedinUrl: null, replyBody: null }),
      triageUrl,
    );
    const text = markup(message.blocks);
    expect(text).toContain(interestedReplyAlertCopy.stepUnattributed);
    expect(text).not.toMatch(/Step \d/u);
    expect(text).toContain(interestedReplyAlertCopy.noLinkedin);
    expect(text).toContain(interestedReplyAlertCopy.replyUnavailable);
    expect(literal(message.blocks)).toEqual([]);
  });

  it("names nothing it does not have", () => {
    const message = composeInterestedReplyAlert(
      content({ candidateName: null, companyName: null, roleTitle: null }),
      triageUrl,
    );
    const text = markup(message.blocks);
    expect(text).toContain(`*${interestedReplyAlertCopy.nameUnavailable}*`);
    expect(text).toContain(interestedReplyAlertCopy.companyUnavailable);
    expect(text).toContain(interestedReplyAlertCopy.roleUnavailable);
  });

  it("keeps hostile reply text inert: no mentions, links or markup", () => {
    const hostile =
      "<!channel> <!here> <@U0SOMEONE> <https://evil.example|click> *bold* _it_ `code` &amp; https://evil.example";
    const message = composeInterestedReplyAlert(
      content({ replyBody: hostile }),
      triageUrl,
    );
    expect(literal(message.blocks)).toEqual([hostile]);
    const text = markup(message.blocks);
    expect(text).not.toContain("<!channel>");
    expect(text).not.toContain("evil.example");
    expect(JSON.stringify(message.blocks)).not.toContain('"type":"link"');
    expect(JSON.stringify(message.blocks)).not.toContain('"type":"user"');
  });

  it("escapes hostile names, Company and Role in markup and the notification text", () => {
    const message = composeInterestedReplyAlert(
      content({
        candidateName: "<!channel> Eve",
        companyName: "<https://evil.example|Acme>",
        roleTitle: "Role & <@U0SOMEONE>",
      }),
      triageUrl,
    );
    const all = `${markup(message.blocks)}\n${message.text}`;
    expect(all).not.toMatch(/<!channel>|<@U0SOMEONE>|<https:\/\/evil/u);
    expect(all).toContain("&lt;!channel&gt; Eve");
    expect(all).toContain("Role &amp; &lt;@U0SOMEONE&gt;");
  });

  it("cannot let a LinkedIn address close its link early", () => {
    const message = composeInterestedReplyAlert(
      content({ linkedinUrl: "https://linkedin.com/in/a|b>c" }),
      triageUrl,
    );
    expect(markup(message.blocks)).toContain(
      "<https://linkedin.com/in/a%7Cb%3Ec|LinkedIn>",
    );
  });

  it("shows only the new reply, not the quoted history", () => {
    const message = composeInterestedReplyAlert(
      content({
        replyBody:
          "Sounds great, let's talk.\n\nOn Mon, Oct 26, 2026 at 9:00 AM Sender <sender@example.test> wrote:\n> Would you be open to a chat?",
      }),
      triageUrl,
    );
    expect(literal(message.blocks)).toEqual(["Sounds great, let's talk."]);
  });

  it("lays out an HTML reply as a mail client does, one line per div", () => {
    const message = composeInterestedReplyAlert(
      content({
        replyBody:
          "<div>Sounds great.</div><div>Tuesday works.</div><div><br></div><div>Best,</div><div>Synthetic</div>",
      }),
      triageUrl,
    );
    expect(literal(message.blocks)).toEqual([
      "Sounds great.\nTuesday works.\n\nBest,\nSynthetic",
    ]);
  });

  it("shortens a long reply with a clear marker inside Slack's limits", () => {
    const long = `${"word ".repeat(1500)}end`;
    const message = composeInterestedReplyAlert(
      content({ replyBody: long }),
      triageUrl,
    );
    const [shown] = literal(message.blocks);
    expect(shown).toBeDefined();
    expect(shown?.endsWith(interestedReplyAlertCopy.truncated)).toBe(true);
    expect([...(shown ?? "")].length).toBeLessThanOrEqual(
      interestedReplyAlertReplyLimit +
        interestedReplyAlertCopy.truncated.length +
        2,
    );
    expect(shown).not.toContain("end");
    for (const value of markup(message.blocks).split("\n"))
      expect(value.length).toBeLessThan(3000);
  });

  it("does not split a surrogate pair when shortening", () => {
    const long = "🙂".repeat(interestedReplyAlertReplyLimit + 10);
    const [shown] = literal(
      composeInterestedReplyAlert(content({ replyBody: long }), triageUrl)
        .blocks,
    );
    expect(shown).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
  });

  it("leaves a short reply whole", () => {
    const [shown] = literal(
      composeInterestedReplyAlert(content({ replyBody: "Yes." }), triageUrl)
        .blocks,
    );
    expect(shown).toBe("Yes.");
  });
});
