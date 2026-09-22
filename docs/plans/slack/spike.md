# Slack Connect compatibility spike

**Status: not yet run.** This is the two-workspace test [ADR 0004](../../adr/0004-slack-connect-topology.md)
makes a launch blocker: with the Provena app installed in one Slack workspace
only, prove what a person in another workspace can do in a Slack Connect
channel. It answers the eleven questions S1–S11 in the Slack integration
requirements (Claude Doc, 22 September 2026) before any screens are drawn.

The spike is `scripts/local/slack-connect-spike.ts`, run by the owner against
two free Slack developer sandboxes. It writes nothing to Provena's database
and posts only synthetic content. Its record,
`.spike/slack-connect/records.jsonl`, carries identifiers, lengths and
outcomes: no message text, no display name beyond its first character, and no
unredacted address. Record the printed report in the evidence section below.

## What it proves

| Check | Question                                                                                                      | Proved by                                                                     |
| ----- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| S1    | The Approve and Pass modals open for a client-side person, an empty Pass is refused, a decision is recorded   | interactions from the client sandbox                                          |
| S2    | The OS can create the channel, add the bot and send the Connect invitation by email; the client can accept it | `create-channel`, then the accepted-invite event or `channel-info`            |
| S3    | Whether the client's Slack admins can block the app in shared channels, and what that looks like              | observed by hand in the client sandbox's admin settings, recorded with `mark` |
| S4    | Client-side clicks arrive with their workspace id                                                             | any external button press                                                     |
| S5    | Thread replies, edits and deletions from client-side people arrive as events                                  | three actions in the client sandbox                                           |
| S6    | The bot can edit its card after a decision and message a client-side person privately                         | the decision, then a second press on the decided card                         |
| S7    | We can look up a client-side person's name                                                                    | `lookup-user` on the client-side user id                                      |
| S8    | What arrives when the bot is removed, the channel archived or unshared                                        | three actions in Slack                                                        |
| S9    | How long one message can be                                                                                   | `measure-length`                                                              |
| S10   | The permissions the app was actually granted                                                                  | recorded from the API's response headers                                      |
| S11   | Everything above holds in a channel that is private on our side                                               | `channel-info` on the shared channel plus an external click in it             |

The Provena-side refusal (E6) is recorded too: a press from our own sandbox
must get a private "only the client decides" message and no modal.

## Before the run (about thirty minutes, needs a browser)

1. **Join the Slack Developer Program** at <https://api.slack.com/developer-program>
   with your Provena Slack account. It is free; Slack asks for a payment
   method on the account and does not charge it.
2. **Provision two sandboxes** from the program's dashboard: name one
   `provena-spike` and the other `warp-spike`. Each is an Enterprise org with
   one workspace and room for eight people. Slack Connect between sandboxes is
   supported.
3. **Add a second person to the Warp sandbox.** Invite a personal email of
   yours (or a colleague) to `warp-spike` as an ordinary member. This person
   plays the hiring manager; keep them signed in to `warp-spike` in a second
   browser or a private window so the two sides never share a session.
4. **Create the app in the Provena sandbox.** Start ngrok first so the URL
   exists:

   ```sh
   ngrok http 3999
   ```

   Copy the `https://….ngrok-free.app` address. Then at
   <https://api.slack.com/apps>, pick **Create New App → From a manifest**,
   choose the `provena-spike` workspace, paste
   `scripts/local/slack-connect-spike.manifest.yaml` with both `REQUEST_URL`
   occurrences replaced by that address, and create it.

5. **Install the app** to `provena-spike` from its **Install App** page.
6. **Put the two secrets in your shell**, in the terminal you will run the
   spike from, and nowhere else:

   ```sh
   export SLACK_BOT_TOKEN='xoxb-…'          # Install App → Bot User OAuth Token
   export SLACK_SIGNING_SECRET='…'          # Basic Information → Signing Secret
   ```

7. **Start the spike server** in that terminal, from the repository root:

   ```sh
   pnpm slack:connect-spike -- serve
   ```

   It prints `listening` with the Provena team id. Leave it running.

8. **Confirm Slack can reach it.** On the app's **Event Subscriptions** page,
   press **Retry** next to the Request URL; it must show **Verified**. Do the
   same check on **Interactivity & Shortcuts** by saving the page. If either
   fails, the ngrok address in the manifest is wrong or the server is not up.

Keep the server terminal visible: it prints one line per delivery, so you
can see each click and message land.

## The run (second terminal, same exports)

Set the same two `export` lines in the second terminal first.

1. **Create the client channel and send the invitation** (S2, S11). Use the
   hiring manager's email from step 3 and your own Provena-sandbox email so you
   can see the private channel:

   ```sh
   pnpm slack:connect-spike -- create-channel --name provena-warp \
     --invite-email <hiring-manager address> --member-email <your provena-spike address>
   ```

   Note the printed channel id (`C…`). In the hiring manager's inbox, open
   Slack's invitation and accept it into `warp-spike`. If Slack asks the
   Warp org to approve the connection, approve it as the Warp owner and note
   that it asked (S3). Then:

   ```sh
   pnpm slack:connect-spike -- channel-info --channel C…
   ```

   `isExtShared` must be `true` and `isPrivate` `true`.

2. **Post the first card** (S1, S4, S5, S6):

   ```sh
   pnpm slack:connect-spike -- post-card --channel C…
   ```

   Then, **as the hiring manager in `warp-spike`**:
   - press **Pass** and submit the window empty — it must show an error under
     Reasons and stay open;
   - tick a reason, type a line, and submit — the card must lose its buttons
     and read "Passed by …", and a bot line must appear in the thread;
   - press **Pass** or **Approve intro** again on the same card — you must get
     a private "already passed on" message only you can see;
   - reply in the card's thread, then **edit** that reply, then **delete** it.

3. **Post a second card and approve it**, as the hiring manager: press
   **Approve intro**, type a note, submit. The card must read "Approved by …".
4. **Press a button as yourself in `provena-spike`** on a fresh card (post a
   third). You must get the private "only the client decides" message and no
   window (E6).
5. **Look up the hiring manager** (S7). Their user id is in the server
   terminal's lines (`"from":"external"` deliveries carry it in the record; or
   copy it from their Slack profile → More → Copy member ID):

   ```sh
   pnpm slack:connect-spike -- lookup-user --user U…
   ```

6. **Measure message length** (S9). It posts and deletes probes of 4,000 to
   45,000 characters in the channel:

   ```sh
   pnpm slack:connect-spike -- measure-length --channel C…
   ```

7. **Break the channel three ways** (S8), watching the server terminal after
   each: as the Warp owner, disconnect `warp-spike` from the channel; as
   yourself, remove the Provena bot from the channel (`/kick @Provena`); then
   archive the channel.
8. **Record what you saw about admin controls** (S3), for example:

   ```sh
   pnpm slack:connect-spike -- mark --check S3 --outcome pass \
     --note "Warp org owner had to approve the connection; no app approval was asked"
   ```

   Use `--outcome blocked` if the Warp side could stop the app's buttons
   working, with a note saying which setting.

9. **Print the report** and paste it below:

   ```sh
   pnpm slack:connect-spike -- report
   ```

   Exit code 0 is a pass on all eleven; 1 is a fail or an incomplete run. The
   report also names the slowest acknowledgement in milliseconds; it must be
   well under Slack's three-second limit.

If a step fails, stop and keep the record: the failing line is the finding.
To start over, delete `.spike/slack-connect/` and create a new channel with a
different `--name`.

## Evidence

_To be filled in after the run: date, operator, repository commit, the
printed report, and the finding for each of S1–S11._
