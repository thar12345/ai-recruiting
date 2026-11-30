import { describe, expect, it } from "vitest";

import {
  contextItemKinds,
  contextItemMaximumBytes,
  memberContextItemKinds,
  memberContextItemMaximumBytes,
  memberContextItemRefusalCodes,
  normalizeContextItemTitle,
  parseMemberContextPaste,
  parseMemberContextUpload,
  transcriptMaximumBytes,
  type MemberContextItem,
} from "../src/index.js";

const encoder = new TextEncoder();

function paste(overrides: Record<string, unknown> = {}) {
  return parseMemberContextPaste({
    kind: "note",
    title: "Kickoff note",
    text: "We need a platform engineer.",
    ...overrides,
  });
}

function upload(
  overrides: Partial<{
    kind: unknown;
    title: unknown;
    bytes: Uint8Array;
    filename: string;
    mediaType: string;
  }> = {},
) {
  return parseMemberContextUpload({
    kind: "meeting_transcript",
    title: "Kickoff call",
    bytes: encoder.encode("Host: Welcome.\nClient: Thanks."),
    filename: "kickoff.md",
    mediaType: "text/markdown",
    ...overrides,
  });
}

function refusalOf(result: ReturnType<typeof paste>): string {
  expect(result.ok).toBe(false);
  return result.ok ? "" : result.code;
}

function valueOf(result: ReturnType<typeof paste>): MemberContextItem {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("expected a value");
  return result.value;
}

describe("Member context item vocabulary", () => {
  it("offers the four kinds the door checks, all of them item kinds", () => {
    expect(memberContextItemKinds).toStrictEqual([
      "meeting_transcript",
      "job_description",
      "document",
      "note",
    ]);
    for (const kind of memberContextItemKinds) {
      expect(contextItemKinds).toContain(kind);
    }
  });

  it("shares the transcript byte ceiling and names five refusals", () => {
    expect(memberContextItemMaximumBytes).toBe(900_000);
    expect(memberContextItemMaximumBytes).toBe(contextItemMaximumBytes);
    expect(memberContextItemMaximumBytes).toBe(transcriptMaximumBytes);
    expect(memberContextItemRefusalCodes).toStrictEqual([
      "invalid_request",
      "empty_content",
      "invalid_text",
      "too_large",
      "unsupported_file",
    ]);
  });

  it("normalizes a title the way the database stores one", () => {
    expect(normalizeContextItemTitle("  Kickoff   call \n")).toBe(
      "Kickoff call",
    );
    expect(normalizeContextItemTitle("ﬁrst note")).toBe("first note");
    expect(normalizeContextItemTitle("")).toBeNull();
    expect(normalizeContextItemTitle("   ")).toBeNull();
    expect(normalizeContextItemTitle("a\u0007b")).toBeNull();
    expect(normalizeContextItemTitle("t".repeat(300))).toBe("t".repeat(300));
    expect(normalizeContextItemTitle("t".repeat(301))).toBeNull();
    expect(normalizeContextItemTitle(42)).toBeNull();
    expect(normalizeContextItemTitle("lone \uD800 surrogate")).toBeNull();
  });
});

