import { describe, expect, it } from "vitest";

import {
  clientContextSourceGroups,
  contextItemCallRefusalReasons,
  contextItemDailyByteCap,
  contextItemDailyItemCap,
  contextItemKinds,
  contextItemMaximumBytes,
  contextItemMaximumParts,
  contextItemMaximumSegments,
  contextItemPartMaximumCharacters,
  contextItemReceivingLifetimeHours,
  contextItemRefusalReasons,
  contextItemSegmentMaximumCharacters,
  contextItemSegmentMode,
  contextItemSegmentModes,
  contextItemSourceGroups,
  contextItemStatuses,
  isContextItemKind,
  normalizeConnectorContextItemPart,
  provenaContextSourceGroups,
  type ConnectorContextItemPartInput,
} from "../src/index.js";

const now = new Date("2026-11-29T12:00:00.000Z");

function part(
  overrides: Partial<Record<keyof ConnectorContextItemPartInput, unknown>> = {},
): ConnectorContextItemPartInput {
  return {
    kind: "note",
    sourceGroup: "slack",
    originLabel: "Slack · Hiring",
    title: "Hiring note",
    partIndex: 1,
    partCount: 1,
    content: "A short note.",
    idempotencyKey: "call-1",
    ...overrides,
  };
}

describe("context item vocabulary", () => {
  it("pins the seven kinds the database checks", () => {
    expect(contextItemKinds).toStrictEqual([
      "document",
      "job_description",
      "meeting_transcript",
      "chat_thread",
      "email_thread",
      "org_chart",
      "note",
    ]);
    expect(Object.isFrozen(contextItemKinds)).toBe(true);
    expect(isContextItemKind("note")).toBe(true);
    expect(isContextItemKind("Note")).toBe(false);
    expect(isContextItemKind(null)).toBe(false);
  });

  it("maps every kind to a segment mode, lines for transcripts and threads", () => {
    for (const kind of contextItemKinds) {
      expect(["lines", "paragraphs"]).toContain(contextItemSegmentMode(kind));
    }
    expect(Object.keys(contextItemSegmentModes).sort()).toStrictEqual(
      [...contextItemKinds].sort(),
    );
    for (const kind of [
      "meeting_transcript",
      "chat_thread",
      "email_thread",
      "org_chart",
    ] as const) {
      expect(contextItemSegmentMode(kind)).toBe("lines");
    }
    for (const kind of ["document", "job_description", "note"] as const) {
      expect(contextItemSegmentMode(kind)).toBe("paragraphs");
    }
  });

  it("joins the six client groups to the three Provena-side groups", () => {
    expect(provenaContextSourceGroups).toStrictEqual([
      "member_upload",
      "member_paste",
      "role_intake",
    ]);
    expect(contextItemSourceGroups).toStrictEqual([
      ...clientContextSourceGroups,
      ...provenaContextSourceGroups,
    ]);
    expect(contextItemSourceGroups).toHaveLength(9);
  });

  it("pins the states and refusal reasons the database checks", () => {
    expect(contextItemStatuses).toStrictEqual([
      "receiving",
      "complete",
      "refused",
      "redacted",
    ]);
    expect(contextItemRefusalReasons).toStrictEqual(["duplicate", "too_large"]);
    expect(contextItemCallRefusalReasons).toStrictEqual([
      "source_not_allowed",
      "limit_reached",
      "too_large",
    ]);
  });

  it("names every limit once", () => {
    expect(contextItemPartMaximumCharacters).toBe(100_000);
    expect(contextItemMaximumBytes).toBe(900_000);
    expect(contextItemMaximumParts).toBe(50);
    expect(contextItemMaximumSegments).toBe(20_000);
    expect(contextItemSegmentMaximumCharacters).toBe(10_000);
    expect(contextItemReceivingLifetimeHours).toBe(24);
    expect(contextItemDailyItemCap).toBe(200);
    expect(contextItemDailyByteCap).toBe(25_000_000);
  });
});

