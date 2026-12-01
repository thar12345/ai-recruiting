import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import type { FetchLike } from "@modelcontextprotocol/client";
import {
  contextItemPartMaximumCharacters,
  type ClientContextSourceGroup,
} from "@provena/domain";
import {
  clientContextSyncCorpus,
  type ClientContextSyncProfile,
} from "@provena/testkit";

import {
  SignInFailed,
  mcpToolPort,
  runSync,
  signIn,
  type ConsentPort,
  type SignedInSession,
  type SyncReport,
} from "./simulated-assistant-session.ts";
import {
  LocalOriginRefused,
  SimulatedSyncFailure,
  requireLocalUrl,
  type SyncCorpus,
} from "./simulated-sync.ts";

/**
 * The simulated client assistant: a scripted stand-in for the assistant of a client of Provena. It
 * signs in to a local connector through its real OAuth routes with a local invite, then syncs a
 * synthetic corpus over MCP, once, on an interval, or when a local stand-in for the bell fires it.
 * It refuses every address that is not on this machine, and prints closed counts only: never text,
 * an id, a token, a code, a handle or the invite.
 */

export const usage = [
  "Usage: pnpm local:client-connect:simulate -- --invite <local invite link> --profile primary|second",
  "  [--connector <http://127.0.0.1:3001/mcp>] [--mode once|poll|fired]",
  "  [--interval-minutes <n>]                      (poll, default 60)",
  "  [--listen-port <n>] [--fire-token <32+ chars>] (fired, both required)",
  "  [--part-characters <n>]                        (default 100000)",
].join("\n");

const defaultConnector = "http://127.0.0.1:3001/mcp";
const invitePath = /^\/connect\/mcp\/([A-Za-z0-9_-]{43})$/u;
const minimumFireTokenCharacters = 32;
const fireBodyLimitBytes = 8 * 1024;
const gateHint = "Start the workflows server with MCP_CONNECT_ENABLED=1.";

export type SimulatorMode = "once" | "poll" | "fired";

export type SimulatorArguments = Readonly<{
  inviteToken: string;
  profile: ClientContextSyncProfile;
  connector: URL;
  mode: SimulatorMode;
  intervalMinutes: number;
  listenPort: number | null;
  fireToken: string | null;
  partCharacters: number;
}>;

/** The command line is malformed. Nothing has been read or touched. */
export class UsageError extends Error {
  constructor() {
    super("The arguments are not valid.");
    this.name = "UsageError";
  }
}

const valueFlags = [
  "--invite",
  "--profile",
  "--connector",
  "--mode",
  "--interval-minutes",
  "--listen-port",
  "--fire-token",
  "--part-characters",
] as const;

function whole(value: string, minimum: number, maximum: number): number {
  if (!/^\d{1,9}$/u.test(value)) throw new UsageError();
  const parsed = Number(value);
  if (parsed < minimum || parsed > maximum) throw new UsageError();
  return parsed;
}

/**
 * Parse the arguments. A malformed one is a `UsageError`. An address that is not on this machine is
 * a `LocalOriginRefused`, raised before anything else happens. Unknown and repeated flags, and flags
 * that do not belong to the chosen mode, are refused.
 */