describe("pasted Member text", () => {
  it("accepts text of a known kind with the paste group and a normalized title", () => {
    expect(valueOf(paste({ title: "  Kickoff   note " }))).toStrictEqual({
      kind: "note",
      sourceGroup: "member_paste",
      title: "Kickoff note",
      content: "We need a platform engineer.",
    });
  });

  it("accepts every Member kind", () => {
    for (const kind of memberContextItemKinds) {
      expect(valueOf(paste({ kind })).kind).toBe(kind);
    }
  });

  it("refuses a kind only a connector may send, and an unknown or missing kind", () => {
    for (const kind of ["chat_thread", "email_thread", "org_chart", "memo", ""])
      expect(refusalOf(paste({ kind }))).toBe("invalid_request");
    expect(refusalOf(paste({ kind: undefined }))).toBe("invalid_request");
    expect(refusalOf(paste({ kind: 7 }))).toBe("invalid_request");
  });

  it("refuses a title that cannot be normalized and text that is not a string", () => {
    expect(refusalOf(paste({ title: "   " }))).toBe("invalid_request");
    expect(refusalOf(paste({ title: "t".repeat(301) }))).toBe(
      "invalid_request",
    );
    expect(refusalOf(paste({ title: undefined }))).toBe("invalid_request");
    expect(refusalOf(paste({ text: undefined }))).toBe("invalid_request");
    expect(refusalOf(paste({ text: 12 }))).toBe("invalid_request");
  });

  it("accepts exactly 900000 bytes and refuses one more", () => {
    expect(valueOf(paste({ text: "a".repeat(900_000) })).content).toHaveLength(
      900_000,
    );
    expect(refusalOf(paste({ text: "a".repeat(900_001) }))).toBe("too_large");
  });

  it("counts bytes, not characters", () => {
    const fits = "é".repeat(450_000);
    expect(encoder.encode(fits).byteLength).toBe(900_000);
    expect(valueOf(paste({ text: fits })).content).toBe(fits);
    expect(refusalOf(paste({ text: "é".repeat(450_001) }))).toBe("too_large");
    expect(refusalOf(paste({ text: "\u{1F600}".repeat(225_001) }))).toBe(
      "too_large",
    );
  });

  it("refuses empty and whitespace-only text, and a lone byte-order mark", () => {
    for (const text of ["", " \n\t ", "﻿", "﻿ \r\n", " "])
      expect(refusalOf(paste({ text }))).toBe("empty_content");
  });

  it("refuses a control character other than tab, line feed and carriage return", () => {
    for (const code of [0x00, 0x07, 0x0b, 0x0c, 0x1b, 0x7f, 0x85, 0x9f]) {
      expect(
        refusalOf(paste({ text: `bell ${String.fromCharCode(code)} text` })),
      ).toBe("invalid_text");
    }
    expect(valueOf(paste({ text: "a\tb\nc\r\nd" })).content).toBe(
      "a\tb\nc\r\nd",
    );
  });

  it("refuses text with a lone surrogate", () => {
    expect(refusalOf(paste({ text: "broken \uD800 text" }))).toBe(
      "invalid_text",
    );
  });

  it("returns the text exactly as given, leaving the byte-order mark and line endings to the database", () => {
    const text = "﻿Line one\r\nLine two\rLine three  ";
    expect(valueOf(paste({ text })).content).toBe(text);
  });

  it("returns a frozen result that never echoes text in a refusal", () => {
    const refused = paste({ text: "secret \u0007 words" });
    expect(Object.isFrozen(refused)).toBe(true);
    expect(JSON.stringify(refused)).not.toContain("secret");
    expect(Object.isFrozen(valueOf(paste()))).toBe(true);
  });
});

