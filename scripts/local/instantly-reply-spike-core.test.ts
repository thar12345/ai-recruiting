import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  sendingReplyAmbiguousCodes,
  sendingReplyRejectionCodes,
  type SendingReplyOutcome,
} from "@provena/application";

import {
  classifyReplyTransportFailure,
  discardResponses,
  executeReplySpike,
  guardedReplySend,
  matchReconciledReply,
  parseReplySpikeArguments,
  parseReplyToEmailResponse,
  redactAddress,
  replyBodyHash,
  replySpikeListAttempts,
  replySpikePlan,
  replyToEmailRequestBody,
  sendReplyToEmail,
  type ReplySpikeArguments,
  type SentEmail,
} from "./instantly-reply-spike-core.ts";
import { runReplySpikeCommand } from "./instantly-reply-spike.ts";

const mailbox = "sender@provena-mail.example";
const recipient = "operator.test@operator.example";
const crossMailbox = "other@provena-mail.example";
const inboundId = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const threadId = "0199a1b2-c3d4-7e5f-8a9b-aaaaaaaaaaaa";
const apiKey = "synthetic-instantly-key-never-printed";
const inboundSubject = "Quick question about the platform role";

function flags(extra: readonly string[] = []): string[] {
  return [
    "--mailbox",
    mailbox,
    "--reply-to-email-id",
    inboundId,
    "--confirm-operator-recipient",
    recipient,
    ...extra,
  ];
}

function parsed(extra: readonly string[] = []): ReplySpikeArguments {
  const result = parseReplySpikeArguments(flags(extra));
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error("unreachable");
  return result.value;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    status,
  });
}

type ProviderOptions = Readonly<{
  /** Store the lost-response send this many times (0: it never landed). */
  lostSendCopies?: number;
  crossMailboxStatus?: number;
  inboundFrom?: string;
  inboundMailbox?: string;
}>;

/** An in-memory Instantly: one inbound email, a sent store, a request log. */
function fakeProvider(options: ProviderOptions = {}) {
  const sent: Record<string, unknown>[] = [];
  const requests: { body?: unknown; method: string; url: string }[] = [];
  let replies = 0;
  let clock = Date.parse("2026-09-17T10:00:00.000Z");
  const now = () => new Date(clock);
  const fetchApi = async (input: string, init: RequestInit) => {
    const body =
      typeof init.body === "string"
        ? (JSON.parse(init.body) as unknown)
        : undefined;
    requests.push({ body, method: init.method ?? "GET", url: input });
    const url = new URL(input);
    assert.equal(
      new Headers(init.headers).get("authorization"),
      `Bearer ${apiKey}`,
    );
    if (
      init.method === "GET" &&
      url.pathname === `/api/v2/emails/${inboundId}`
    ) {
      return json({
        id: inboundId,
        thread_id: threadId,
        message_id: "<inbound@operator.example>",
        subject: inboundSubject,
        eaccount: options.inboundMailbox ?? mailbox,
        from_address_email: options.inboundFrom ?? recipient,
        body: { text: "Candidate reply body" },
      });
    }
    if (init.method === "POST" && url.pathname === "/api/v2/emails/reply") {
      replies += 1;
      clock += 1_000;
      const request = body as {
        body: { text: string };
        eaccount: string;
        subject: string;
      };
      if (request.eaccount !== mailbox) {
        return options.crossMailboxStatus === 200
          ? json({
              id: "0199a1b2-c3d4-7e5f-8a9b-0000000000cc",
              thread_id: threadId,
              message_id: "<cross@provena-mail.example>",
            })
          : json(
              { message: "account not in thread" },
              options.crossMailboxStatus ?? 400,
            );
      }
      const copies = replies === 2 ? (options.lostSendCopies ?? 1) : 1;
      const email = {
        id: `0199a1b2-c3d4-7e5f-8a9b-00000000000${String(replies)}`,
        thread_id: threadId,
        message_id: `<reply-${String(replies)}@provena-mail.example>`,
        subject: request.subject,
        eaccount: request.eaccount,
        timestamp_created: now().toISOString(),
        body: {
          html: request.body.text.replaceAll("\n", "<br/>"),
        },
      };
      for (let copy = 0; copy < copies; copy += 1) {
        sent.push({
          ...email,
          id: `${email.id.slice(0, -1)}${String(replies + copy * 5)}`,
        });
      }
      return json({ ...email, body: { text: request.body.text } });
    }
    if (init.method === "GET" && url.pathname === "/api/v2/emails") {
      assert.equal(url.searchParams.get("email_type"), "sent");
      assert.equal(url.searchParams.get("search"), `thread:${threadId}`);
      const items = sent.filter(
        (item) => item.eaccount === url.searchParams.get("eaccount"),
      );
      return json({ items });
    }
    return json({ message: "unexpected" }, 404);
  };
  return {
    fetchApi,
    now,
    replyRequests: () => replies,
    requests,
    sent,
  };
}