export function parseArguments(argv: readonly string[]): SimulatorArguments {
  const given = new Map<string, string>();
  const rest = argv[0] === "--" ? argv.slice(1) : argv;
  for (let index = 0; index < rest.length; index += 1) {
    const raw = rest[index] ?? "";
    const equals = raw.indexOf("=");
    const flag = equals === -1 ? raw : raw.slice(0, equals);
    if (!(valueFlags as readonly string[]).includes(flag) || given.has(flag))
      throw new UsageError();
    let value: string | undefined;
    if (equals === -1) {
      value = rest[index + 1];
      index += 1;
    } else value = raw.slice(equals + 1);
    if (value === undefined || value === "") throw new UsageError();
    given.set(flag, value);
  }

  const invite = given.get("--invite");
  const profile = given.get("--profile");
  if (invite === undefined || (profile !== "primary" && profile !== "second"))
    throw new UsageError();
  const mode = given.get("--mode") ?? "once";
  if (mode !== "once" && mode !== "poll" && mode !== "fired")
    throw new UsageError();
  if (
    (mode !== "poll" && given.has("--interval-minutes")) ||
    (mode !== "fired" &&
      (given.has("--listen-port") || given.has("--fire-token"))) ||
    (mode === "fired" &&
      (!given.has("--listen-port") || !given.has("--fire-token")))
  )
    throw new UsageError();

  const inviteUrl = requireLocalUrl(invite, "invite address");
  const connector = requireLocalUrl(
    given.get("--connector") ?? defaultConnector,
    "connector address",
  );
  const inviteToken = invitePath.exec(inviteUrl.pathname)?.[1];
  if (
    inviteToken === undefined ||
    inviteUrl.search !== "" ||
    inviteUrl.hash !== ""
  )
    throw new UsageError();
  const fireToken = given.get("--fire-token") ?? null;
  if (fireToken !== null && fireToken.length < minimumFireTokenCharacters)
    throw new UsageError();
  const listenPort = given.has("--listen-port")
    ? whole(given.get("--listen-port") ?? "", 1, 65_535)
    : null;
  return {
    inviteToken,
    profile,
    connector,
    mode,
    intervalMinutes: whole(given.get("--interval-minutes") ?? "60", 1, 10_080),
    listenPort,
    fireToken,
    partCharacters: whole(
      given.get("--part-characters") ??
        String(contextItemPartMaximumCharacters),
      1,
      contextItemPartMaximumCharacters,
    ),
  };
}

export type PollerTimers = Readonly<{
  setInterval: (callback: () => void, milliseconds: number) => unknown;
  clearInterval: (handle: unknown) => void;
}>;

const systemTimers: PollerTimers = {
  setInterval: (callback, milliseconds) => setInterval(callback, milliseconds),
  clearInterval: (handle) => {
    clearInterval(handle as NodeJS.Timeout);
  },
};

export type Poller = Readonly<{
  /** Stops the schedule and settles once the sync that is running, if any, has finished. */
  stop: () => Promise<void>;
  /** The number of ticks skipped because a sync was still running. */
  skipped: () => number;
  failures: () => number;
}>;

/**
 * Sync now, and then on every interval. A tick that finds a sync still running is skipped, so syncs
 * never overlap. A failed sync is counted and the schedule goes on.
 */
export function startPoller(
  options: Readonly<{
    intervalMilliseconds: number;
    sync: () => Promise<void>;
    timers?: PollerTimers;
  }>,
): Poller {
  const timers = options.timers ?? systemTimers;
  let running: Promise<void> | undefined;
  let skipped = 0;
  let failures = 0;
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    if (running !== undefined) {
      skipped += 1;
      return;
    }
    running = options
      .sync()
      .catch(() => {
        failures += 1;
      })
      .finally(() => {
        running = undefined;
      });
  };
  tick();
  const handle = timers.setInterval(tick, options.intervalMilliseconds);
  return {
    stop: async () => {
      stopped = true;
      timers.clearInterval(handle);
      await running;
    },
    skipped: () => skipped,
    failures: () => failures,
  };
}

export type FireListener = Readonly<{
  port: number;
  /** Settles when no sync is running and none is waiting. */
  idle: () => Promise<void>;
  syncs: () => number;
  failures: () => number;
  close: () => Promise<void>;
}>;

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function respond(
  response: ServerResponse,
  status: number,
  body: Record<string, string> | null,
  extra: Record<string, string> = {},
): void {
  response.writeHead(status, {
    "cache-control": "no-store",
    ...(body === null ? {} : { "content-type": "application/json" }),
    connection: "close",
    ...extra,
  });
  response.end(body === null ? undefined : JSON.stringify(body));
}

/** Answer, and drop the connection once the answer is out, so an unread body is never held. */
function refuse(
  request: IncomingMessage,
  response: ServerResponse,
  status: number,
  extra: Record<string, string> = {},
): void {
  response.once("finish", () => {
    request.destroy();
  });
  respond(response, status, null, extra);
}

/**
 * Read and discard the body, up to the limit. Resolves false as soon as it is over the limit, so a
 * large body is never held.
 */
function drainBody(request: IncomingMessage, limit: number): Promise<boolean> {
  return new Promise((resolve) => {
    let received = 0;
    let settled = false;
    const settle = (within: boolean) => {
      if (settled) return;
      settled = true;
      resolve(within);
    };
    request.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > limit) settle(false);
    });
    request.on("end", () => {
      settle(true);
    });
    request.on("error", () => {
      settle(false);
    });
  });
}