describe("normalizeConnectorContextItemPart", () => {
  it("accepts a single part and leaves the text untouched", () => {
    const content = "  Indented line\r\n\r\nSecond  paragraph \t\n";
    const result = normalizeConnectorContextItemPart(part({ content }), now);
    expect(result).toStrictEqual({
      ok: true,
      value: {
        kind: "note",
        sourceGroup: "slack",
        originLabel: "Slack · Hiring",
        title: "Hiring note",
        sourceUrl: null,
        sourceDatedOn: null,
        itemKey: null,
        partIndex: 1,
        partCount: 1,
        content,
        idempotencyKey: "call-1",
      },
    });
  });

  it("normalizes the title and origin label like the stored form", () => {
    const result = normalizeConnectorContextItemPart(
      part({
        title: "  Ｈiring \t\n thread  ",
        originLabel: "Google Drive  ·  Hiring",
      }),
      now,
    );
    expect(result.ok && result.value.title).toBe("Hiring thread");
    expect(result.ok && result.value.originLabel).toBe("Google Drive · Hiring");
  });

  it("counts the part limit in characters, so 100000 pass and 100001 do not", () => {
    expect(
      normalizeConnectorContextItemPart(
        part({ content: "a".repeat(100_000) }),
        now,
      ).ok,
    ).toBe(true);
    expect(
      normalizeConnectorContextItemPart(
        part({ content: "a".repeat(100_001) }),
        now,
      ),
    ).toStrictEqual({ ok: false, code: "too_large" });
  });

  it("counts an astral character as one, as the database does", () => {
    expect(
      normalizeConnectorContextItemPart(
        part({ content: "😀".repeat(100_000) }),
        now,
      ).ok,
    ).toBe(true);
    expect(
      normalizeConnectorContextItemPart(
        part({ content: "😀".repeat(100_001) }),
        now,
      ),
    ).toStrictEqual({ ok: false, code: "too_large" });
  });

  it("rejects a lone surrogate, which no database text can hold", () => {
    expect(
      normalizeConnectorContextItemPart(part({ content: "abc\ud800def" }), now),
    ).toStrictEqual({ ok: false, code: "invalid_request" });
    expect(
      normalizeConnectorContextItemPart(part({ title: "abc\udc00" }), now),
    ).toStrictEqual({ ok: false, code: "invalid_request" });
  });

  it("reports an invalid field before a too-large text", () => {
    expect(
      normalizeConnectorContextItemPart(
        part({ content: "a".repeat(100_001), kind: "memo" }),
        now,
      ),
    ).toStrictEqual({ ok: false, code: "invalid_request" });
  });

  it.each([
    ["an unknown kind", { kind: "memo" }],
    ["a non-string kind", { kind: 3 }],
    ["a Provena-side source group", { sourceGroup: "member_paste" }],
    ["an unknown source group", { sourceGroup: "sharepoint" }],
    ["an empty origin label", { originLabel: "   " }],
    ["an origin label over 200 characters", { originLabel: "o".repeat(201) }],
    [
      "an origin label with a control character",
      { originLabel: "Sl\u0007ack" },
    ],
    ["an empty title", { title: "" }],
    ["a title over 300 characters", { title: "t".repeat(301) }],
    ["a missing title", { title: undefined }],
    ["a link that is not https", { sourceUrl: "http://files.example.test/a" }],
    ["a link with a space", { sourceUrl: "https://files.example.test/a b" }],
    [
      "a link over 2048 characters",
      { sourceUrl: `https://a.test/${"p".repeat(2048)}` },
    ],
    ["a non-string link", { sourceUrl: 4 }],
    ["a date that is not ISO", { sourceDatedOn: "11/20/2026" }],
    ["a date that is not on the calendar", { sourceDatedOn: "2026-02-30" }],
    ["a date before 1990", { sourceDatedOn: "1989-12-31" }],
    ["a date more than a day ahead", { sourceDatedOn: "2026-12-01" }],
    ["a part index of zero", { partIndex: 0, partCount: 2, itemKey: "k" }],
    [
      "a part index above the count",
      { partIndex: 3, partCount: 2, itemKey: "k" },
    ],
    ["a fractional part index", { partIndex: 1.5, partCount: 2, itemKey: "k" }],
    ["a part count of zero", { partCount: 0 }],
    ["a part count above fifty", { partCount: 51, itemKey: "k" }],
    ["an item key on a single part", { itemKey: "k" }],
    ["no item key on a multipart item", { partCount: 2 }],
    ["an item key with a space", { partCount: 2, itemKey: "a key" }],
    [
      "an item key over 200 characters",
      { partCount: 2, itemKey: "k".repeat(201) },
    ],
    ["a non-string item key on a single part", { itemKey: 7 }],
    ["an idempotency key with a space", { idempotencyKey: "a key" }],
    ["a missing idempotency key", { idempotencyKey: undefined }],
    ["an empty text", { content: "" }],
    ["a text of only whitespace", { content: " \n\t " }],
    ["a text of only a byte-order mark", { content: "﻿" }],
    ["a control character in the text", { content: "abc\u0007def" }],
    ["a C1 control character in the text", { content: "abc\u0085def" }],
    ["a NUL in the text", { content: "abc\u0000def" }],
    ["a non-string text", { content: 12 }],
  ])("rejects %s", (_name, overrides) => {
    expect(
      normalizeConnectorContextItemPart(part(overrides), now),
    ).toStrictEqual({
      ok: false,
      code: "invalid_request",
    });
  });

  it("accepts the edges of every range", () => {
    const result = normalizeConnectorContextItemPart(
      part({
        title: "t".repeat(300),
        originLabel: "o".repeat(200),
        sourceUrl: `https://a.test/${"p".repeat(2048 - "https://a.test/".length)}`,
        sourceDatedOn: "2026-11-30",
        partIndex: 50,
        partCount: 50,
        itemKey: "k".repeat(200),
        idempotencyKey: "i".repeat(200),
        content: "﻿Alpha\r\nBeta\r",
      }),
      now,
    );
    expect(result.ok).toBe(true);
    expect(
      normalizeConnectorContextItemPart(
        part({ sourceDatedOn: "1990-01-01" }),
        now,
      ).ok,
    ).toBe(true);
    expect(
      normalizeConnectorContextItemPart(
        part({ sourceDatedOn: "2026-12-01" }),
        now,
      ).ok,
    ).toBe(false);
  });

  it("keeps a multipart item's key and position", () => {
    const result = normalizeConnectorContextItemPart(
      part({ partIndex: 2, partCount: 3, itemKey: "thread-key" }),
      now,
    );
    expect(result.ok && result.value.itemKey).toBe("thread-key");
    expect(result.ok && result.value.partIndex).toBe(2);
    expect(result.ok && result.value.partCount).toBe(3);
  });
});
