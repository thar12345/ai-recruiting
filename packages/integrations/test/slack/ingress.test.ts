import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  parseSlackRequest,
  readBoundedBody,
  verifySlackSignature,
} from "../../src/slack/ingress/index.ts";

const secret = "synthetic-signing-secret";
const now = new Date("2026-09-22T12:00:00.000Z");
const nowSeconds = String(Math.floor(now.getTime() / 1000));

function sign(timestamp: string, body: string, key = secret): string {
  return `v0=${createHmac("sha256", key).update(`v0:${timestamp}:${body}`).digest("hex")}`;
}

describe("verifySlackSignature", () => {
  const bodyText = '{"type":"url_verification","challenge":"abc"}';
  const body = new TextEncoder().encode(bodyText);

  it("accepts a fresh, correctly signed body", () => {
    expect(
      verifySlackSignature(
        secret,
        { signature: sign(nowSeconds, bodyText), timestamp: nowSeconds },
        body,
        now,
      ),
    ).toEqual({ ok: true });
  });

  it("refuses missing headers before hashing", () => {
    expect(
      verifySlackSignature(
        secret,
        { signature: null, timestamp: nowSeconds },
        body,
        now,
      ),
    ).toEqual({ ok: false, reason: "missing_headers" });
    expect(
      verifySlackSignature(
        secret,
        { signature: "v0=abc", timestamp: "" },
        body,
        now,
      ),
    ).toEqual({ ok: false, reason: "missing_headers" });
  });

  it("refuses a timestamp outside the five-minute window in either direction", () => {
    const stale = String(Number(nowSeconds) - 301);
    const future = String(Number(nowSeconds) + 301);
    const edge = String(Number(nowSeconds) - 300);
    expect(
      verifySlackSignature(
        secret,
        { signature: sign(stale, bodyText), timestamp: stale },
        body,
        now,
      ),
    ).toEqual({ ok: false, reason: "stale_timestamp" });
    expect(
      verifySlackSignature(
        secret,
        { signature: sign(future, bodyText), timestamp: future },
        body,
        now,
      ),
    ).toEqual({ ok: false, reason: "stale_timestamp" });
    expect(
      verifySlackSignature(
        secret,
        { signature: sign(edge, bodyText), timestamp: edge },
        body,
        now,
      ),
    ).toEqual({ ok: true });
    expect(
      verifySlackSignature(
        secret,
        { signature: "v0=abc", timestamp: "not-a-number" },
        body,
        now,
      ),
    ).toEqual({ ok: false, reason: "stale_timestamp" });
  });

  it("refuses a signature made with another secret, over another body, or of another length", () => {
    expect(
      verifySlackSignature(
        secret,
        {
          signature: sign(nowSeconds, bodyText, "other-secret"),
          timestamp: nowSeconds,
        },
        body,
        now,
      ),
    ).toEqual({ ok: false, reason: "bad_signature" });
    expect(
      verifySlackSignature(
        secret,
        { signature: sign(nowSeconds, `${bodyText} `), timestamp: nowSeconds },
        body,
        now,
      ),
    ).toEqual({ ok: false, reason: "bad_signature" });
    expect(
      verifySlackSignature(
        secret,
        { signature: "v0=short", timestamp: nowSeconds },
        body,
        now,
      ),
    ).toEqual({ ok: false, reason: "bad_signature" });
  });
});

