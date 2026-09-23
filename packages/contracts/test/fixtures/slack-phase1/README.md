# Phase 1 signed Slack fixtures

These are **sanitized synthetic reconstructions**, not captured requests. The
SLK-00 spike recorded identifiers, lengths, outcomes and timings; it did not
retain raw request bodies or original Slack signatures. These files must not be
cited as verbatim sandbox traffic or as proof that a human gate passed.

The payload shapes come from the existing synthetic contract fixtures in
`../slack/`: `event-invite-accepted`, `event-member-joined`,
`block-actions-approve`, and `block-actions-pass`. The event and interaction
families correspond to the spike paths documented in
`docs/plans/slack/HANDOFF.md` and implemented by
`scripts/local/slack-connect-spike-core.ts` on the spike branch. Every identity,
address, token, trigger identifier and message is synthetic. No original secret,
private payload or real person's card was read to create this corpus.

Each JSON document stores an exact UTF-8 HTTP `body`, its `contentType`, the
`X-Slack-Request-Timestamp` value, and `X-Slack-Signature`. The signatures were
created solely for these reconstructed bytes with this public test-only key:

```text
synthetic-slack-phase1-fixture-key
```

The signature is `v0=` followed by the lowercase hexadecimal HMAC-SHA256 of
`v0:<timestamp>:<body>`. The fixed timestamp is `1790064000`; tests freeze their
clock there. JSON bodies deliberately contain whitespace and a trailing newline;
button bodies use URL-encoded forms containing Unicode message text. Parsing and
re-serializing a body, or changing its form encoding, invalidates its signature.
The signatures are stored vectors: replay tests do not sign the requests at run
time. A change to a body requires an intentional new signature.

The route replay test runs the production request handler with injected stores
and a fake interactive client. It verifies byte integrity, stale/wrong-key
rejection, duplicate event acknowledgement and phase-1 SL22 button refusal.
The processor replay test runs the real Inngest processor with a fake claimed
inbox and verifies invitation/member routing and duplicate-wake handling.
Neither test proves PostgreSQL deduplication or contacts Slack. Database
foundation/acceptance evidence and HG-1/HG-2 records remain separate requirements.