function waits() {
  const calls: number[] = [];
  return {
    calls,
    wait: (milliseconds: number) => {
      calls.push(milliseconds);
      return Promise.resolve();
    },
  };
}

const closedCodes: readonly string[] = [
  ...sendingReplyRejectionCodes,
  ...sendingReplyAmbiguousCodes,
];

function assertInClosedSet(outcome: SendingReplyOutcome) {
  if (outcome.outcome === "accepted") return;
  const set: readonly string[] =
    outcome.outcome === "rejected"
      ? sendingReplyRejectionCodes
      : sendingReplyAmbiguousCodes;
  assert.ok(set.includes(outcome.code), outcome.code);
}

describe("arguments and guards", () => {
  it("parses the operator's flags, lowercasing addresses", () => {
    const value = parsed([
      "--go",
      "--cross-mailbox",
      crossMailbox.toUpperCase(),
    ]);
    assert.deepEqual(value, {
      confirmedRecipient: recipient,
      crossMailbox,
      go: true,
      mailbox,
      replyToEmailId: inboundId,
    });
    assert.equal(parseReplySpikeArguments(["--", ...flags()]).ok, true);
    assert.equal(parsed().go, false);
  });

  it("refuses anything missing, unknown, repeated or self-referential", () => {
    for (const invalid of [
      [],
      flags().slice(2),
      flags().slice(0, 4),
      flags(["--execute"]),
      flags(["--go", "--go"]),
      flags(["--mailbox", mailbox]),
      flags(["--cross-mailbox", mailbox]),
      flags(["--cross-mailbox"]),
      flags(["--cross-mailbox", "--go"]),
      flags(["--cross-mailbox", "not-an-address"]),
      flags().map((value) => (value === inboundId ? "../../campaigns" : value)),
      flags().map((value) => (value === recipient ? mailbox : value)),
      flags().map((value) => (value === mailbox ? "sender" : value)),
    ]) {
      assert.equal(parseReplySpikeArguments(invalid).ok, false);
    }
  });

  it("previews without reading the key or making a request", async () => {
    const lines: string[] = [];
    let keyRead = false;
    let fetched = false;
    const code = await runReplySpikeCommand(flags(), {
      execute: () => {
        throw new Error("must not execute");
      },
      fetchApi: () => {
        fetched = true;
        throw new Error("must not fetch");
      },
      loadApiKey: () => {
        keyRead = true;
        return apiKey;
      },
      write: (line) => lines.push(line),
    });
    assert.equal(code, 0);
    assert.equal(keyRead, false);
    assert.equal(fetched, false);
    const output = lines.join("\n");
    assert.deepEqual(JSON.parse(output), replySpikePlan(parsed()));
    assert.match(output, /"phase": "preview"/u);
    assert.match(output, /"providerRequests": "none"/u);
    assert.doesNotMatch(output, /sender@|operator\.test@/u);
  });

  it("refuses invalid arguments and a missing key before any request", async () => {
    for (const [arguments_, key] of [
      [flags(["--bogus"]), apiKey],
      [flags(["--go"]), undefined],
      [flags(["--go"]), "   "],
    ] as const) {
      const lines: string[] = [];
      const code = await runReplySpikeCommand(arguments_, {
        execute: () => {
          throw new Error("must not execute");
        },
        fetchApi: () => {
          throw new Error("must not fetch");
        },
        loadApiKey: () => key,
        write: (line) => lines.push(line),
      });
      assert.equal(code, 2);
      assert.match(lines.join(""), /_no_requests/u);
    }
  });

  it("refuses to execute without --go even when called directly", async () => {
    const provider = fakeProvider();
    await assert.rejects(
      executeReplySpike(parsed(), {
        apiKey,
        fetchApi: provider.fetchApi,
        now: provider.now,
        runNonce: "run00001",
        wait: waits().wait,
      }),
      /reply_spike_go_required/u,
    );
    assert.equal(provider.requests.length, 0);
  });

  it("redacts addresses to one character and a top-level domain", () => {
    assert.equal(redactAddress("Jane.Doe@example.co.uk"), "J***@***.uk");
    assert.equal(redactAddress("nobody"), "<redacted>");
  });
});

