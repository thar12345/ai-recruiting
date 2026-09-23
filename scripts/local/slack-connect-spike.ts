/**
 * ADR 0004's owner-run Slack Connect compatibility spike. The runbook, the
 * order of the steps and the evidence record are in
 * `docs/plans/slack/spike.md`; the checks it derives are S1–S11 of the Slack
 * requirements. It runs only against two Slack developer sandboxes, reads
 * `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET` from the shell, never prints
 * them, and writes nothing to a database. Everything it observes goes to
 * `.spike/slack-connect/records.jsonl` as identifiers, lengths and outcomes.
 */
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildCardBlocks,
  buildSpikeReport,
  callSlackApi,
  handleEvent,
  handleInteraction,
  provenaRefusalObserved,
  redactAddress,
  redactName,
  spikeCheckIds,
  verifySlackSignature,
  type CardState,
  type EventEnvelope,
  type InteractionPayload,
  type SlackApiDependencies,
  type SpikeCheckId,
  type SpikeRecord,
} from "./slack-connect-spike-core.ts";

const usage = [
  "Usage: pnpm slack:connect-spike <command> [options]",
  "  serve [--port 3999]                  answer Slack at /api/slack/events (needs SLACK_SIGNING_SECRET)",
  "  create-channel --name <slug> --invite-email <client address> [--member-email <provena address>]",
  "  post-card --channel <id>             post the sample card and its transcript thread",
  "  channel-info --channel <id>          record sharing, privacy and archive state",
  "  lookup-user --user <id>              record what users.info returns for a person",
  "  measure-length --channel <id>        find the longest message the channel accepts",
  "  mark --check S3 --outcome pass|fail|blocked --note <text>",
  "  report                               print S1–S11 from the record",
  "All commands but serve, mark and report need SLACK_BOT_TOKEN.",
].join("\n");

const runDirectory = resolve(".spike", "slack-connect");
const recordsPath = resolve(runDirectory, "records.jsonl");
const identityPath = resolve(runDirectory, "identity.json");
const cardsPath = resolve(runDirectory, "cards.json");
const eventsRoute = "/api/slack/events";

/** Synthetic on purpose: the spike never posts a real candidate. */
const sampleCard = Object.freeze({
  roleTitle: "Senior Account Executive",
  candidateName: "Alex Sample",
  headline: "Account Executive at Example Co",
  note: "Interested. Currently at a Series B and wants to hear the comp band before a first call.",
  linkedinUrl: "https://www.linkedin.com/in/example",
  submittedBy: "the Provena CPL",
});

const sampleTranscript = Object.freeze([
  "*Provena · 12 Sep 09:02*\nHi Alex, we are helping a Series C fintech hire a senior AE. Worth a look?",
  "*Alex Sample · 12 Sep 14:40*\nInterested. I am at a Series B now. What is the comp band?",
  "*Provena · 12 Sep 15:05*\nHappy to share on a call. Does Thursday work?",
]);

const lengthProbes = Object.freeze([4_000, 12_000, 39_000, 40_000, 45_000]);

function ensureRunDirectory(): void {
  mkdirSync(runDirectory, { recursive: true });
}

function record(line: SpikeRecord): void {
  ensureRunDirectory();
  appendFileSync(recordsPath, `${JSON.stringify(line)}\n`, "utf8");
}

function readRecords(): SpikeRecord[] {
  if (!existsSync(recordsPath)) return [];
  return readFileSync(recordsPath, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as SpikeRecord);
}

type Identity = Readonly<{ teamId: string; botUserId: string }>;

function readIdentity(): Identity | null {
  if (!existsSync(identityPath)) return null;
  return JSON.parse(readFileSync(identityPath, "utf8")) as Identity;
}

function readCards(): Record<string, CardState> {
  if (!existsSync(cardsPath)) return {};
  return JSON.parse(readFileSync(cardsPath, "utf8")) as Record<
    string,
    CardState
  >;
}

function writeCards(cards: Record<string, CardState>): void {
  ensureRunDirectory();
  writeFileSync(cardsPath, JSON.stringify(cards, null, 2), "utf8");
}

function option(
  arguments_: readonly string[],
  name: string,
): string | undefined {
  const index = arguments_.indexOf(`--${name}`);
  if (index < 0) return undefined;
  const value = arguments_[index + 1];
  return value === undefined || value.startsWith("--") ? undefined : value;
}

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

function fail(code: string): number {
  write(JSON.stringify({ code, usage }));
  return 2;
}