/**
 * A local stand-in for the bell. `POST /fire` with the bearer token starts a sync and answers 202
 * at once. The body is read and ignored, up to 8 KB. One sync runs at a time, and fires that arrive
 * while it runs collapse into exactly one follow-up. It listens on 127.0.0.1 only.
 */
export async function startFireListener(
  options: Readonly<{
    port: number;
    token: string;
    sync: () => Promise<void>;
  }>,
): Promise<FireListener> {
  const expected = digest(options.token);
  let running: Promise<void> | undefined;
  let pending = false;
  let syncs = 0;
  let failures = 0;

  const drain = async () => {
    do {
      pending = false;
      syncs += 1;
      try {
        await options.sync();
      } catch {
        failures += 1;
      }
    } while (pending);
  };
  const fire = () => {
    if (running !== undefined) {
      pending = true;
      return;
    }
    running = drain().finally(() => {
      running = undefined;
    });
  };

  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/fire") {
      refuse(request, response, 404);
      return;
    }
    if (request.method !== "POST") {
      refuse(request, response, 405, { allow: "POST" });
      return;
    }
    const presented = /^Bearer (.+)$/u.exec(
      request.headers.authorization ?? "",
    )?.[1];
    if (
      presented === undefined ||
      !timingSafeEqual(digest(presented), expected)
    ) {
      refuse(request, response, 401, { "www-authenticate": "Bearer" });
      return;
    }
    void drainBody(request, fireBodyLimitBytes).then((within) => {
      if (!within) {
        refuse(request, response, 413);
        return;
      }
      respond(response, 202, { status: "accepted" });
      fire();
    });
  });
  server.requestTimeout = 5_000;
  server.headersTimeout = 5_000;
  server.maxHeadersCount = 50;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const idle = async () => {
    while (running !== undefined) await running;
  };
  return {
    port: (server.address() as AddressInfo).port,
    idle,
    syncs: () => syncs,
    failures: () => failures,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      });
      await idle();
    },
  };
}

export type SimulatorCorpus = SyncCorpus &
  Readonly<{
    connections: Readonly<
      Record<
        ClientContextSyncProfile,
        Readonly<{
          contactName: string;
          contactTitle: string;
          sourceGroups: readonly ClientContextSourceGroup[];
        }>
      >
    >;
  }>;

export type CliIo = Readonly<{
  out: (line: string) => void;
  err: (line: string) => void;
}>;

export type CliDependencies = Readonly<{
  /** The fetch under the loopback guard. Tests replace it with a spy. */
  fetch?: FetchLike;
  /** Opens the port that presses Allow. It runs only when a sign-in reaches the consent step. */
  openConsent?: () => Promise<ConsentPort>;
  corpus?: SimulatorCorpus;
  sleep?: (milliseconds: number) => Promise<void>;
  timers?: PollerTimers;
  /** Registers a handler for the signals that stop a long-lived mode, and returns its remover. */
  onStopSignal?: (handler: () => void) => () => void;
  /** Called with the fired listener once it is ready, for tests that need its port. */
  onListening?: (listener: FireListener) => void;
  /** Called with the poller once it has started, for tests that need to stop it. */
  onPolling?: (poller: Poller) => void;
}>;

async function openLocalConsent(): Promise<ConsentPort> {
  const { openLocalConsentPort } = await import("./simulated-consent.ts");
  return openLocalConsentPort();
}

/** A port that opens its database only when consent is reached, so a refused sign-in never opens it. */
function lazyConsent(open: () => Promise<ConsentPort>): ConsentPort {
  let opened: Promise<ConsentPort> | undefined;
  let closed = false;
  return {
    accept: async (request) => {
      opened ??= open();
      return (await opened).accept(request);
    },
    close: async () => {
      if (closed) return;
      closed = true;
      if (opened !== undefined) await (await opened).close();
    },
  };
}

