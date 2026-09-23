# Slack integration — phase 0 contract sheet (SLK-01 / SLK-02)

Worktree: `/Users/tharsihanariyanayagam/code/provena/provena-os/.claude/worktrees/slack-build`
(branch `feat/slack-01-contracts` off `origin/main` `5ccd8d81`). Four agents work in
it at once on DISJOINT paths. Do not touch a path another lane owns. Do not commit.
Do not run `pnpm check` (the lead runs it); run your own package's vitest, eslint on
your files and `pnpm exec tsc --noEmit -p <package>` where a package has a tsconfig.

Planning sources (read the parts you need):

- Requirements (K1–K19, sections A–J): docs are Claude Docs; the essentials are below.
- Spike code you may copy from: `scripts/local/slack-connect-spike-core.ts` in the
  sibling worktree `.claude/worktrees/slack-spike` (signature verification, form
  encoding, card/modal Block Kit, `readPassSubmission`). It is a script; the product
  code must live in the packages named here.

## Names everyone must use

### Domain (`packages/domain/src/slack/`, lane A)

- `slackDecisionKinds = ["approve", "pass"] as const`, `SlackDecisionKind`.
- Fixed Pass reasons, in order, code → label:
  `too_senior` "Too senior", `too_junior` "Too junior",
  `not_right_background` "Not the right background",
  `compensation_mismatch` "Compensation mismatch", `location` "Location".
  Standing pick: `already_known` "We already know this person" (always last).
  A Role Brain anti-pattern option is `brain:<itemId>` with the Brain's own label.
  `parsePassReasonCode(value)` → `{kind:"fixed",code} | {kind:"already_known"} | {kind:"brain",itemId} | null`.
- `readPassSubmission({ reasons: string[], note: string })` →
  `{ ok: true, value: { reasons, note, alreadyKnown } } | { ok: false, errors: { pass_reasons: "Pick a reason or tell us why below." } }`.
  Empty = no reasons AND btrim(note) === "". Note max 4000 chars (refuse longer with `pass_note` error "Keep it under 4,000 characters.").