function apiDependencies(): SlackApiDependencies | null {
  const botToken = process.env.SLACK_BOT_TOKEN?.trim() ?? "";
  if (botToken === "") return null;
  return {
    botToken,
    fetchApi: (input, init) => fetch(input, init),
    now: () => new Date(),
    record,
  };
}

/** `auth.test` once: the team id tells client from Provena and the bot id excludes our own posts. */
async function resolveIdentity(
  dependencies: SlackApiDependencies,
): Promise<Identity | null> {
  const existing = readIdentity();
  if (existing) return existing;
  const response = await callSlackApi(dependencies, "auth.test", {});
  if (!response.ok) return null;
  const identity: Identity = {
    teamId: String(response.team_id ?? ""),
    botUserId: String(response.user_id ?? ""),
  };
  ensureRunDirectory();
  writeFileSync(identityPath, JSON.stringify(identity, null, 2), "utf8");
  record({
    kind: "identity",
    ...identity,
    observedAt: new Date().toISOString(),
  });
  return identity;
}

async function serve(arguments_: readonly string[]): Promise<number> {
  const signingSecret = process.env.SLACK_SIGNING_SECRET?.trim() ?? "";
  if (signingSecret === "") return fail("slack_spike_signing_secret_missing");
  const dependencies = apiDependencies();
  if (!dependencies) return fail("slack_spike_bot_token_missing");
  const identity = await resolveIdentity(dependencies);
  if (!identity) return fail("slack_spike_auth_test_failed");
  const port = Number(option(arguments_, "port") ?? "3999");
  const seenEventIds = new Set<string>();

  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      void (async () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        if (request.method !== "POST" || request.url !== eventsRoute) {
          response.writeHead(404).end();
          return;
        }
        const signature = verifySlackSignature(
          signingSecret,
          {
            signature: request.headers["x-slack-signature"]?.toString() ?? null,
            timestamp:
              request.headers["x-slack-request-timestamp"]?.toString() ?? null,
          },
          rawBody,
          new Date(),
        );
        if (!signature.ok) {
          write(JSON.stringify({ rejected: signature.reason }));
          response.writeHead(401).end();
          return;
        }
        const contentType = request.headers["content-type"] ?? "";
        let result: Readonly<{ status: number; body: string }>;
        if (contentType.includes("application/json")) {
          const envelope = JSON.parse(rawBody) as EventEnvelope;
          result = handleEvent(
            {
              ownTeamId: identity.teamId,
              botUserId: identity.botUserId,
              now: () => new Date(),
              record,
              seenEventIds,
            },
            envelope,
          );
          write(
            JSON.stringify({
              received: envelope.type,
              event: envelope.event?.type ?? null,
              subtype: envelope.event?.subtype ?? null,
            }),
          );
        } else {
          const encoded = new URLSearchParams(rawBody).get("payload") ?? "{}";
          const payload = JSON.parse(encoded) as InteractionPayload;
          const cards = readCards();
          result = await handleInteraction(
            {
              ...dependencies,
              ownTeamId: identity.teamId,
              cardContent: sampleCard,
              cards: {
                get: (reference) => cards[reference],
                put: (card) => {
                  cards[card.reference] = card;
                  writeCards(cards);
                },
              },
            },
            payload,
          );
          write(
            JSON.stringify({
              received: payload.type,
              from:
                payload.user?.team_id === identity.teamId
                  ? "provena"
                  : "external",
            }),
          );
        }
        response
          .writeHead(result.status, {
            "content-type": "application/json; charset=utf-8",
          })
          .end(result.body);
      })().catch((error: unknown) => {
        write(
          JSON.stringify({
            code: "slack_spike_request_failed",
            message: error instanceof Error ? error.message : "unknown",
          }),
        );
        if (!response.headersSent) response.writeHead(500).end();
      });
    });
  });

  await new Promise<void>((done) => server.listen(port, done));
  write(
    JSON.stringify({
      listening: port,
      route: eventsRoute,
      team: identity.teamId,
      records: recordsPath,
    }),
  );
  await new Promise<void>((done) => {
    process.on("SIGINT", () => server.close(() => done()));
    process.on("SIGTERM", () => server.close(() => done()));
  });
  return 0;
}