describe("request shape", () => {
  it("builds emails.replyTo's ReplyToEmailRequest from the port request", () => {
    assert.deepEqual(
      replyToEmailRequestBody({
        bodyText: "Hello",
        eaccount: mailbox,
        replyToUuid: inboundId,
        subject: "Re: Hi",
      }),
      {
        eaccount: mailbox,
        reply_to_uuid: inboundId,
        subject: "Re: Hi",
        body: { text: "Hello" },
      },
    );
  });

  it("posts exactly that body to /emails/reply with the bearer key", async () => {
    const provider = fakeProvider();
    const outcome = await sendReplyToEmail(provider.fetchApi, apiKey, {
      bodyText: "Hello",
      eaccount: mailbox,
      replyToUuid: inboundId,
      subject: "Re: Hi",
    });
    assert.equal(outcome.outcome, "accepted");
    assert.deepEqual(provider.requests, [
      {
        body: {
          eaccount: mailbox,
          reply_to_uuid: inboundId,
          subject: "Re: Hi",
          body: { text: "Hello" },
        },
        method: "POST",
        url: "https://api.instantly.ai/api/v2/emails/reply",
      },
    ]);
  });
});

describe("response parsing", () => {
  it("reads the returned id, thread id and message id as accepted", () => {
    assert.deepEqual(
      parseReplyToEmailResponse(201, {
        id: "e1",
        thread_id: "t1",
        message_id: "<m1@x.example>",
      }),
      {
        emailId: "e1",
        messageId: "<m1@x.example>",
        outcome: "accepted",
        threadId: "t1",
      },
    );
  });

  it("treats an unreadable 2xx as ambiguous, never rejected", () => {
    for (const body of [
      undefined,
      null,
      [],
      { id: "e1", message_id: "m1" },
      { id: "", thread_id: "t1", message_id: "m1" },
      { id: "e1", thread_id: 7, message_id: "m1" },
    ]) {
      assert.deepEqual(parseReplyToEmailResponse(200, body), {
        code: "provider_response_malformed",
        outcome: "ambiguous",
      });
    }
  });

  it("maps HTTP statuses onto the port's closed sets", () => {
    const expected: readonly (readonly [number, string, string])[] = [
      [408, "ambiguous", "provider_timeout"],
      [425, "ambiguous", "provider_unavailable"],
      [500, "ambiguous", "provider_unavailable"],
      [503, "ambiguous", "provider_unavailable"],
      [429, "rejected", "provider_rate_limited"],
      [401, "rejected", "provider_unauthorized"],
      [403, "rejected", "provider_unauthorized"],
      [409, "rejected", "provider_conflict"],
      [400, "rejected", "provider_request_invalid"],
      [422, "rejected", "provider_request_invalid"],
      [302, "ambiguous", "provider_response_malformed"],
    ];
    for (const [status, outcome, code] of expected) {
      const result = parseReplyToEmailResponse(status, undefined);
      assert.deepEqual(result, { code, outcome }, String(status));
      assertInClosedSet(result);
      assert.ok(closedCodes.includes(code));
    }
  });

  it("treats transport failures as ambiguous", async () => {
    assert.deepEqual(
      classifyReplyTransportFailure(
        Object.assign(new Error("x"), { name: "TimeoutError" }),
      ),
      { code: "provider_timeout", outcome: "ambiguous" },
    );
    assert.deepEqual(classifyReplyTransportFailure(new TypeError("socket")), {
      code: "provider_unavailable",
      outcome: "ambiguous",
    });
    const unparseable = await sendReplyToEmail(
      () => Promise.resolve(new Response("not json", { status: 200 })),
      apiKey,
      {
        bodyText: "b",
        eaccount: mailbox,
        replyToUuid: inboundId,
        subject: "s",
      },
    );
    assert.deepEqual(unparseable, {
      code: "provider_response_malformed",
      outcome: "ambiguous",
    });
  });

  it("loses a response only after the provider has received the request", async () => {
    const provider = fakeProvider();
    const outcome = await sendReplyToEmail(
      discardResponses(provider.fetchApi),
      apiKey,
      {
        bodyText: "b",
        eaccount: mailbox,
        replyToUuid: inboundId,
        subject: "s",
      },
    );
    assert.deepEqual(outcome, {
      code: "provider_timeout",
      outcome: "ambiguous",
    });
    assert.equal(provider.replyRequests(), 1);
    assert.equal(provider.sent.length, 1);
  });
});