describe("uploaded Member files", () => {
  it("accepts a markdown, text and WebVTT file with its declared type", () => {
    const vtt = encoder.encode(
      "WEBVTT\n\n00:00.000 --> 00:02.000\n<v Host>Welcome.\n",
    );
    expect(valueOf(upload()).sourceGroup).toBe("member_upload");
    expect(
      valueOf(upload({ filename: "notes.txt", mediaType: "text/plain" })).kind,
    ).toBe("meeting_transcript");
    expect(
      valueOf(
        upload({ filename: "kickoff.vtt", mediaType: "text/vtt", bytes: vtt }),
      ).content,
    ).toBe("WEBVTT\n\n00:00.000 --> 00:02.000\n<v Host>Welcome.\n");
  });

  it("lets any of the three file types carry any Member kind", () => {
    for (const kind of memberContextItemKinds) {
      expect(valueOf(upload({ kind })).kind).toBe(kind);
      expect(
        valueOf(upload({ kind, filename: "a.txt", mediaType: "text/plain" }))
          .kind,
      ).toBe(kind);
    }
  });

  it("accepts the markdown and plain declared types for .md only as the transcript upload does", () => {
    expect(
      valueOf(upload({ filename: "a.md", mediaType: "text/plain" })).content,
    ).toContain("Host");
    expect(
      valueOf(
        upload({ filename: "A.MD", mediaType: "TEXT/Markdown; charset=utf-8" }),
      ).content,
    ).toContain("Host");
  });

  it.each([
    ["a pdf", "plan.pdf", "application/pdf"],
    ["a docx", "plan.docx", "application/octet-stream"],
    ["no extension", "plan", "text/plain"],
    ["a trailing dot", "plan.", "text/plain"],
    ["a markdown file declared as pdf", "plan.md", "application/pdf"],
    ["a text file declared as markdown", "plan.txt", "text/markdown"],
    ["a WebVTT file declared as plain text", "plan.vtt", "text/plain"],
    ["an empty type", "plan.md", ""],
    ["a path with a slash", "dir/plan.md", "text/markdown"],
    ["a path with a backslash", "dir\\plan.md", "text/markdown"],
    ["a parent path", "../plan.md", "text/markdown"],
    ["an empty name", "", "text/markdown"],
    ["a control character in the name", "pl\u0007an.md", "text/markdown"],
    ["a name of 256 characters", `${"n".repeat(253)}.md`, "text/markdown"],
  ])("refuses %s as an unsupported file", (_label, filename, mediaType) => {
    expect(refusalOf(upload({ filename, mediaType }))).toBe("unsupported_file");
  });

  it("accepts a name of exactly 255 characters", () => {
    expect(
      valueOf(upload({ filename: `${"n".repeat(252)}.md` })).sourceGroup,
    ).toBe("member_upload");
  });

  it("refuses bytes that are not UTF-8", () => {
    expect(
      refusalOf(upload({ bytes: Uint8Array.from([0x48, 0xff, 0xfe, 0x69]) })),
    ).toBe("unsupported_file");
  });

  it("refuses a .vtt file without the WEBVTT header, and accepts it after a byte-order mark", () => {
    const vttOptions = { filename: "call.vtt", mediaType: "text/vtt" };
    expect(
      refusalOf(
        upload({ ...vttOptions, bytes: encoder.encode("Host: Welcome.") }),
      ),
    ).toBe("unsupported_file");
    expect(
      refusalOf(
        upload({
          ...vttOptions,
          bytes: encoder.encode("\nWEBVTT\n\nHost: Welcome."),
        }),
      ),
    ).toBe("unsupported_file");
    expect(
      valueOf(
        upload({
          ...vttOptions,
          bytes: encoder.encode("﻿WEBVTT \r\n\r\nHost: Welcome."),
        }),
      ).content,
    ).toBe("WEBVTT \r\n\r\nHost: Welcome.");
  });

  it("accepts exactly 900000 bytes and refuses one more, before reading the type", () => {
    const fits = new Uint8Array(900_000).fill(0x61);
    expect(valueOf(upload({ bytes: fits })).content).toHaveLength(900_000);
    const over = new Uint8Array(900_001).fill(0x61);
    expect(refusalOf(upload({ bytes: over }))).toBe("too_large");
    expect(
      refusalOf(
        upload({ bytes: over, filename: "plan.pdf", mediaType: "x/y" }),
      ),
    ).toBe("too_large");
  });

  it("refuses an empty file, a whitespace file and a byte-order-mark-only file", () => {
    expect(refusalOf(upload({ bytes: new Uint8Array() }))).toBe(
      "empty_content",
    );
    expect(refusalOf(upload({ bytes: encoder.encode(" \n\t\r\n") }))).toBe(
      "empty_content",
    );
    expect(
      refusalOf(upload({ bytes: Uint8Array.from([0xef, 0xbb, 0xbf]) })),
    ).toBe("empty_content");
  });

  it("refuses a control character in the file", () => {
    expect(
      refusalOf(upload({ bytes: encoder.encode("Host: Wel\u0007come.") })),
    ).toBe("invalid_text");
  });

  it("refuses a bad kind or title before looking at the file", () => {
    expect(refusalOf(upload({ kind: "chat_thread" }))).toBe("invalid_request");
    expect(refusalOf(upload({ title: "  " }))).toBe("invalid_request");
    expect(
      refusalOf(
        upload({ kind: "org_chart", filename: "plan.pdf", mediaType: "x/y" }),
      ),
    ).toBe("invalid_request");
  });

  it.each([
    ["missing bytes", { bytes: undefined }],
    ["bytes that are not a byte array", { bytes: "Host: Welcome." }],
    ["bytes that are a plain array", { bytes: [72, 105] }],
    ["a missing file name", { filename: undefined }],
    ["a file name that is not a string", { filename: 42 }],
    ["a missing media type", { mediaType: undefined }],
    ["a media type that is not a string", { mediaType: null }],
  ])(
    "answers %s as an unsupported file instead of throwing",
    (_l, overrides) => {
      expect(
        refusalOf(
          parseMemberContextUpload({
            kind: "note",
            title: "Kickoff call",
            bytes: encoder.encode("Host: Welcome."),
            filename: "kickoff.md",
            mediaType: "text/markdown",
            ...overrides,
          }),
        ),
      ).toBe("unsupported_file");
    },
  );

  it("keeps the decoded text exactly, with its line endings", () => {
    expect(
      valueOf(
        upload({
          bytes: encoder.encode("Host: Welcome.\r\nClient: Thanks.\r\n"),
        }),
      ).content,
    ).toBe("Host: Welcome.\r\nClient: Thanks.\r\n");
  });

  it("normalizes the title of an upload", () => {
    expect(valueOf(upload({ title: "  Kickoff    call " })).title).toBe(
      "Kickoff call",
    );
  });
});