async function createChannel(arguments_: readonly string[]): Promise<number> {
  const name = option(arguments_, "name");
  const inviteEmail = option(arguments_, "invite-email");
  const memberEmail = option(arguments_, "member-email");
  if (!name || !inviteEmail)
    return fail("slack_spike_create_channel_arguments_missing");
  const dependencies = apiDependencies();
  if (!dependencies) return fail("slack_spike_bot_token_missing");
  if (!(await resolveIdentity(dependencies)))
    return fail("slack_spike_auth_test_failed");

  const created = await callSlackApi(dependencies, "conversations.create", {
    name,
    is_private: true,
  });
  const channel = created.channel as
    Readonly<{ id: string; is_private?: boolean }> | undefined;
  if (!created.ok || !channel) {
    write(
      JSON.stringify({
        code: "slack_spike_create_channel_failed",
        error: created.error ?? null,
      }),
    );
    return 1;
  }
  if (memberEmail) {
    const member = await callSlackApi(dependencies, "users.lookupByEmail", {
      email: memberEmail,
    });
    const user = member.user as Readonly<{ id: string }> | undefined;
    if (member.ok && user) {
      await callSlackApi(dependencies, "conversations.invite", {
        channel: channel.id,
        users: user.id,
      });
    }
  }
  const invite = await callSlackApi(
    dependencies,
    "conversations.inviteShared",
    {
      channel: channel.id,
      emails: [inviteEmail],
      external_limited: false,
    },
  );
  record({
    kind: "channel_created",
    channelId: channel.id,
    isPrivate: channel.is_private === true,
    inviteOk: invite.ok,
    inviteId: invite.ok ? String(invite.invite_id ?? "") : null,
    inviteError: invite.ok ? null : (invite.error ?? "unknown_error"),
    invitedEmail: redactAddress(inviteEmail),
    observedAt: new Date().toISOString(),
  });
  write(
    JSON.stringify({
      channel: channel.id,
      isPrivate: channel.is_private === true,
      inviteSent: invite.ok,
      inviteError: invite.ok ? null : invite.error,
      next: invite.ok
        ? "Accept the invitation from the client sandbox's inbox, then run channel-info."
        : "Check the scopes and the client address, then rerun create-channel with a new --name.",
    }),
  );
  return invite.ok ? 0 : 1;
}

async function postCard(arguments_: readonly string[]): Promise<number> {
  const channelId = option(arguments_, "channel");
  if (!channelId) return fail("slack_spike_channel_missing");
  const dependencies = apiDependencies();
  if (!dependencies) return fail("slack_spike_bot_token_missing");
  if (!(await resolveIdentity(dependencies)))
    return fail("slack_spike_auth_test_failed");

  const reference = randomUUID();
  const posted = await callSlackApi(dependencies, "chat.postMessage", {
    channel: channelId,
    text: `${sampleCard.candidateName} for ${sampleCard.roleTitle}`,
    blocks: buildCardBlocks(reference, sampleCard),
    unfurl_links: false,
  });
  const messageTs = posted.ok ? String(posted.ts ?? "") : "";
  if (!posted.ok || messageTs === "") {
    write(
      JSON.stringify({
        code: "slack_spike_post_card_failed",
        error: posted.error ?? null,
      }),
    );
    return 1;
  }
  let transcriptOk = true;
  for (const message of sampleTranscript) {
    const reply = await callSlackApi(dependencies, "chat.postMessage", {
      channel: channelId,
      thread_ts: messageTs,
      text: message,
      unfurl_links: false,
    });
    transcriptOk &&= reply.ok;
  }
  const cards = readCards();
  cards[reference] = {
    reference,
    channelId,
    messageTs,
    candidateLabel: sampleCard.candidateName,
    decided: null,
  };
  writeCards(cards);
  record({
    kind: "card_posted",
    reference,
    channelId,
    messageTs,
    transcriptOk,
    observedAt: new Date().toISOString(),
  });
  const permalink = await callSlackApi(dependencies, "chat.getPermalink", {
    channel: channelId,
    message_ts: messageTs,
  });
  write(
    JSON.stringify({
      card: reference,
      messageTs,
      transcriptOk,
      permalink: permalink.ok ? permalink.permalink : null,
      next: "From the client sandbox: press Pass and submit it empty, then press Pass again with a reason. Post a card again for the Approve path.",
    }),
  );
  return 0;
}

async function channelInfo(arguments_: readonly string[]): Promise<number> {
  const channelId = option(arguments_, "channel");
  if (!channelId) return fail("slack_spike_channel_missing");
  const dependencies = apiDependencies();
  if (!dependencies) return fail("slack_spike_bot_token_missing");
  const info = await callSlackApi(dependencies, "conversations.info", {
    channel: channelId,
  });
  const channel = info.channel as
    | Readonly<{
        is_private?: boolean;
        is_ext_shared?: boolean;
        is_archived?: boolean;
        shared_team_ids?: readonly string[];
      }>
    | undefined;
  if (!info.ok || !channel) {
    write(
      JSON.stringify({
        code: "slack_spike_channel_info_failed",
        error: info.error ?? null,
      }),
    );
    return 1;
  }
  const line = {
    kind: "channel_info" as const,
    channelId,
    isPrivate: channel.is_private === true,
    isExtShared: channel.is_ext_shared === true,
    isArchived: channel.is_archived === true,
    sharedTeamIds: channel.shared_team_ids ?? [],
    observedAt: new Date().toISOString(),
  };
  record(line);
  write(JSON.stringify(line));
  return 0;
}

