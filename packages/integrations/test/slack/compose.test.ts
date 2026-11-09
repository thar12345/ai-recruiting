import { describe, expect, it } from "vitest";

import {
  composeAlreadyDecidedReply,
  composeApproveView,
  composeCouldNotRecordReply,
  composeDecidedCard,
  composeDecisionThreadLine,
  composePassReasonOptions,
  composePassView,
  composeProvenaMemberRefusedReply,
  composeSubmissionCard,
  composeMailClientTranscriptMessages,
  composeReadableTranscriptMessages,
  composeSubmissionTranscript,
  composeTranscriptMessages,
  composeFormattedTranscriptMessages,
  composeWithdrawnCard,
  composeWithdrawnReply,
  composeWithdrawnThreadLine,
  slackSubmissionDate,
} from "../../src/slack/compose/index.ts";

const card = {
  roleTitle: "Head of Design",
  cplFirstName: "Sam",
  candidateName: "Ada Sample",
  headline: "Design lead at Example Co",
  note: "Strong systems thinker; led a 12-person team.",
  linkedinUrl: "https://www.linkedin.com/in/ada-sample",
} as const;

const reference = { actionReference: "ref.synthetic", nonce: "nonce-1" };

describe("submission card", () => {
  it("draws the pending card with the sheet's copy and the two buttons", () => {
    const message = composeSubmissionCard(card, reference);
    expect(message.text).toBe("Ada Sample for Head of Design");
    expect(message.metadata).toEqual({
      eventType: "provena_submission",
      eventPayload: { nonce: "nonce-1" },
    });
    expect(message.blocks).toEqual([
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: "Head of Design · submitted by Sam at Provena",
          },
        ],
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: "*Ada Sample*\nDesign lead at Example Co",
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: "Strong systems thinker; led a 12-person team.",
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: "*<https://www.linkedin.com/in/ada-sample|LinkedIn>*",
        },
      },
      {
        type: "actions",
        block_id: "decision",
        elements: [
          {
            type: "button",
            action_id: "submission.approve.v1",
            text: { type: "plain_text", text: "Approve intro", emoji: false },
            style: "primary",
            value: "ref.synthetic",
          },
          {
            type: "button",
            action_id: "submission.pass.v1",
            text: { type: "plain_text", text: "Pass", emoji: false },
            value: "ref.synthetic",
          },
        ],
      },
    ]);
  });

  it("omits the headline line and names a missing LinkedIn", () => {
    const message = composeSubmissionCard(
      { ...card, headline: null, linkedinUrl: null },
      reference,
    );
    expect(message.blocks[1]).toEqual({
      type: "section",
      text: { type: "mrkdwn", text: "*Ada Sample*" },
    });
    expect(message.blocks[3]).toEqual({
      type: "context",
      elements: [{ type: "mrkdwn", text: "No LinkedIn on file" }],
    });
  });

  it("splits a note past Slack's section limit at a word boundary", () => {
    const note = `${"alpha ".repeat(599)}<omega>`;
    const message = composeSubmissionCard({ ...card, note }, reference);
    const noteBlocks = message.blocks.slice(2, -2);
    expect(noteBlocks).toHaveLength(2);
    for (const block of noteBlocks) {
      expect(block.type).toBe("section");
      if (block.type !== "section") continue;
      expect([...block.text.text].length).toBeLessThanOrEqual(3000);
      expect(block.text.text.startsWith(" ")).toBe(false);
      expect(block.text.text.endsWith(" ")).toBe(false);
    }
    const rejoined = noteBlocks
      .map((block) => (block.type === "section" ? block.text.text : ""))
      .join(" ");
    expect(rejoined).toBe(`${"alpha ".repeat(599)}&lt;omega&gt;`);
  });

  it("escapes mrkdwn control characters in every value it places", () => {
    const message = composeSubmissionCard(
      {
        ...card,
        candidateName: "<@U0WARP1> & co",
        headline: "a > b",
        note: "<https://evil.example|click>",
        roleTitle: "R&D",
        cplFirstName: "S<am",
      },
      reference,
    );
    const texts = message.blocks.flatMap((block) =>
      block.type === "section"
        ? [block.text.text]
        : block.type === "context"
          ? block.elements.flatMap((element) =>
              element.type === "mrkdwn" ? [element.text] : [],
            )
          : [],
    );
    expect(texts).toEqual([
      "R&amp;D · submitted by S&lt;am at Provena",
      "*&lt;@U0WARP1&gt; &amp; co*\na &gt; b",
      "&lt;https://evil.example|click&gt;",
      "*<https://www.linkedin.com/in/ada-sample|LinkedIn>*",
    ]);
  });

  it("replaces the buttons with the decided line", () => {
    const approved = composeDecidedCard(card, {
      kind: "approve",
      byUserId: "U0WARP1",
      decidedOn: "22 Sep 2026",
      reasonLabels: [],
    });
    expect(approved.text).toBe("Ada Sample for Head of Design: approved");
    expect(approved.blocks).toHaveLength(5);
    expect(approved.blocks[4]).toEqual({
      type: "section",
      text: {
        type: "mrkdwn",
        text: "✅ *Approved* by <@U0WARP1> · 22 Sep 2026",
      },
    });

    const passed = composeDecidedCard(card, {
      kind: "pass",
      byUserId: "U0WARP1",
      decidedOn: "22 Sep 2026",
      reasonLabels: ["Too senior", "Location"],
    });
    expect(passed.text).toBe("Ada Sample for Head of Design: passed");
    expect(passed.blocks[4]).toEqual({
      type: "section",
      text: {
        type: "mrkdwn",
        text: "⛔ *Passed* by <@U0WARP1> · 22 Sep 2026 · Too senior, Location",
      },
    });

    const noteOnly = composeDecidedCard(card, {
      kind: "pass",
      byUserId: "U0WARP1",
      decidedOn: "22 Sep 2026",
      reasonLabels: [],
    });
    expect(noteOnly.blocks[4]).toEqual({
      type: "section",
      text: { type: "mrkdwn", text: "⛔ *Passed* by <@U0WARP1> · 22 Sep 2026" },
    });
  });

  it("draws the withdrawn card", () => {
    const withdrawn = composeWithdrawnCard(card, "22 Sep 2026");
    expect(withdrawn.text).toBe("Ada Sample for Head of Design: withdrawn");
    expect(withdrawn.blocks[4]).toEqual({
      type: "section",
      text: { type: "mrkdwn", text: "⏹ *Withdrawn* by Provena · 22 Sep 2026" },
    });
  });
});