describe("reconcile matching", () => {
  const from = new Date("2026-09-17T10:00:00.000Z");
  const through = new Date("2026-09-17T10:10:00.000Z");
  const body = "Thanks for getting back to me.\n\nSecond line.";
  const item = (overrides: Partial<SentEmail> = {}): SentEmail => ({
    bodyHash: replyBodyHash(body),
    eaccount: mailbox,
    id: "e1",
    messageId: "<m1@x.example>",
    subject: "Re: Hi",
    threadId,
    timestampCreated: "2026-09-17T10:05:00.000Z",
    ...overrides,
  });
  const expected = {
    bodyHash: replyBodyHash(body),
    from,
    mailbox,
    subject: "Re: Hi",
    threadId,
    through,
  };

  it("hashes the HTML Instantly returns equal to the text that was sent", () => {
    assert.equal(
      replyBodyHash(
        "<div>Thanks for getting back to me.<br/><br/>Second  line.</div>",
      ),
      replyBodyHash(body),
    );
    // Verbatim from a live run on 2026-09-17: a reply submitted as `body.text`
    // comes back only as `body.html`, re-wrapped as a whole document with the
    // subject in `<title>` and the blank line flattened to one space.
    assert.equal(
      replyBodyHash(`<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8">
    <title>Re: Provena QA ordinary-day unfinished follow-up</title>
  </head>
  <body>
  Thanks for getting back to me. Second line.</body>
</html>`),
      replyBodyHash(body),
    );
    assert.notEqual(replyBodyHash("step 2"), replyBodyHash("step 4"));
  });

  it("matches on thread, subject, body hash, mailbox and window", () => {
    const match = matchReconciledReply([item()], expected);
    assert.equal(match.outcome, "matched");
  });

  it("does not match when any part of the key differs", () => {
    for (const other of [
      item({ threadId: "other-thread" }),
      item({ threadId: null }),
      item({ subject: "Re: Something else" }),
      item({ bodyHash: replyBodyHash("different body") }),
      item({ eaccount: crossMailbox }),
      item({ timestampCreated: "2026-09-17T09:59:59.999Z" }),
      item({ timestampCreated: "2026-09-17T10:10:00.001Z" }),
    ]) {
      assert.deepEqual(matchReconciledReply([other], expected), {
        outcome: "none",
      });
    }
  });

  it("reports two matching sends as a duplicate", () => {
    assert.deepEqual(
      matchReconciledReply([item(), item({ id: "e2" })], expected),
      { count: 2, outcome: "duplicate" },
    );
  });

  it("refuses a suppressed recipient, in any variant, before calling", async () => {
    const suppressed = new Set(["operator.test@operator.example"]);
    for (const variant of [
      "operator.test@operator.example",
      "OPERATOR.TEST@operator.example",
      "operator.test+replies@operator.example",
    ]) {
      let called = false;
      const result = await guardedReplySend(variant, suppressed, () => {
        called = true;
        return Promise.resolve({
          code: "provider_timeout",
          outcome: "ambiguous",
        });
      });
      assert.deepEqual(result, { outcome: "person_suppressed" });
      assert.equal(called, false);
    }
    const allowed = await guardedReplySend(
      "someone.else@operator.example",
      suppressed,
      () => Promise.resolve({ code: "provider_timeout", outcome: "ambiguous" }),
    );
    assert.equal(allowed.outcome, "called");
  });
});

