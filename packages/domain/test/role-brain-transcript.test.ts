import { describe, expect, it } from "vitest";

import {
  parseTranscriptPaste,
  parseTranscriptUpload,
  transcriptMaximumBytes,
  transcriptMaximumLineCharacters,
  transcriptMaximumLines,
  transcriptUploadExtensions,
  transcriptUploadMediaTypes,
} from "../src/role-brain-transcript.ts";

const encoder = new TextEncoder();

describe("Role Brain transcript parsing", () => {
  it("shares the media types each upload extension may declare", () => {
    expect(Object.keys(transcriptUploadMediaTypes)).toStrictEqual([
      ...transcriptUploadExtensions,
    ]);
    expect(transcriptUploadMediaTypes[".md"]).toStrictEqual([
      "text/markdown",
      "text/plain",
    ]);
    expect(transcriptUploadMediaTypes[".txt"]).toStrictEqual(["text/plain"]);
    expect(transcriptUploadMediaTypes[".vtt"]).toStrictEqual(["text/vtt"]);
    expect(Object.isFrozen(transcriptUploadMediaTypes)).toBe(true);
  });

  it("cannot be widened by an importer of the media type lists", () => {
    for (const extension of transcriptUploadExtensions) {
      const types = transcriptUploadMediaTypes[extension];
      expect(Object.isFrozen(types)).toBe(true);
      expect(() => (types as string[]).push("application/pdf")).toThrow(
        TypeError,
      );
      expect(() => {
        (types as string[])[0] = "application/pdf";
      }).toThrow(TypeError);
    }
    expect(() => {
      (transcriptUploadMediaTypes as Record<string, readonly string[]>)[
        ".pdf"
      ] = ["application/pdf"];
    }).toThrow(TypeError);
    expect(transcriptUploadMediaTypes[".md"]).toStrictEqual([
      "text/markdown",
      "text/plain",
    ]);
  });

  it("normalizes CRLF, preserves stable one-based lines, and extracts speakers", async () => {
    const result = await parseTranscriptPaste(
      "CPL: What makes this role important?\r\nHiring manager: Growth.\r\n",
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      byteCount: 63,
      parserVersion: 1,
      sourceKind: "granola_paste",
    });
    expect(result.value.normalizedText).toBe(
      "CPL: What makes this role important?\nHiring manager: Growth.\n",
    );
    expect(
      result.value.lines.map(({ lineNumber, speakerLabel, text }) => ({
        lineNumber,
        speakerLabel,
        text,
      })),
    ).toEqual([
      {
        lineNumber: 1,
        speakerLabel: "CPL",
        text: "What makes this role important?",
      },
      { lineNumber: 2, speakerLabel: "Hiring manager", text: "Growth." },
      { lineNumber: 3, speakerLabel: null, text: "" },
    ]);
    expect(result.value.contentChecksum).toMatch(/^[0-9a-f]{64}$/u);
    expect(
      new Set(result.value.lines.map((line) => line.contentChecksum)).size,
    ).toBe(3);
  });

  it("parses WebVTT cues into immutable timing and voice anchors", async () => {
    const result = await parseTranscriptUpload({
      bytes: encoder.encode(
        "WEBVTT\n\n00:00:01.000 --> 00:00:03.500\n<v Alex>We need a staff engineer.\n\n2\n00:00:04.000 --> 00:00:06.000\nRemote in Canada.\n",
      ),
      filename: "intake.vtt",
      mediaType: "text/vtt",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.lines).toMatchObject([
      {
        lineNumber: 1,
        speakerLabel: "Alex",
        startedOffsetMs: 1_000,
        text: "We need a staff engineer.",
      },
      {
        lineNumber: 2,
        speakerLabel: null,
        startedOffsetMs: 4_000,
        text: "Remote in Canada.",
      },
    ]);
  });

  it.each([
    {
      code: "unsupported_file",
      input: {
        bytes: encoder.encode("hello"),
        filename: "intake.pdf",
        mediaType: "application/pdf",
      },
    },
    {
      code: "unsupported_file",
      input: {
        bytes: encoder.encode("hello"),
        filename: "intake.md",
        mediaType: "text/vtt",
      },
    },
    {
      code: "invalid_filename",
      input: {
        bytes: encoder.encode("hello"),
        filename: "../intake.txt",
        mediaType: "text/plain",
      },
    },
    {
      code: "binary",
      input: {
        bytes: encoder.encode("hello\u0000world"),
        filename: "intake.txt",
        mediaType: "text/plain",
      },
    },
    {
      code: "invalid_utf8",
      input: {
        bytes: new Uint8Array([0xc3, 0x28]),
        filename: "intake.txt",
        mediaType: "text/plain",
      },
    },
    {
      code: "malformed_vtt",
      input: {
        bytes: encoder.encode("WEBVTT\n\nnot a cue"),
        filename: "intake.vtt",
        mediaType: "text/vtt",
      },
    },
  ])("rejects $code upload input", async ({ code, input }) => {
    await expect(parseTranscriptUpload(input)).resolves.toEqual({
      error: { code },
      ok: false,
    });
  });

  it("rejects empty, oversized, overlong, and excessive-line input without truncation", async () => {
    await expect(parseTranscriptPaste(" \n\t")).resolves.toEqual({
      error: { code: "empty" },
      ok: false,
    });
    await expect(
      parseTranscriptPaste("x".repeat(transcriptMaximumBytes + 1)),
    ).resolves.toEqual({
      error: { code: "too_large" },
      ok: false,
    });
    await expect(
      parseTranscriptPaste("x".repeat(transcriptMaximumLineCharacters + 1)),
    ).resolves.toEqual({ error: { code: "line_too_long" }, ok: false });
    await expect(
      parseTranscriptPaste(
        Array.from({ length: transcriptMaximumLines + 1 }, () => "x").join(
          "\n",
        ),
      ),
    ).resolves.toEqual({ error: { code: "too_many_lines" }, ok: false });
  });

  it("accepts Unicode Markdown with its declared MIME", async () => {
    const result = await parseTranscriptUpload({
      bytes: encoder.encode("## Context\nHiring manager: Montréal équipe"),
      filename: "intake.md",
      mediaType: "text/markdown; charset=utf-8",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.extension).toBe(".md");
    expect(result.value.lines[1]).toMatchObject({
      speakerLabel: "Hiring manager",
      text: "Montréal équipe",
    });
  });
});