describe("windows", () => {
  it("composes the Approve window on the reference", () => {
    expect(
      composeApproveView("ref.synthetic", {
        candidateName: "Ada Sample",
        roleTitle: "Head of Design",
        cplFirstName: "Sam",
      }),
    ).toEqual({
      type: "modal",
      callback_id: "submission.approve_modal.v1",
      private_metadata: "ref.synthetic",
      title: { type: "plain_text", text: "Approve intro", emoji: false },
      submit: { type: "plain_text", text: "Approve", emoji: false },
      close: { type: "plain_text", text: "Cancel", emoji: false },
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: "Approve an intro to *Ada Sample* for Head of Design? Sam at Provena will send it.",
          },
        },
        {
          type: "input",
          block_id: "approve_note",
          optional: true,
          label: {
            type: "plain_text",
            text: "Note for Sam (optional)",
            emoji: false,
          },
          element: {
            type: "plain_text_input",
            action_id: "note",
            multiline: true,
          },
        },
      ],
    });
  });

  it("offers only the standard Pass reasons and already known", () => {
    const options = composePassReasonOptions();
    expect(options.map((option) => [option.value, option.text.text])).toEqual([
      ["too_senior", "Too senior"],
      ["too_junior", "Too junior"],
      ["not_right_background", "Not the right background"],
      ["compensation_mismatch", "Compensation mismatch"],
      ["location", "Location"],
      ["already_known", "We already know this person"],
    ]);
  });

  it("composes the Pass window with the reasons and note inputs", () => {
    const view = composePassView("ref.synthetic", {
      candidateName: "Ada Sample",
    });
    expect(view.callback_id).toBe("submission.pass_modal.v1");
    expect(view.private_metadata).toBe("ref.synthetic");
    expect(view.title.text).toBe("Pass");
    expect(view.submit.text).toBe("Pass");
    expect(view.close.text).toBe("Cancel");
    expect(view.blocks[0]).toEqual({
      type: "section",
      text: {
        type: "mrkdwn",
        text: "Passing on *Ada Sample*. Tell us why, so the next candidates are closer.",
      },
    });
    expect(view.blocks[1]).toMatchObject({
      type: "input",
      block_id: "pass_reasons",
      label: { text: "Reasons" },
      element: { type: "checkboxes", action_id: "reasons" },
    });
    expect(view.blocks[2]).toEqual({
      type: "input",
      block_id: "pass_note",
      optional: true,
      label: {
        type: "plain_text",
        text: "Anything else (optional)",
        emoji: false,
      },
      element: { type: "plain_text_input", action_id: "note", multiline: true },
    });
  });
});

