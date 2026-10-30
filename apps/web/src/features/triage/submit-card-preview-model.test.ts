// @vitest-environment node

import { composeSubmissionCard } from "@provena/integrations/slack/compose";
import { describe, expect, it } from "vitest";

import {
  composeSubmitCardPreview,
  readMrkdwn,
} from "./submit-card-preview-model";
import type { SubmitCardPreview } from "./triage-action-state";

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

describe("composeSubmitCardPreview", () => {
  it("is the delivery composer's card for the stored note", () => {
    const note = "  ## Why they fit\n- Built outbound at Plaid.  ";
    const { blocks } = composeSubmitCardPreview(card, note, false);
    expect(blocks).toStrictEqual(
      composeSubmissionCard(
        { ...card, note: note.trim(), presentation: card.presentation },
        reference,
      ).blocks,
    );
  });

  it("drops only the logo when the Member removes it", () => {
    const kept = composeSubmitCardPreview(card, "Note.", false).blocks;
    const removed = composeSubmitCardPreview(card, "Note.", true).blocks;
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
      false,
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
      false,
    );
    expect(noteBlocks).toStrictEqual(range);
    expect(blocks[noteBlocks[0]]).toMatchObject({
      text: { text: "One note." },
    });
  });

  it("locates a long note that the composer splits into sections", () => {
    const note = `${"word ".repeat(700)}\n${"more ".repeat(200)}`;
    const { blocks, noteBlocks } = composeSubmitCardPreview(card, note, false);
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