- `slackTaskKinds = ["post_approval_intro","client_passed","pending_client_chase","submission_delivery_failed","slack_channel_unhealthy"] as const`.
- `composeTaskSentence(kind, input)` returning the verbatim sentences:
  - post_approval_intro: `{company} approved {candidate} — send the intro`
  - client_passed: `{company} passed on {candidate} — {reason}` (reason = first picked reason's label, lowercased first letter)
  - pending_client_chase: `{candidate}'s card has waited {days} days — chase {company}`
  - submission_delivery_failed: `Could not deliver {candidate}'s card — {reason}` (reason from health reason label)
  - slack_channel_unhealthy: `{company}'s Slack channel needs attention — {reason}`
- `slackChannelHealthReasons = ["bot_removed","archived","client_disconnected","token_invalid"] as const`
  with labels: "bot removed", "channel archived", "client disconnected", "token invalid"; and the OS sentences:
  bot_removed "Provena's bot was removed from the channel.", archived "The channel was archived in Slack.",
  client_disconnected "{company} disconnected from the channel.", token_invalid "Slack refused the bot's token: {code}."
- `slackInviteStates = ["sent","accepted","declined","expired"] as const`.
- `submissionDeliveryHoldReasons = ["no_channel","channel_unhealthy","gate_off"] as const`.
- `slackChannelRequestStatuses = ["requested","created","failed"] as const`.
- Chase template: `Hi {hmFirstName}, {candidateName} has been waiting for a decision since {date}. Could you take a look when you get a moment?`
- Intro template: `Hi {candidateFirstName}, good news — {company} would like to meet you. You can pick a time that suits you here: {schedulingLink}. Looking forward to it, {cplFirstName}`
- Transcript chunking rule (pure): `chunkTranscript(lines: {author, at, body}[], limit = 4000)` → string[] chunks, each chunk ≤ limit chars, never splitting a line unless a single line exceeds the limit (then split at limit with "…"); first chunk headed `Email thread with {candidate}, as of {date}`, later chunks headed `(continued, n of m)`.
- `packages/domain/src/index.ts` exports all of it.

### Action reference (lane A, in `packages/application/src/slack-action-reference.ts`, since domain has no node:crypto)

- `signActionReference({ submissionId, nonce, expiresAt }, secret)` → base64url string of `submissionId.nonce.expiresAtEpochSeconds.hmacHex` where hmac = HMAC-SHA256(secret, `${submissionId}.${nonce}.${expiresAt}`).
- `verifyActionReference(reference, secret, now)` → `{ ok:true, submissionId, nonce } | { ok:false, reason: "malformed"|"bad_signature"|"expired" }` (constant-time compare).

### Application port (lane A, `packages/application/src/slack-port.ts`)

```ts
export type SlackCallFailure = Readonly<{
  ok: false;
  error: string;
  retryAfterSeconds?: number;
}>;
export type SlackResult<T> =
  Readonly<{ ok: true; value: T }> | SlackCallFailure;
export type SlackPort = Readonly<{
  authTest(): Promise<
    SlackResult<{
      teamId: string;
      enterpriseId: string | null;
      botUserId: string;
      teamName: string | null;
    }>
  >;
  createPrivateChannel(input: {
    name: string;
  }): Promise<SlackResult<{ channelId: string }>>;
  inviteSharedByEmail(input: {
    channelId: string;
    email: string;
  }): Promise<SlackResult<{ inviteId: string }>>;
  inviteSharedByUserIds(input: {
    channelId: string;
    userIds: readonly string[];
  }): Promise<SlackResult<{ inviteId: string }>>;
  inviteMembers(input: {
    channelId: string;
    userIds: readonly string[];
  }): Promise<SlackResult<Record<string, never>>>;
  getChannelInfo(input: { channelId: string }): Promise<
    SlackResult<{
      isPrivate: boolean;
      isExtShared: boolean;
      isArchived: boolean;
      sharedTeamIds: readonly string[];
      name: string | null;
    }>
  >;
  unarchiveChannel(input: {
    channelId: string;
  }): Promise<SlackResult<Record<string, never>>>;
  listThreadReplies(input: {
    channelId: string;
    threadTs: string;
    cursor?: string;
  }): Promise<
    SlackResult<{
      messages: readonly SlackThreadMessage[];
      nextCursor: string | null;
    }>
  >;
  getUserInfo(input: { userId: string }): Promise<
    SlackResult<{
      teamId: string | null;
      isStranger: boolean;
      displayName: string | null;
      realName: string | null;
    }>
  >;
  listTeamUsers(input: { teamId: string; cursor?: string }): Promise<
    SlackResult<{
      users: readonly {
        userId: string;
        displayName: string | null;
        title: string | null;
      }[];
      nextCursor: string | null;
    }>
  >;
  postMessage(input: {
    channelId: string;
    text: string;
    blocks?: readonly unknown[];
    threadTs?: string;
    metadata?: { eventType: string; eventPayload: Record<string, string> };
  }): Promise<SlackResult<{ ts: string }>>;
  updateMessage(input: {
    channelId: string;
    ts: string;
    text: string;
    blocks?: readonly unknown[];
  }): Promise<SlackResult<{ ts: string }>>;
  postEphemeral(input: {
    channelId: string;
    userId: string;
    text: string;
  }): Promise<SlackResult<Record<string, never>>>;
  openView(input: {
    triggerId: string;
    view: unknown;
  }): Promise<SlackResult<{ viewId: string }>>;
  getPermalink(input: {
    channelId: string;
    ts: string;
  }): Promise<SlackResult<{ permalink: string }>>;
  findChannelByName(input: {
    name: string;
  }): Promise<SlackResult<{ channelId: string | null }>>; // conversations.list types private_channel, for crash recovery
}>;
export type SlackThreadMessage = Readonly<{
  ts: string;
  userId: string | null;
  botId: string | null;
  text: string;
  edited: boolean;
  threadTs: string | null;
  files: readonly {
    name: string;
    mimetype: string | null;
    permalink: string | null;
  }[];
}>;
```

- `packages/application/src/slack-fakes.ts`: `createFakeSlackPort(script?)` where every method succeeds with deterministic values by default and `script` can force a failure per method (`{ createPrivateChannel: { ok:false, error:"name_taken" } }`) and record calls in `calls: {method, input}[]`. Errors to cover: `name_taken`, `channel_not_found`, `invalid_auth`, `ratelimited` (with retryAfterSeconds), `msg_too_long`, `user_not_found`.
- `unavailableSlackPort`: every method returns `{ ok:false, error:"provider_not_configured" }`.
- Exported from `packages/application/src/index.ts`.

### Contracts (lane B, `packages/contracts/src/`)

- `outbox-events.ts`: register, all on lane `"interactive"`, schemaVersion 1, envelopes following the existing pattern (`companyId` required, `roleId`/`candidacyId` nullable where the aggregate has none, `recordId` = the aggregate id, `outboxEventId`, `correlationId`, `causationId`):
  - `provena/slack-channel.provision.requested.v1` (aggregate `slack_channel_request`, recordId = request id, companyId required)
  - `provena/slack-channel.invite.requested.v1` (aggregate `slack_channel`, recordId = channel id; payload also `inviteKind: "email" | "user"`, no addresses)
  - `provena/slack-channel.check.requested.v1` (aggregate `slack_channel`, recordId = channel id)
  - `provena/submission.delivery.requested.v1` (aggregate `submission`, recordId = submission id, companyId/roleId/candidacyId required)
  - `provena/submission.card.update.requested.v1` (aggregate `submission`, recordId = submission id; payload `reason: "decision" | "withdrawn"`)
    Name constants exported like `triageReplySendRequestedEventName`. Update the partition test. `findUnsafeEventValues` must reject any body/text.
- `slack-payloads.ts` (zod, all `.passthrough()` off — strict on what we read, tolerant of extra keys via `.loose()`/passthrough as the repo convention dictates; check how instantly-webhooks.ts does it):
  - `slackUrlVerificationSchema` `{type:"url_verification", challenge}`
  - `slackEventCallbackSchema` `{type:"event_callback", event_id, event_time, team_id, is_ext_shared_channel?, event: slackEventSchema}`
  - `slackEventSchema`: discriminated on `type`: `message` (with optional `subtype` in `["message_changed","message_deleted","channel_join","channel_leave","channel_archive","channel_unarchive","bot_message","thread_broadcast"]` and the fields `channel, ts, thread_ts?, user?, user_team?, team?, bot_id?, text?, files?[]{name,mimetype,permalink}, message?{...}, previous_message?{ts,...}, deleted_ts?, edited?{ts}`), `member_joined_channel`, `member_left_channel` (`user, channel, team?`), `channel_archive`, `channel_unarchive`, `channel_shared`, `channel_unshared` (`channel, previously_connected_team_id?, is_ext_shared`), `shared_channel_invite_accepted/approved/declined/received` (`invite{id}, channel{id}, accepting_user?/invite? etc. — read only ids`). Unknown event types parse into `{type: string}` passthrough so the processor can finalise `informational`.
  - `slackBlockActionsSchema` `{type:"block_actions", trigger_id, user{id, team_id?, username?, name?}, team{id}|null, channel?{id}, message?{ts}, actions[{action_id, block_id?, value?}], is_ext_shared_channel?, enterprise?{id}}`
  - `slackViewSubmissionSchema` `{type:"view_submission", trigger_id?, user{...}, team, view{id, callback_id, private_metadata?, state{values: Record<blockId, Record<actionId, {type, value?, selected_options?[{value}]}>>}}}`
  - `slackInteractionPayloadSchema` = discriminated union of the two plus a passthrough `{type: string}` fallback.
  - Web API response schemas: `slackApiErrorSchema {ok:false,error}`, and for each port method the success shape (auth.test, conversations.create, conversations.inviteShared, conversations.invite, conversations.info, conversations.unarchive, conversations.replies, users.info, users.list, chat.postMessage, chat.update, chat.postEphemeral, views.open, chat.getPermalink, conversations.list).
  - Constants: `slackApproveActionId = "submission.approve.v1"`, `slackPassActionId = "submission.pass.v1"`, `slackApproveModalCallbackId = "submission.approve_modal.v1"`, `slackPassModalCallbackId = "submission.pass_modal.v1"`, block/action ids `pass_reasons/reasons`, `pass_note/note`, `approve_note/note`.
  - `maximumSlackRequestBodyBytes = 64 * 1024`.
  - Fixtures under `packages/contracts/test/fixtures/slack/*.json`: one per payload shape, synthetic ids (T0PROVENA/T0WARP/U…/C…), no real names. Tests parse each fixture and reject a tampered one.
- Export from `packages/contracts/src/index.ts`.

### Integrations (lane C, `packages/integrations/src/slack/`)

- `ingress/` (web-importable): `verifySlackSignature(secret, {signature,timestamp}, rawBody, now)` (constant time, 300 s window; port from the spike), `parseSlackRequest({ contentType, rawBody })` → `{ kind:"url_verification"|"event_callback"|"block_actions"|"view_submission"|"unknown", payload }` using the contracts schemas (form-encoded `payload=` for interactivity), `readBoundedBody(request, maxBytes)` (copy the Instantly handler's approach; returns `{ bytes, text } | { tooLarge:true } | { invalidUtf8:true }`).
- `interactive/` (web-importable; the ONLY execution the web app does): `createSlackInteractive({ botToken, fetchApi })` exposing `openView` and `postEphemeral` over the same client; plus re-exports of the window and private-reply composers.
- `execution/` (workflows-only): `createSlackClient({ botToken, fetchApi, recordCall? })` implementing `SlackPort` from `@provena/application`: every call `POST https://slack.com/api/<method>` form-encoded (nested values JSON-stringified — the spike's `encodeSlackForm`), `Authorization: Bearer`, parse with the contracts response schemas, map `{ok:false,error}` to `SlackCallFailure`, on HTTP 429 return `{ok:false,error:"ratelimited",retryAfterSeconds}` (no internal retry), never log the token. `recordCall({method, ok, error, elapsedMs})` optional hook.
- `compose/`: `card.ts` (`composeSubmissionCard(input)` → `{ text, blocks }` for pending; `composeDecidedCard(input, decision)`; `composeWithdrawnCard(input)`), `transcript.ts` (uses domain `chunkTranscript`), `windows.ts` (`composeApproveView(reference, {candidateName, roleTitle, cplFirstName})`, `composePassView(reference, {candidateName, brainAntiPatterns:[{itemId,label}]})` ordering: brain first, fixed five, already_known last), `private-replies.ts` (the four SL19–SL22 strings: "Only the client decides on a candidate. If {company} told you their decision, record it in Provena OS." / "{candidate} was already approved by {name}." | "{candidate} was already passed on by {name}." / "Provena withdrew {candidate}. No decision is needed." / "Provena could not record that just now. Please try again in a minute."), thread lines ("Approved. {cplFirstName} will send the intro from here." / "Passed. Thank you, the reason is recorded." / "Withdrawn by Provena. No action needed.").
  Card copy per screens: context `{roleTitle} · submitted by {cplFirstName} at Provena`; name bold + headline line (omitted when null); note; `<url|LinkedIn>` or `No LinkedIn on file`; buttons `Approve intro` (primary) / `Pass` with `value` = the action reference; message `metadata` `{ event_type: "provena_submission", event_payload: { nonce } }`. Decided line: `✅ *Approved* by <@U…> · {date}` / `⛔ *Passed* by <@U…> · {date} · {reason labels joined ", "}` / `⏹ *Withdrawn* by Provena · {date}`. Plain-text fallback `{candidate} for {roleTitle}` (+ `: approved|passed|withdrawn`).
- `manifest.yaml` at `packages/integrations/src/slack/manifest.yaml`: the spike's manifest with `users:read.email` removed and `REQUEST_URL` placeholders; comment that env-specific URLs are injected at setup.
- `package.json` exports: `./slack/ingress`, `./slack/interactive`, `./slack/execution`, `./slack/compose`.
- Tests: vitest per module; the client tested with an injected fetch (form body asserted, 429 mapping, error mapping, no token in any thrown/returned value).
- Do NOT add `@slack/*` dependencies.

### Config and boundaries (lane D)

- `packages/config/src/internal/runtime-env.ts`: `SLACK_CLIENT_APPROVAL_ENABLED` (exact-`1` helper, both apps), `SLACK_SIGNING_SECRET` (web, optional string, non-empty when present), `SLACK_BOT_TOKEN` (both apps, optional string). Add to `WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES` / `WORKFLOWS_RUNTIME_ENVIRONMENT_NAMES`; surface as `slackClientApprovalEnabled: boolean`, `slackSigningSecret?: string`, `slackBotToken?: string` on the parsed configs (follow how `triageReplySendEnabled`/`instantlyApiKey` are surfaced).
- Cross-field rule: with the gate on, both secrets must be present on web and the token on workflows (mirror the Instantly "configure both or neither" style if one exists; otherwise a readiness-level check).
- `provider-free-test.ts`: blank all three. `test.ts`: no change unless needed.
- Readiness: web and workflows readiness report `slackClientApprovalEnabled` the way `sendingReleaseEnabled` is reported (find where and mirror).
- `packages/config/scripts/verify-environment-access.ts`: whatever inventory it needs so the gate passes; keep the spike script's entries.
- `.env.example`: the three names with a comment (gate off by default; both secrets from the Slack app; never commit values).
- ESLint / boundaries: in `apps/web/eslint.config.mjs` the web allowlist must permit `@provena/integrations/slack/ingress` AND `@provena/integrations/slack/interactive` (and `slack/compose`) and refuse `slack/execution`; update `scripts/architecture/verify-boundaries.ts` fixtures so `slack/interactive` allowed in web is a real case and `slack/execution` refused remains. Root `eslint.config.mjs` needs no change (`@slack/**` stays banned in domain/contracts/application/database).
- Tests for the config package (vitest) covering the new names and blanking.

## Rules reminders

- No `any`, no broad casts; runtime schemas at boundaries; every string the OS renders will later live in `en.json` (compose strings are Slack-side constants and stay in code).
- Comments explain non-obvious rationale only. No TODOs.
- Match neighbouring code's idiom exactly (look at `packages/contracts/src/instantly-webhooks.ts`, `packages/application/src/sending-reply-port.ts` or similar, `packages/integrations/src/outreach/instantly/*`, `packages/config/src/internal/runtime-env.ts`).
- Report back: files created/changed, commands run with results, anything you had to decide that the sheet did not settle.