function summary(profile: string, report: SyncReport): string {
  const outcomes = new Map<string, number>();
  for (const outcome of Object.values(report.fixtures))
    outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);
  const calls = Object.values(report.calls).reduce(
    (total, byOutcome) =>
      total + Object.values(byOutcome).reduce((sum, count) => sum + count, 0),
    0,
  );
  return [
    `simulated sync: profile=${profile}`,
    `rounds=${String(report.rounds)}`,
    `calls=${String(calls)}`,
    `items=${String(Object.keys(report.fixtures).length)}`,
    ...[...outcomes].sort().map(([name, count]) => `${name}=${String(count)}`),
    ...Object.entries(report.askResults).map(
      ([name, count]) => `asks_${name}=${String(count)}`,
    ),
  ].join(" ");
}

function failureLine(caught: unknown): string {
  if (caught instanceof SimulatedSyncFailure)
    return `simulated sync failed: reason=${caught.reason}`;
  if (caught instanceof SignInFailed)
    return `simulated sign-in failed: reason=${caught.reason}`;
  return "simulated sync failed: reason=error";
}

/**
 * Run the simulator and return its exit code: 0 on success, 1 on a failure or a refused address,
 * and 2 for arguments that are not valid. Every address passes the loopback guard before the first
 * request or database call.
 */
export async function runSimulatedAssistantCli(
  argv: readonly string[],
  io: CliIo,
  dependencies: CliDependencies = {},
): Promise<number> {
  let parsed: SimulatorArguments;
  try {
    parsed = parseArguments(argv);
  } catch (caught) {
    if (caught instanceof LocalOriginRefused) {
      io.err(caught.message);
      return 1;
    }
    io.err(usage);
    return 2;
  }

  const corpus: SimulatorCorpus =
    dependencies.corpus ?? clientContextSyncCorpus;
  const connection = corpus.connections[parsed.profile];
  const sleep = dependencies.sleep ?? ((milliseconds) => delay(milliseconds));
  const consent = lazyConsent(dependencies.openConsent ?? openLocalConsent);
  let session: SignedInSession | undefined;
  try {
    session = await signIn({
      connectorUrl: parsed.connector,
      inviteToken: parsed.inviteToken,
      contact: connection,
      consent,
      ...(dependencies.fetch === undefined
        ? {}
        : { fetch: dependencies.fetch }),
    });
  } catch (caught) {
    await consent.close().catch(() => undefined);
    io.err(failureLine(caught));
    if (
      caught instanceof SignInFailed &&
      caught.reason === "connector_unavailable"
    )
      io.err(gateHint);
    return 1;
  }

  const signedIn = session;
  const syncOnce = async () => {
    try {
      const report = await runSync(mcpToolPort(signedIn.client), {
        corpus,
        profile: parsed.profile,
        availableSourceGroups: connection.sourceGroups,
        partCharacters: parsed.partCharacters,
        runId: randomBytes(4).toString("hex"),
        sleep,
      });
      io.out(summary(parsed.profile, report));
    } catch (caught) {
      io.err(failureLine(caught));
      throw caught;
    }
  };

  try {
    if (parsed.mode === "once") {
      await syncOnce();
      return 0;
    }
    const stopped = new Promise<void>((resolve) => {
      const remove = (dependencies.onStopSignal ?? onProcessStop)(() => {
        remove();
        resolve();
      });
    });
    if (parsed.mode === "poll") {
      const poller = startPoller({
        intervalMilliseconds: parsed.intervalMinutes * 60_000,
        sync: syncOnce,
        ...(dependencies.timers === undefined
          ? {}
          : { timers: dependencies.timers }),
      });
      dependencies.onPolling?.(poller);
      await stopped;
      await poller.stop();
      return poller.failures() === 0 ? 0 : 1;
    }
    const listener = await startFireListener({
      port: parsed.listenPort ?? 0,
      token: parsed.fireToken ?? "",
      sync: syncOnce,
    });
    dependencies.onListening?.(listener);
    io.out("simulated bell listening on 127.0.0.1");
    await stopped;
    await listener.close();
    return listener.failures() === 0 ? 0 : 1;
  } catch {
    return 1;
  } finally {
    await signedIn.close();
  }
}

function onProcessStop(handler: () => void): () => void {
  process.once("SIGINT", handler);
  process.once("SIGTERM", handler);
  return () => {
    process.off("SIGINT", handler);
    process.off("SIGTERM", handler);
  };
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runSimulatedAssistantCli(process.argv.slice(2), {
    out: (line) => {
      console.log(line);
    },
    err: (line) => {
      console.error(line);
    },
  }).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