async function lookupUser(arguments_: readonly string[]): Promise<number> {
  const userId = option(arguments_, "user");
  if (!userId) return fail("slack_spike_user_missing");
  const dependencies = apiDependencies();
  if (!dependencies) return fail("slack_spike_bot_token_missing");
  const info = await callSlackApi(dependencies, "users.info", { user: userId });
  const user = info.user as
    | Readonly<{
        team_id?: string;
        is_stranger?: boolean;
        real_name?: string;
        profile?: Readonly<{ display_name?: string }>;
      }>
    | undefined;
  const line = {
    kind: "user_lookup" as const,
    userId,
    ok: info.ok && user !== undefined,
    error: info.ok ? null : (info.error ?? "unknown_error"),
    userTeamId: user?.team_id ?? null,
    isStranger: user?.is_stranger ?? null,
    displayName: redactName(user?.profile?.display_name || user?.real_name),
    observedAt: new Date().toISOString(),
  };
  record(line);
  write(JSON.stringify(line));
  return line.ok ? 0 : 1;
}

async function measureLength(arguments_: readonly string[]): Promise<number> {
  const channelId = option(arguments_, "channel");
  if (!channelId) return fail("slack_spike_channel_missing");
  const dependencies = apiDependencies();
  if (!dependencies) return fail("slack_spike_bot_token_missing");
  const results: Array<
    Readonly<{ characters: number; ok: boolean; error: string | null }>
  > = [];
  for (const characters of lengthProbes) {
    const text =
      `Length probe ${characters}: ${"x".repeat(characters - 20)}`.slice(
        0,
        characters,
      );
    const posted = await callSlackApi(dependencies, "chat.postMessage", {
      channel: channelId,
      text,
    });
    const line = {
      kind: "length_probe" as const,
      characters,
      ok: posted.ok,
      error: posted.ok ? null : (posted.error ?? "unknown_error"),
      observedAt: new Date().toISOString(),
    };
    record(line);
    results.push(line);
    if (posted.ok && posted.ts) {
      await callSlackApi(dependencies, "chat.delete", {
        channel: channelId,
        ts: posted.ts,
      });
    }
  }
  write(JSON.stringify({ probes: results }));
  return 0;
}

function mark(arguments_: readonly string[]): number {
  const check = option(arguments_, "check");
  const outcome = option(arguments_, "outcome");
  const note = option(arguments_, "note") ?? "";
  if (
    !check ||
    !spikeCheckIds.includes(check as SpikeCheckId) ||
    (outcome !== "pass" && outcome !== "fail" && outcome !== "blocked") ||
    note.trim() === ""
  ) {
    return fail("slack_spike_mark_arguments_invalid");
  }
  record({
    kind: "mark",
    check: check as SpikeCheckId,
    outcome,
    note: note.trim(),
    observedAt: new Date().toISOString(),
  });
  write(JSON.stringify({ marked: check, outcome }));
  return 0;
}

function report(): number {
  const records = readRecords();
  const built = buildSpikeReport(records);
  write(
    JSON.stringify(
      {
        ...built,
        provenaRefusalObserved: provenaRefusalObserved(records),
        recordLines: records.length,
        recordsPath,
      },
      null,
      2,
    ),
  );
  return built.verdict === "pass" ? 0 : 1;
}

export async function runSlackConnectSpike(
  arguments_: readonly string[],
): Promise<number> {
  // pnpm 11 forwards a bare `--` to the script rather than swallowing it.
  const [command, ...rest] =
    arguments_[0] === "--" ? arguments_.slice(1) : arguments_;
  switch (command) {
    case "serve":
      return serve(rest);
    case "create-channel":
      return createChannel(rest);
    case "post-card":
      return postCard(rest);
    case "channel-info":
      return channelInfo(rest);
    case "lookup-user":
      return lookupUser(rest);
    case "measure-length":
      return measureLength(rest);
    case "mark":
      return mark(rest);
    case "report":
      return report();
    default:
      return fail("slack_spike_unknown_command");
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  void runSlackConnectSpike(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      write(
        JSON.stringify({
          code: "slack_spike_failed",
          message: error instanceof Error ? error.message : "unknown",
        }),
      );
      process.exitCode = 3;
    });
}
