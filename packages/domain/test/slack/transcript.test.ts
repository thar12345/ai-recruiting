import { describe, expect, it } from "vitest";

import {
  chunkTranscript,
  slackTranscriptChunkLimit,
  type SlackTranscriptLine,
} from "../../src/index.js";

const candidate = "Priya Shah";
const date = "22 September 2026";
const firstHeader = `Email thread with ${candidate}, as of ${date}`;

function line(author: string, at: string, body: string): SlackTranscriptLine {
  return { author, at, body };
}

const thread = [
  line(
    "Sarah Chen",
    "18 Sep 09:12",
    "Hi Priya, Warp is hiring one senior SDR.",
  ),
  line("Priya Shah", "18 Sep 14:03", "Thanks Sarah, happy to hear more."),
  line("Sarah Chen", "19 Sep 08:40", "Great — are you free Thursday?"),
];

/** A small deterministic generator so the shape tests are repeatable. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function headerOf(chunk: string): string {
  return chunk.split("\n\n", 1)[0] ?? "";
}

function partsOf(chunk: string): string[] {
  return chunk.split("\n\n").slice(1);
}

describe("chunkTranscript", () => {
  it("puts a short thread in one message under its header", () => {
    expect(chunkTranscript({ candidate, date, lines: thread })).toStrictEqual([
      [
        firstHeader,
        "Sarah Chen · 18 Sep 09:12\nHi Priya, Warp is hiring one senior SDR.",
        "Priya Shah · 18 Sep 14:03\nThanks Sarah, happy to hear more.",
        "Sarah Chen · 19 Sep 08:40\nGreat — are you free Thursday?",
      ].join("\n\n"),
    ]);
    expect(slackTranscriptChunkLimit).toBe(4_000);
  });

  it("posts the header alone for an empty thread", () => {
    expect(chunkTranscript({ candidate, date, lines: [] })).toStrictEqual([
      firstHeader,
    ]);
  });

  it("never breaks a line that fits, and heads later messages as continued", () => {
    const limit = 130;
    const chunks = chunkTranscript({ candidate, date, lines: thread }, limit);

    expect(chunks).toHaveLength(3);
    expect(headerOf(chunks[0] ?? "")).toBe(firstHeader);
    expect(headerOf(chunks[1] ?? "")).toBe("(continued, 2 of 3)");
    expect(headerOf(chunks[2] ?? "")).toBe("(continued, 3 of 3)");
    expect(chunks.flatMap(partsOf)).toStrictEqual(
      thread.map((entry) => `${entry.author} · ${entry.at}\n${entry.body}`),
    );
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(limit);
  });

  it("splits only a line longer than a message, marking the cut", () => {
    const limit = 130;
    const long = line("Priya Shah", "20 Sep", "y".repeat(300));
    const chunks = chunkTranscript(
      { candidate, date, lines: [thread[0]!, long, thread[1]!] },
      limit,
    );
    const rendered = `${long.author} · ${long.at}\n${long.body}`;
    const pieces = chunks.flatMap(partsOf);

    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(limit);
    expect(pieces[0]).toBe(
      `${thread[0]!.author} · ${thread[0]!.at}\n${thread[0]!.body}`,
    );
    expect(pieces.at(-1)).toBe(
      `${thread[1]!.author} · ${thread[1]!.at}\n${thread[1]!.body}`,
    );
    const cut = pieces.slice(1, -1);
    expect(cut.length).toBeGreaterThan(1);
    for (const piece of cut.slice(0, -1))
      expect(piece.endsWith("…")).toBe(true);
    expect(cut.map((piece) => piece.replace(/…$/u, "")).join("")).toBe(
      rendered,
    );
  });

  it("does not cut between the halves of a surrogate pair", () => {
    const body = "😀".repeat(200);
    const chunks = chunkTranscript(
      { candidate, date, lines: [line("Priya Shah", "20 Sep", body)] },
      100,
    );

    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(100);
      expect(chunk).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u);
      expect(chunk).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u);
    }
  });

  it("reserves room for a two-digit chunk count", () => {
    const lines = Array.from({ length: 40 }, (_, index) =>
      line("Priya Shah", `${index}`, "z".repeat(60)),
    );
    const limit = 110;
    const chunks = chunkTranscript({ candidate, date, lines }, limit);

    expect(chunks.length).toBeGreaterThanOrEqual(10);
    for (const [index, chunk] of chunks.entries()) {
      expect(chunk.length).toBeLessThanOrEqual(limit);
      if (index > 0) {
        expect(headerOf(chunk)).toBe(
          `(continued, ${index + 1} of ${chunks.length})`,
        );
      }
    }
  });

  it("refuses a limit with no room for a line", () => {
    expect(() =>
      chunkTranscript({ candidate, date, lines: thread }, firstHeader.length),
    ).toThrow(RangeError);
  });

  // Whatever the thread, every message fits, the thread reads back whole in
  // order, and a line is cut only when it could not fit an empty message.
  it("holds its invariants across generated threads", () => {
    const random = seeded(7);
    for (let round = 0; round < 60; round += 1) {
      const limit = 90 + Math.floor(random() * 400);
      const count = Math.floor(random() * 12);
      const lines = Array.from({ length: count }, (_, index) =>
        line(
          index % 2 === 0 ? "Sarah Chen" : "Priya Shah",
          `${index}`,
          "b".repeat(1 + Math.floor(random() * 320)),
        ),
      );
      const chunks = chunkTranscript({ candidate, date, lines }, limit);

      expect(chunks.length).toBeGreaterThanOrEqual(1);
      expect(headerOf(chunks[0] ?? "")).toBe(firstHeader);
      for (const [index, chunk] of chunks.entries()) {
        expect(chunk.length).toBeLessThanOrEqual(limit);
        if (index > 0) {
          expect(headerOf(chunk)).toBe(
            `(continued, ${index + 1} of ${chunks.length})`,
          );
        }
      }

      const rendered = lines.map(
        (entry) => `${entry.author} · ${entry.at}\n${entry.body}`,
      );
      const pieces = chunks.flatMap(partsOf);
      expect(pieces.join("").replaceAll("…", "")).toBe(rendered.join(""));
      const whole = pieces.filter((piece) => !piece.endsWith("…"));
      for (const entry of rendered) {
        const roomInEmptyMessage = limit - firstHeader.length - 2;
        if (entry.length <= roomInEmptyMessage) {
          expect(whole).toContain(entry);
        }
      }
    }
  });
});