describe("private replies and thread lines", () => {
  it("produce the SL19–SL22 strings byte for byte", () => {
    expect(composeProvenaMemberRefusedReply("Warp")).toBe(
      "Only the client decides on a candidate. If Warp told you their decision, record it in Provena OS.",
    );
    expect(
      composeAlreadyDecidedReply({
        candidateName: "Ada Sample",
        decision: "approve",
        decidedByName: "Jo Client",
      }),
    ).toBe("Ada Sample was already approved by Jo Client.");
    expect(
      composeAlreadyDecidedReply({
        candidateName: "Ada Sample",
        decision: "pass",
        decidedByName: "Jo Client",
      }),
    ).toBe("Ada Sample was already passed on by Jo Client.");
    expect(composeWithdrawnReply("Ada Sample")).toBe(
      "Provena withdrew Ada Sample. No decision is needed.",
    );
    expect(composeCouldNotRecordReply()).toBe(
      "Provena could not record that just now. Please try again in a minute.",
    );
  });

  it("produce the thread lines byte for byte", () => {
    expect(
      composeDecisionThreadLine({ decision: "approve", cplFirstName: "Sam" }),
    ).toBe("Approved. Sam will send the intro from here.");
    expect(
      composeDecisionThreadLine({ decision: "pass", cplFirstName: "Sam" }),
    ).toBe("Passed. Thank you, the reason is recorded.");
    expect(composeWithdrawnThreadLine()).toBe(
      "Withdrawn by Provena. No action needed.",
    );
  });
});

describe("transcript", () => {
  it("heads the first message and carries the lines through the domain chunker", () => {
    const messages = composeTranscriptMessages({
      candidate: "Ada Sample",
      date: "22 Sep 2026",
      lines: [
        { author: "Sam", at: "1 Sep, 09:00", body: "Hi Ada, quick question." },
        { author: "Ada Sample", at: "1 Sep, 10:30", body: "Happy to chat." },
      ],
    });
    expect(messages).toEqual([
      [
        "Email thread with Ada Sample, as of 22 Sep 2026",
        "Sam · 1 Sep, 09:00\nHi Ada, quick question.",
        "Ada Sample · 1 Sep, 10:30\nHappy to chat.",
      ].join("\n\n"),
    ]);
  });
});

describe("private reply names", () => {
  it("escapes Slack mentions and links in Company, candidate and decider names", () => {
    expect(composeProvenaMemberRefusedReply("<@UHOSTILE> & Co")).toContain(
      "&lt;@UHOSTILE&gt; &amp; Co",
    );
    expect(
      composeAlreadyDecidedReply({
        candidateName: "<https://bad.invalid|Name>",
        decision: "approve",
        decidedByName: "<!here>",
      }),
    ).toBe(
      "&lt;https://bad.invalid|Name&gt; was already approved by &lt;!here&gt;.",
    );
    expect(composeWithdrawnReply("<@UHOSTILE>")).toBe(
      "Provena withdrew &lt;@UHOSTILE&gt;. No decision is needed.",
    );
  });
});