describe("the six steps against a fake provider", () => {
  it("passes when the reply threads, reconciles once and suppression holds", async () => {
    const provider = fakeProvider({ crossMailboxStatus: 403 });
    const waited = waits();
    const report = await executeReplySpike(
      parsed(["--go", "--cross-mailbox", crossMailbox]),
      {
        apiKey,
        fetchApi: provider.fetchApi,
        now: provider.now,
        runNonce: "run00001",
        wait: waited.wait,
      },
    );
    assert.equal(report.verdict, "pass");
    assert.equal(report.fallbackDecision, "none");
    assert.deepEqual(report.findings, []);
    assert.deepEqual(
      report.steps.map((item) => [item.step, item.outcome]),
      [
        [1, "passed"],
        [2, "passed"],
        [3, "passed"],
        [4, "passed"],
        [5, "recorded"],
        [6, "passed"],
      ],
    );
    assert.deepEqual(report.steps[4]?.details, {
      providerOutcome: "rejected:provider_unauthorized",
    });
    assert.equal(report.replyRequestsSent, 3);
    assert.equal(provider.replyRequests(), 3);
    assert.equal(report.steps[5]?.details?.replyRequestsForStep, 0);
    const replyBodies = provider.requests
      .filter((request) => request.method === "POST")
      .map(
        (request) => request.body as { reply_to_uuid: string; subject: string },
      );
    assert.ok(
      replyBodies.every((request) => request.reply_to_uuid === inboundId),
    );
    assert.ok(
      replyBodies.every(
        (request) => request.subject === `Re: ${inboundSubject}`,
      ),
    );

    const printed = JSON.stringify(report);
    for (const secret of [
      apiKey,
      mailbox,
      recipient,
      crossMailbox,
      inboundSubject,
      "Thanks for getting back",
      "<reply-1@",
    ]) {
      assert.ok(!printed.includes(secret), secret);
    }
  });

  it("is incomplete without a cross mailbox and sends only two replies", async () => {
    const provider = fakeProvider();
    const report = await executeReplySpike(parsed(["--go"]), {
      apiKey,
      fetchApi: provider.fetchApi,
      now: provider.now,
      runNonce: "run00002",
      wait: waits().wait,
    });
    assert.equal(report.verdict, "incomplete");
    assert.equal(report.steps[4]?.outcome, "skipped");
    assert.equal(provider.replyRequests(), 2);
  });

  it("records a provider that accepts a cross-mailbox reply as a finding", async () => {
    const provider = fakeProvider({ crossMailboxStatus: 200 });
    const report = await executeReplySpike(
      parsed(["--go", "--cross-mailbox", crossMailbox]),
      {
        apiKey,
        fetchApi: provider.fetchApi,
        now: provider.now,
        runNonce: "run00003",
        wait: waits().wait,
      },
    );
    assert.equal(report.steps[4]?.outcome, "recorded");
    assert.deepEqual(report.steps[4]?.details, {
      emailId: "0199a1b2-c3d4-7e5f-8a9b-0000000000cc",
      providerOutcome: "accepted",
      threadId,
    });
    assert.deepEqual(report.findings, [
      "cross_mailbox_reply_accepted_by_provider",
    ]);
    assert.equal(report.verdict, "pass");
  });

  it("fails step 4 and records the copy-to-clipboard fallback when a lost reply cannot be found", async () => {
    const provider = fakeProvider({ lostSendCopies: 0 });
    const waited = waits();
    const report = await executeReplySpike(parsed(["--go"]), {
      apiKey,
      fetchApi: provider.fetchApi,
      now: provider.now,
      runNonce: "run00004",
      wait: waited.wait,
    });
    assert.equal(report.verdict, "fail");
    assert.equal(report.fallbackDecision, "copy_to_clipboard");
    assert.equal(report.steps[3]?.code, "lost_reply_not_reconciled");
    assert.equal(
      report.steps[3]?.details?.listAttempts,
      replySpikeListAttempts,
    );
    assert.equal(report.steps[3]?.details?.replyRequestsForStep, 1);
    assert.equal(waited.calls.length, replySpikeListAttempts - 1);
    assert.equal(provider.replyRequests(), 2);
  });

  it("leaves the fallback undecided when sent history cannot be read", async () => {
    const provider = fakeProvider();
    let lists = 0;
    const report = await executeReplySpike(parsed(["--go"]), {
      apiKey,
      fetchApi: (input, init) => {
        if (init.method === "GET" && input.includes("/emails?")) {
          lists += 1;
          // Step 3 reads history once; everything after it is unreadable.
          if (lists > 1) return Promise.resolve(json({ message: "down" }, 503));
        }
        return provider.fetchApi(input, init);
      },
      now: provider.now,
      runNonce: "run00007",
      wait: waits().wait,
    });
    assert.equal(report.steps[3]?.code, "list_unreadable");
    assert.equal(report.fallbackDecision, "undecided");
    assert.equal(provider.replyRequests(), 2);
  });

  it("fails step 4 when the lost reply appears twice in the thread", async () => {
    const provider = fakeProvider({ lostSendCopies: 2 });
    const report = await executeReplySpike(parsed(["--go"]), {
      apiKey,
      fetchApi: provider.fetchApi,
      now: provider.now,
      runNonce: "run00005",
      wait: waits().wait,
    });
    assert.equal(report.steps[3]?.outcome, "failed");
    assert.equal(report.steps[3]?.code, "duplicate_in_thread");
    assert.equal(report.fallbackDecision, "copy_to_clipboard");
  });

  it("sends nothing when the inbound email is not the operator's thread", async () => {
    for (const [options, code] of [
      [
        { inboundFrom: "real.candidate@elsewhere.example" },
        "operator_recipient_mismatch",
      ],
      [{ inboundMailbox: crossMailbox }, "inbound_mailbox_mismatch"],
    ] as const) {
      const provider = fakeProvider(options);
      const report = await executeReplySpike(parsed(["--go"]), {
        apiKey,
        fetchApi: provider.fetchApi,
        now: provider.now,
        runNonce: "run00006",
        wait: waits().wait,
      });
      assert.equal(report.verdict, "fail");
      assert.deepEqual(
        report.steps.map((item) => [item.step, item.outcome, item.code]),
        [[1, "failed", code]],
      );
      assert.equal(provider.replyRequests(), 0);
    }
  });

  it("the command exits 1 on anything but a pass and never prints the key", async () => {
    const provider = fakeProvider();
    const lines: string[] = [];
    const code = await runReplySpikeCommand(flags(["--go"]), {
      execute: (arguments_, dependencies) =>
        executeReplySpike(arguments_, {
          ...dependencies,
          now: provider.now,
          wait: waits().wait,
        }),
      fetchApi: provider.fetchApi,
      loadApiKey: () => apiKey,
      write: (line) => lines.push(line),
    });
    assert.equal(code, 1);
    assert.ok(!lines.join("\n").includes(apiKey));
    assert.match(lines.join("\n"), /"verdict": "incomplete"/u);
  });
});
