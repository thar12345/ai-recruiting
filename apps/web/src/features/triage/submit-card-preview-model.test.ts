// @vitest-environment node

import { composeSubmissionCard } from "@provena/integrations/slack/compose";
import { describe, expect, it } from "vitest";

import {
  composeSubmitCardPreview,
  composeSubmitThreadPreview,
  readMrkdwn,
  submitCardImages,
} from "./submit-card-preview-model";
import type {
  SubmitCardImageChecks,
  SubmitCardPreview,
} from "./triage-action-state";

const card: SubmitCardPreview = Object.freeze({
  candidateName: "Dana Fox",
  cplFirstName: "Sam",
  headline: "SDR II at Plaid",
  linkedinUrl: "https://linkedin.com/in/danafox",
  presentation: Object.freeze({
    employerLogoUrl: "https://plaid.example.test/favicon.ico",
    employerName: "Plaid",
    photoUrl: "https://media.example.test/dana.jpg",
  }),
  roleTitle: "Sr SDR",
});

const reference = { actionReference: "preview", nonce: "preview" };
const both = { logo: true, photo: true };
const photoOnly = { logo: false, photo: true };
const accepted: SubmitCardImageChecks = { logo: "accepted", photo: "accepted" };
const none = new Set<"logo" | "photo">();

describe("submitCardImages", () => {
  it("sends both images Slack is expected to load", () => {
    expect(submitCardImages(card, accepted, false, none)).toStrictEqual({
      dropped: false,
      sent: both,
      unverified: false,
    });
  });

  it("never sends a removed logo, and keeps the photo", () => {
    expect(submitCardImages(card, accepted, true, none).sent).toStrictEqual(
      photoOnly,
    );
  });

  it.each([
    ["the logo is refused by its host", { ...accepted, logo: "refused" }, none],
    [
      "the photo is refused by its host",
      { ...accepted, photo: "refused" },
      none,
    ],
    ["the logo did not load here", accepted, new Set(["logo"] as const)],
  ] as const)(
    "drops both images, as delivery's retry does, when %s",
    (_name, checks, failedHere) => {
      expect(submitCardImages(card, checks, false, failedHere)).toStrictEqual({
        dropped: true,
        sent: { logo: false, photo: false },
        unverified: false,
      });
    },
  );

  it("keeps the photo once a refused logo is removed", () => {
    expect(
      submitCardImages(card, { ...accepted, logo: "refused" }, true, none),
    ).toStrictEqual({ dropped: false, sent: photoOnly, unverified: false });
  });

  it("says an image is unverified without hiding it", () => {
    expect(
      submitCardImages(card, { ...accepted, photo: "unverified" }, false, none),
    ).toStrictEqual({ dropped: false, sent: both, unverified: true });
  });
});

describe("composeSubmitThreadPreview", () => {
  const lines = [
    {
      at: "2026-10-28T09:00:00+00:00",
      author: "Rohit Shenoy",
      body: "<p>Hi Kyle,</p><p>Quick note.</p>",
      direction: "outbound" as const,
    },
    {
      at: "2026-11-02T18:30:00+00:00",
      author: "Kyle Rodrigo",
      body: "Sounds good.\n\nOn Tue, Rohit wrote:\n> Hi Kyle",
      direction: "inbound" as const,
    },
  ];

  it("dates the thread as of now and each line in UTC, as delivery does", () => {
    const [first] = composeSubmitThreadPreview(
      { formatterVersion: 2, lines },
      "Kyle Rodrigo",
      "2026-11-04T23:59:00-05:00",
    );
    expect(first?.blocks[0]).toStrictEqual({
      elements: [
        {
          text: "*Email thread with Kyle Rodrigo, as of Nov 5, 2026*",
          type: "mrkdwn",
        },
      ],
      type: "context",
    });
    expect(first?.blocks[2]).toStrictEqual({
      text: { text: "*Rohit Shenoy* · *Oct 28, 2026*", type: "mrkdwn" },
      type: "section",
    });
  });

  it("passes raw bodies through version 2 and cleans them in version 3", () => {
    const [version2] = composeSubmitThreadPreview(
      { formatterVersion: 2, lines },
      "Kyle Rodrigo",
      "2026-11-04T12:00:00Z",
    );
    expect(JSON.stringify(version2?.blocks)).toContain("<p>Hi Kyle,</p>");
    const [version3] = composeSubmitThreadPreview(
      { formatterVersion: 3, lines },
      "Kyle Rodrigo",
      "2026-11-04T12:00:00Z",
    );
    const text = JSON.stringify(version3?.blocks);
    expect(text).not.toContain("<p>");
    expect(text).toContain("Hi Kyle,");
    expect(version3?.blocks.some((block) => block.type === "rich_text")).toBe(
      true,
    );
  });

  it("splits a long thread into the messages delivery would post", () => {
    const long = Array.from({ length: 6 }, (_, index) => ({
      ...lines[0]!,
      body: `${"x".repeat(1_500)} ${index}`,
    }));
    const replies = composeSubmitThreadPreview(
      { formatterVersion: 2, lines: long },
      "Kyle Rodrigo",
      "2026-11-04T12:00:00Z",
    );
    expect(replies.length).toBeGreaterThan(1);
    for (const reply of replies) {
      expect(reply.text.length).toBeLessThanOrEqual(4_000);
    }
  });
});