describe("scannable Slack submissions", () => {
  it("formats pasted Markdown bold and headings as Slack bold in every card state", () => {
    const input = {
      ...card,
      note: "**Background**\n- **Growth:** Built the team.\n\n# Green flags\n• *Ownership:* Led launches.\n**<@everyone> & <script>**",
    };
    const messages = [
      composeSubmissionCard(input, reference),
      composeDecidedCard(input, {
        kind: "approve",
        byUserId: "UCLIENT",
        decidedOn: "14 Oct",
        reasonLabels: [],
      }),
      composeWithdrawnCard(input, "14 Oct"),
    ];
    for (const message of messages) {
      expect(message.blocks).toContainEqual({
        type: "section",
        text: {
          type: "mrkdwn",
          text: "*Background*\n• *Growth:* Built the team.\n\n*Green flags*\n• *Ownership:* Led launches.\n*&lt;@everyone&gt; &amp; &lt;script&gt;*",
        },
      });
    }
  });
  it("uses the frozen headshot and employer logo on every card state", () => {
    const presentation = {
      version: 2 as const,
      photoUrl: "https://media.example.invalid/person.jpg",
      employerName: "Example Labs",
      employerLogoUrl: "https://media.example.invalid/company.jpg",
    };
    const input = {
      ...card,
      presentation,
      note: "## Relevant experience\n- Leads platform work at Example Labs.\n\n## Candidate interest\n- Happy to talk next week.",
    };
    const messages = [
      composeSubmissionCard(input, reference),
      ...(["approve", "pass"] as const).map((kind) =>
        composeDecidedCard(input, {
          kind,
          byUserId: "UCLIENT",
          decidedOn: "14 Oct",
          reasonLabels: [],
        }),
      ),
      composeWithdrawnCard(input, "14 Oct"),
    ];
    for (const message of messages) {
      expect(message.blocks[1]).toEqual({
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*${card.candidateName}*\n${card.headline}`,
        },
        accessory: {
          type: "image",
          image_url: presentation.photoUrl,
          alt_text: card.candidateName,
        },
      });
      expect(message.blocks).not.toContainEqual(
        expect.objectContaining({ type: "image" }),
      );
      expect(message.blocks).toContainEqual({
        type: "context",
        elements: [
          {
            type: "image",
            image_url: presentation.employerLogoUrl,
            alt_text: presentation.employerName,
          },
          { type: "mrkdwn", text: presentation.employerName },
        ],
      });
      expect(JSON.stringify(message.blocks)).toContain(
        "*Relevant experience*\\n• Leads platform work",
      );
    }
  });

  it("draws no image on any card state once the photo and logo are dropped, and keeps the employer name", () => {
    const input = {
      ...card,
      presentation: {
        version: 3 as const,
        photoUrl: null,
        employerName: "Example Labs",
        employerLogoUrl: null,
      },
    };
    const messages = [
      composeSubmissionCard(input, reference),
      composeDecidedCard(input, {
        kind: "approve",
        byUserId: "UCLIENT",
        decidedOn: "14 Oct",
        reasonLabels: [],
      }),
      composeWithdrawnCard(input, "14 Oct"),
    ];
    for (const message of messages) {
      expect(JSON.stringify(message.blocks)).not.toContain('"type":"image"');
      expect(message.blocks).toContainEqual({
        type: "context",
        elements: [{ type: "mrkdwn", text: "Example Labs" }],
      });
    }
  });

  it("separates email exchanges and never lets their contents write Slack markup", () => {
    const messages = composeFormattedTranscriptMessages({
      candidate: "Synthetic Candidate",
      date: "Oct 13",
      lines: [
        {
          author: "Sender <@U123>",
          at: "Oct 12, 09:00",
          body: "Hello <!channel> *literal email text*.",
        },
        {
          author: "Candidate",
          at: "Oct 12, 10:00",
          body: "Interested in learning more.",
        },
      ],
    });
    expect(messages).toHaveLength(1);
    expect(
      messages[0]!.blocks.filter((block) => block.type === "divider"),
    ).toHaveLength(2);
    expect(messages[0]!.blocks).toContainEqual({
      type: "section",
      text: {
        type: "mrkdwn",
        text: "*Sender &lt;@U123&gt;* · *Oct 12, 09:00*",
      },
    });
    expect(messages[0]!.blocks).toContainEqual({
      type: "section",
      text: {
        type: "plain_text",
        text: "Hello <!channel> *literal email text*.",
        emoji: false,
      },
    });
  });

  it("bounds long Unicode emails, fallback text and Slack blocks without losing the body", () => {
    const body = "🧑🏽‍💻 Unicode text ".repeat(500);
    const messages = composeFormattedTranscriptMessages({
      candidate: "Synthetic Candidate",
      date: "Oct 13",
      lines: [{ author: "Candidate", at: "Oct 12", body }],
    });
    const parts = messages.flatMap((message) =>
      message.blocks.flatMap((block) =>
        block.type === "section" && block.text.type === "plain_text"
          ? [block.text.text]
          : [],
      ),
    );
    expect(parts.join("")).toBe(body);
    for (const message of messages) {
      expect(message.text.length).toBeLessThanOrEqual(4000);
      expect(message.blocks.length).toBeLessThanOrEqual(50);
      for (const block of message.blocks)
        if (block.type === "section")
          expect(block.text.text.length).toBeLessThanOrEqual(3000);
    }
  });

  it("keeps email paragraphs in separate plain-text blocks without losing their line breaks", () => {
    const body =
      "Hi,\n\nThanks for the details.\n\nCould we talk next week?\n\nThanks,\nCandidate";
    const messages = composeFormattedTranscriptMessages({
      candidate: "Synthetic Candidate",
      date: "Oct 14",
      lines: [{ author: "Candidate", at: "Oct 14", body }],
    });
    const paragraphs = messages.flatMap((message) =>
      message.blocks.flatMap((block) =>
        block.type === "section" && block.text.type === "plain_text"
          ? [block.text.text]
          : [],
      ),
    );
    expect(paragraphs).toHaveLength(4);
    expect(paragraphs.join("")).toBe(body);
  });

  it("bounds emails containing many short paragraphs by the Slack block limit", () => {
    const body = "A short paragraph.\n\n".repeat(100);
    const messages = composeFormattedTranscriptMessages({
      candidate: "Synthetic Candidate",
      date: "Oct 14",
      lines: [{ author: "Candidate", at: "Oct 14", body }],
    });
    expect(messages.length).toBeGreaterThan(1);
    expect(
      messages
        .flatMap((message) =>
          message.blocks.flatMap((block) =>
            block.type === "section" && block.text.type === "plain_text"
              ? [block.text.text]
              : [],
          ),
        )
        .join(""),
    ).toBe(body);
    for (const message of messages) {
      expect(message.blocks.length).toBeLessThanOrEqual(50);
      expect(message.text.length).toBeLessThanOrEqual(4000);
    }
  });
});

describe("composeSubmissionTranscript", () => {
  const input = {
    asOf: "2026-11-02T23:30:00-05:00",
    candidateName: "Kyle Rodrigo",
    lines: [
      {
        at: "2026-10-28T09:00:00Z",
        author: "Rohit Shenoy",
        body: "<p>Hi Kyle</p>",
      },
    ],
  };
  const dated = {
    candidate: "Kyle Rodrigo",
    date: "Nov 3, 2026",
    lines: [
      { at: "Oct 28, 2026", author: "Rohit Shenoy", body: "<p>Hi Kyle</p>" },
    ],
  };

  it("dates in UTC and picks the formatter the frozen version names", () => {
    expect(slackSubmissionDate(input.asOf)).toBe("Nov 3, 2026");
    expect(
      composeSubmissionTranscript({ ...input, formatterVersion: 4 }),
    ).toStrictEqual(composeMailClientTranscriptMessages(dated));
    expect(
      composeSubmissionTranscript({ ...input, formatterVersion: 3 }),
    ).toStrictEqual(composeReadableTranscriptMessages(dated));
    expect(
      composeSubmissionTranscript({ ...input, formatterVersion: 2 }),
    ).toStrictEqual(composeFormattedTranscriptMessages(dated));
    expect(
      composeSubmissionTranscript({ ...input, formatterVersion: null }),
    ).toStrictEqual(composeTranscriptMessages(dated));
  });
});
