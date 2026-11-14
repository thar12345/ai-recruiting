// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  isJsonContentType,
  maximumTurnRequestBodyBytes,
  readTurnRequest,
} from "./turn-request";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const valid = {
  conversationId: null,
  focus: null,
  idempotencyKey: id(1),
  message: "Which roles do I have?",
  retryOfTurnId: null,
};

const post = (body: BodyInit | null, headers: HeadersInit = {}) =>
  new Request("https://app.example.test/api/chat/turns", {
    body,
    headers,
    method: "POST",
  });
const json = (value: unknown) => post(JSON.stringify(value));

describe("readTurnRequest", () => {
  it("reads a new message, a focused message and a retry", async () => {
    expect(await readTurnRequest(json(valid))).toEqual({
      ok: true,
      request: valid,
    });
    const focused = {
      ...valid,
      focus: { companyId: id(2), roleId: id(3) },
    };
    expect(await readTurnRequest(json(focused))).toEqual({
      ok: true,
      request: focused,
    });
    const retry = {
      ...valid,
      conversationId: id(4),
      message: null,
      retryOfTurnId: id(5),
    };
    expect(await readTurnRequest(json(retry))).toEqual({
      ok: true,
      request: retry,
    });
  });

  it.each([
    ["an unknown key", { ...valid, extra: 1 }],
    ["a missing key", { ...valid, idempotencyKey: undefined }],
    ["a bad idempotency key", { ...valid, idempotencyKey: "nope" }],
    ["an empty message", { ...valid, message: "" }],
    ["a message of the wrong type", { ...valid, message: 7 }],
    [
      "a message over 8000 characters",
      { ...valid, message: "a".repeat(8_001) },
    ],
    ["a bad conversation id", { ...valid, conversationId: "nope" }],
    ["a focus without a company", { ...valid, focus: { roleId: id(3) } }],
    [
      "a focus with an extra key",
      { ...valid, focus: { companyId: id(2), roleId: null, extra: 1 } },
    ],
    ["an array", [valid]],
    ["null", null],
  ])("refuses %s", async (_name, body) => {
    expect(await readTurnRequest(json(body))).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("counts characters, not UTF-16 units, against the message limit", async () => {
    const emoji = "\u{1F600}".repeat(8_000);
    expect((await readTurnRequest(json({ ...valid, message: emoji }))).ok).toBe(
      true,
    );
    expect(
      (await readTurnRequest(json({ ...valid, message: `${emoji}a` }))).ok,
    ).toBe(false);
  });

  it("refuses text that is not JSON and bytes that are not UTF-8", async () => {
    expect(await readTurnRequest(post("{not json"))).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(
      await readTurnRequest(post(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]))),
    ).toEqual({ ok: false, reason: "invalid" });
    expect(await readTurnRequest(post(null))).toEqual({
      ok: false,
      reason: "invalid",
    });
  });

  it("refuses a body over 64 KiB, by length header or by streaming", async () => {
    const big = JSON.stringify({ ...valid, message: "a".repeat(70_000) });
    expect(await readTurnRequest(post(big))).toEqual({
      ok: false,
      reason: "too_large",
    });
    const lying = post(big, { "content-length": "100" });
    expect(await readTurnRequest(lying)).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(
      await readTurnRequest(post("{}", { "content-length": "999999" })),
    ).toEqual({ ok: false, reason: "too_large" });
    expect(
      await readTurnRequest(post("{}", { "content-length": "not a number" })),
    ).toEqual({ ok: false, reason: "invalid" });
  });

  it("accepts a body exactly at the limit", async () => {
    const padding = " ".repeat(
      maximumTurnRequestBodyBytes - JSON.stringify(valid).length,
    );
    const result = await readTurnRequest(post(JSON.stringify(valid) + padding));
    expect(result.ok).toBe(true);
  });
});

describe("isJsonContentType", () => {
  it.each([
    ["application/json", true],
    ["application/json; charset=utf-8", true],
    ["Application/JSON;charset=UTF-8", true],
    ["application/json; charset=latin1", false],
    ["application/jsonp", false],
    ["text/plain", false],
    ["application/x-www-form-urlencoded", false],
    ["multipart/form-data; boundary=x", false],
    ["", false],
    [null, false],
  ])("%j is %s", (value, expected) => {
    expect(isJsonContentType(value)).toBe(expected);
  });
});