describe("composeSubmitCardPreview", () => {
  it("is the delivery composer's card for the stored note", () => {
    const note = "  ## Why they fit\n- Built outbound at Plaid.  ";
    const { blocks } = composeSubmitCardPreview(card, note, both);
    expect(blocks).toStrictEqual(
      composeSubmissionCard(
        { ...card, note: note.trim(), presentation: card.presentation },
        reference,
      ).blocks,
    );
  });

  it("drops only the logo when the Member removes it", () => {
    const kept = composeSubmitCardPreview(card, "Note.", both).blocks;
    const removed = composeSubmitCardPreview(card, "Note.", photoOnly).blocks;
    expect(removed[2]).toStrictEqual({
      elements: [{ text: "Plaid", type: "mrkdwn" }],
      type: "context",
    });
    expect(kept[2]).toMatchObject({
      elements: [
        { image_url: card.presentation.employerLogoUrl, type: "image" },
        { text: "Plaid", type: "mrkdwn" },
      ],
    });
    expect([...removed.slice(0, 2), ...removed.slice(3)]).toStrictEqual([
      ...kept.slice(0, 2),
      ...kept.slice(3),
    ]);
  });

  it("normalizes the note as Submit stores it", () => {
    const decomposed = "José";
    const { blocks, noteBlocks } = composeSubmitCardPreview(
      card,
      decomposed,
      both,
    );
    expect(blocks[noteBlocks[0]]).toMatchObject({
      text: { text: "José" },
    });
  });

  it.each([
    ["with an employer line", card, [3, 4]],
    [
      "without an employer",
      {
        ...card,
        presentation: {
          employerLogoUrl: null,
          employerName: null,
          photoUrl: null,
        },
      },
      [2, 3],
    ],
  ] as const)("locates the note blocks %s", (_name, value, range) => {
    const { blocks, noteBlocks } = composeSubmitCardPreview(
      value,
      "One note.",
      both,
    );
    expect(noteBlocks).toStrictEqual(range);
    expect(blocks[noteBlocks[0]]).toMatchObject({
      text: { text: "One note." },
    });
  });

  it("locates a long note that the composer splits into sections", () => {
    const note = `${"word ".repeat(700)}\n${"more ".repeat(200)}`;
    const { blocks, noteBlocks } = composeSubmitCardPreview(card, note, both);
    expect(noteBlocks).toStrictEqual([3, 5]);
    expect(blocks.at(-1)).toMatchObject({ type: "actions" });
  });
});

describe("readMrkdwn", () => {
  it("decodes escapes to the characters Slack shows", () => {
    expect(
      readMrkdwn("&lt;script&gt;alert(1)&lt;/script&gt; &amp;amp;"),
    ).toStrictEqual([
      { kind: "text", text: "<script>alert(1)</script> &amp;" },
    ]);
  });

  it("reads bold, italic, strike and code spans as Slack does", () => {
    expect(readMrkdwn("*Fit*\n• a _quick_ ~old~ `x*y*` win")).toStrictEqual([
      { children: [{ kind: "text", text: "Fit" }], kind: "bold" },
      { kind: "text", text: "\n• a " },
      { children: [{ kind: "text", text: "quick" }], kind: "italic" },
      { kind: "text", text: " " },
      { children: [{ kind: "text", text: "old" }], kind: "strike" },
      { kind: "text", text: " " },
      { kind: "code", text: "x*y*" },
      { kind: "text", text: " win" },
    ]);
  });

  it("leaves markers that do not open a span as text", () => {
    expect(readMrkdwn("2*3*4 and * spaced *")).toStrictEqual([
      { kind: "text", text: "2*3*4 and * spaced *" },
    ]);
  });

  it("reads the composer's link and refuses any non-https address", () => {
    expect(
      readMrkdwn("*<https://linkedin.com/in/dana|LinkedIn>*"),
    ).toStrictEqual([
      {
        children: [
          {
            kind: "link",
            label: "LinkedIn",
            url: "https://linkedin.com/in/dana",
          },
        ],
        kind: "bold",
      },
    ]);
    expect(readMrkdwn("<javascript:alert(1)|open>")).toStrictEqual([
      { kind: "link", label: "open", url: null },
    ]);
  });
});