describe("parseSlackRequest", () => {
  it("classifies a URL verification and an event callback from JSON", () => {
    expect(
      parseSlackRequest({
        contentType: "application/json; charset=utf-8",
        rawBody: JSON.stringify({ type: "url_verification", challenge: "abc" }),
      }),
    ).toEqual({
      kind: "url_verification",
      payload: { type: "url_verification", challenge: "abc" },
    });

    const parsed = parseSlackRequest({
      contentType: "application/json",
      rawBody: JSON.stringify({
        type: "event_callback",
        event_id: "Ev0SYNTH1",
        event_time: 1_758_542_400,
        team_id: "T0PROVENA",
        is_ext_shared_channel: true,
        event: {
          type: "member_left_channel",
          user: "U0WARP1",
          channel: "C0SHARED1",
          team: "T0WARP",
        },
      }),
    });
    expect(parsed.kind).toBe("event_callback");
    if (parsed.kind !== "event_callback") throw new Error("unreachable");
    expect(parsed.payload.event_id).toBe("Ev0SYNTH1");
    expect(parsed.payload.event.type).toBe("member_left_channel");
  });

  it("classifies block actions and view submissions from the form payload", () => {
    const blockActions = {
      type: "block_actions",
      trigger_id: "123.456.synthetic",
      user: { id: "U0WARP1", team_id: "T0WARP" },
      team: { id: "T0PROVENA" },
      channel: { id: "C0SHARED1" },
      message: { ts: "1758542400.000100" },
      actions: [{ action_id: "submission.approve.v1", value: "ref.synthetic" }],
      is_ext_shared_channel: true,
    };
    const form = new URLSearchParams({ payload: JSON.stringify(blockActions) });
    const parsed = parseSlackRequest({
      contentType: "application/x-www-form-urlencoded",
      rawBody: form.toString(),
    });
    expect(parsed.kind).toBe("block_actions");
    if (parsed.kind !== "block_actions") throw new Error("unreachable");
    expect(parsed.payload.trigger_id).toBe("123.456.synthetic");
    expect(parsed.payload.actions[0]?.value).toBe("ref.synthetic");

    const viewSubmission = {
      type: "view_submission",
      user: { id: "U0WARP1", team_id: "T0WARP" },
      team: { id: "T0PROVENA" },
      view: {
        id: "V0SYNTH1",
        callback_id: "submission.pass_modal.v1",
        private_metadata: "ref.synthetic",
        state: {
          values: {
            pass_reasons: {
              reasons: {
                type: "checkboxes",
                selected_options: [{ value: "too_senior" }],
              },
            },
            pass_note: { note: { type: "plain_text_input", value: null } },
          },
        },
      },
    };
    const submitted = parseSlackRequest({
      contentType: "application/x-www-form-urlencoded; charset=utf-8",
      rawBody: new URLSearchParams({
        payload: JSON.stringify(viewSubmission),
      }).toString(),
    });
    expect(submitted.kind).toBe("view_submission");
    if (submitted.kind !== "view_submission") throw new Error("unreachable");
    expect(submitted.payload.view.callback_id).toBe("submission.pass_modal.v1");
  });

  it("names why a request is unknown without throwing", () => {
    expect(
      parseSlackRequest({ contentType: "text/plain", rawBody: "hello" }),
    ).toEqual({
      kind: "unknown",
      reason: "unsupported_content_type",
      type: null,
    });
    expect(
      parseSlackRequest({
        contentType: "application/json",
        rawBody: "{not json",
      }),
    ).toEqual({ kind: "unknown", reason: "body_not_json", type: null });
    expect(
      parseSlackRequest({
        contentType: "application/json",
        rawBody: JSON.stringify({ type: "app_rate_limited" }),
      }),
    ).toEqual({
      kind: "unknown",
      reason: "unrecognised_type",
      type: "app_rate_limited",
    });
    expect(
      parseSlackRequest({
        contentType: "application/json",
        rawBody: JSON.stringify({ type: "url_verification" }),
      }),
    ).toEqual({
      kind: "unknown",
      reason: "schema_rejected",
      type: "url_verification",
    });
    expect(
      parseSlackRequest({
        contentType: "application/x-www-form-urlencoded",
        rawBody: "command=%2Fprovena",
      }),
    ).toEqual({ kind: "unknown", reason: "payload_missing", type: null });
    expect(
      parseSlackRequest({
        contentType: "application/x-www-form-urlencoded",
        rawBody: new URLSearchParams({
          payload: JSON.stringify({ type: "shortcut", callback_id: "x" }),
        }).toString(),
      }),
    ).toEqual({
      kind: "unknown",
      reason: "unrecognised_type",
      type: "shortcut",
    });
    expect(parseSlackRequest({ contentType: null, rawBody: "" })).toEqual({
      kind: "unknown",
      reason: "unsupported_content_type",
      type: null,
    });
  });
});

describe("readBoundedBody", () => {
  function request(
    body: string | Uint8Array | null,
    headers: Record<string, string> = {},
  ) {
    return new Request("https://provena.example/api/slack/events", {
      method: "POST",
      body,
      headers,
    });
  }

  it("returns the exact bytes beside the decoded text", async () => {
    const result = await readBoundedBody(request("payload=%7B%7D"), 1024);
    expect(result).toEqual({
      ok: true,
      bytes: new TextEncoder().encode("payload=%7B%7D"),
      text: "payload=%7B%7D",
    });
  });

  it("answers an empty body without reading", async () => {
    expect(await readBoundedBody(request(null), 1024)).toEqual({
      ok: true,
      bytes: new Uint8Array(),
      text: "",
    });
  });

  it("refuses a declared or actual size over the limit", async () => {
    expect(
      await readBoundedBody(request("ab", { "content-length": "4096" }), 1024),
    ).toEqual({ ok: false, reason: "too_large" });
    expect(await readBoundedBody(request("a".repeat(1025)), 1024)).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(
      await readBoundedBody(request("a".repeat(1024)), 1024),
    ).toMatchObject({
      ok: true,
    });
  });

  it("refuses bytes that are not UTF-8", async () => {
    expect(
      await readBoundedBody(request(new Uint8Array([0xff, 0xfe, 0x41])), 1024),
    ).toEqual({ ok: false, reason: "invalid_utf8" });
  });
});
