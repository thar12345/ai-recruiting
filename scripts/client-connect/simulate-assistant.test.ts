import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import test from "node:test";

import { findPersonalDataMatches } from "@provena/domain";
import { clientContextSyncCorpus } from "@provena/testkit";

import { FakeConnector } from "./simulated-connector-fake.ts";
import {
  UsageError,
  parseArguments,
  runSimulatedAssistantCli,
  startFireListener,
  startPoller,
  usage,
  type CliDependencies,
  type FireListener,
  type Poller,
  type PollerTimers,
} from "./simulate-assistant.ts";
import { LocalOriginRefused } from "./simulated-sync.ts";

const corpus = clientContextSyncCorpus;
const token = "B".repeat(43);
const invite = `http://127.0.0.1:3000/connect/mcp/${token}`;
const fireToken = "fire-token-fire-token-fire-token-0123";

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => {
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  await new Promise<void>((resolve) => {
    probe.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === "string") return fail();
  return address.port;
}

function fail(): never {
  return assert.fail("The call did not fail.");
}

function lines() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      out: (line: string) => out.push(line),
      err: (line: string) => err.push(line),
    },
  };
}

test("the arguments take their defaults", () => {
  const parsed = parseArguments(["--invite", invite, "--profile", "primary"]);
  assert.equal(parsed.inviteToken, token);
  assert.equal(parsed.profile, "primary");
  assert.equal(parsed.connector.href, "http://127.0.0.1:3001/mcp");
  assert.equal(parsed.mode, "once");
  assert.equal(parsed.intervalMinutes, 60);
  assert.equal(parsed.partCharacters, 100_000);
  assert.equal(parsed.listenPort, null);
  assert.equal(parsed.fireToken, null);
});

test("the arguments accept every flag, a leading separator and the = form", () => {
  const parsed = parseArguments([
    "--",
    `--invite=${invite}`,
    "--profile=second",
    "--connector",
    "http://localhost:3001/mcp",
    "--mode",
    "poll",
    "--interval-minutes",
    "1",
    "--part-characters",
    "1500",
  ]);
  assert.equal(parsed.profile, "second");
  assert.equal(parsed.mode, "poll");
  assert.equal(parsed.intervalMinutes, 1);
  assert.equal(parsed.partCharacters, 1500);
  const fired = parseArguments([
    "--invite",
    invite,
    "--profile",
    "primary",
    "--mode",
    "fired",
    "--listen-port",
    "8123",
    "--fire-token",
    fireToken,
  ]);
  assert.equal(fired.listenPort, 8123);
  assert.equal(fired.fireToken, fireToken);
});

test("the arguments refuse what is missing, unknown, repeated or out of place", () => {
  const base = ["--invite", invite, "--profile", "primary"];
  for (const argv of [
    [],
    ["--invite", invite],
    ["--profile", "primary"],
    ["--invite", invite, "--profile", "third"],
    [...base, "--unknown", "x"],
    [...base, "--profile", "second"],
    [...base, "--mode", "hourly"],
    [...base, "--mode", "poll", "--interval-minutes", "0"],
    [...base, "--mode", "poll", "--interval-minutes", "abc"],
    [...base, "--interval-minutes", "5"],
    [...base, "--listen-port", "8123"],
    [...base, "--fire-token", fireToken],
    [...base, "--mode", "fired"],
    [...base, "--mode", "fired", "--listen-port", "8123"],
    [
      ...base,
      "--mode",
      "fired",
      "--listen-port",
      "8123",
      "--fire-token",
      "short",
    ],
    [
      ...base,
      "--mode",
      "fired",
      "--listen-port",
      "0",
      "--fire-token",
      fireToken,
    ],
    [
      ...base,
      "--mode",
      "fired",
      "--listen-port",
      "70000",
      "--fire-token",
      fireToken,
    ],
    [...base, "--part-characters", "0"],
    [...base, "--part-characters", "100001"],
    [...base, "--invite"],
    ["positional", ...base],
    [
      "--invite",
      "http://127.0.0.1:3000/connect/mcp/short",
      "--profile",
      "primary",
    ],
    ["--invite", `${invite}?x=1`, "--profile", "primary"],
    ["--invite", "http://127.0.0.1:3000/elsewhere", "--profile", "primary"],
  ])
    assert.throws(() => parseArguments(argv), UsageError, argv.join(" "));
});

test("the arguments refuse an invite or connector off this machine", () => {
  for (const [flag, address] of [
    ["--invite", `https://127.0.0.1:3000/connect/mcp/${token}`],
    ["--invite", `http://example.com:3000/connect/mcp/${token}`],
    ["--invite", `http://user@127.0.0.1:3000/connect/mcp/${token}`],
    ["--connector", "https://example.com/mcp"],
    ["--connector", "http://example.com:3001/mcp"],
    ["--connector", "http://127.0.0.1/mcp"],
    ["--connector", "http://0.0.0.0:3001/mcp"],
  ] as const) {
    const argv =
      flag === "--invite"
        ? ["--invite", address, "--profile", "primary"]
        : ["--invite", invite, "--profile", "primary", flag, address];
    assert.throws(() => parseArguments(argv), LocalOriginRefused, address);
  }
});

test("a malformed command line exits 2 with the usage and makes no request", async () => {
  const output = lines();
  let fetched = 0;
  const code = await runSimulatedAssistantCli(["--nope"], output.io, {
    fetch: () => {
      fetched += 1;
      return Promise.reject(new Error("never"));
    },
  });
  assert.equal(code, 2);
  assert.deepEqual(output.err, [usage]);
  assert.equal(fetched, 0);
});

test("an address off this machine exits 1 before any request or consent", async () => {
  for (const argv of [
    [
      "--invite",
      `https://example.com/connect/mcp/${token}`,
      "--profile",
      "primary",
    ],
    [
      "--invite",
      invite,
      "--profile",
      "primary",
      "--connector",
      "https://example.com/mcp",
    ],
  ]) {
    const output = lines();
    let fetched = 0;
    let consent = 0;
    const code = await runSimulatedAssistantCli(argv, output.io, {
      fetch: () => {
        fetched += 1;
        return Promise.reject(new Error("never"));
      },
      openConsent: () => {
        consent += 1;
        return Promise.reject(new Error("never"));
      },
    });
    assert.equal(code, 1);
    assert.equal(fetched, 0);
    assert.equal(consent, 0);
    assert.match(
      output.err.join("\n"),
      /must be an http address on this machine/u,
    );
    assert.doesNotMatch(output.err.join("\n"), /example\.com/u);
  }
});

async function withConnector(
  options: Parameters<typeof FakeConnector.start>[0],
  body: (fake: FakeConnector) => Promise<void>,
) {
  const fake = await FakeConnector.start(options);
  try {
    await body(fake);
  } finally {
    await fake.close();
  }
}

function argvFor(fake: FakeConnector, ...extra: string[]) {
  return [
    "--invite",
    invite,
    "--profile",
    "primary",
    "--connector",
    fake.mcpUrl.href,
    "--part-characters",
    "1500",
    ...extra,
  ];
}

const primaryGroups = [...corpus.connections.primary.sourceGroups];

test("once mode signs in, syncs and exits 0 with one line of closed counts", async () => {
  await withConnector(
    {
      allowedSourceGroups: primaryGroups,
      roleTitles: corpus.roles.map((r) => r.title),
    },
    async (fake) => {
      const output = lines();
      const consent = fake.consentPort();
      const code = await runSimulatedAssistantCli(argvFor(fake), output.io, {
        openConsent: () => Promise.resolve(consent),
        sleep: () => Promise.resolve(),
      });
      assert.equal(code, 0);
      assert.deepEqual(output.err, []);
      assert.equal(output.out.length, 1);
      assert.match(
        output.out[0] ?? "",
        /^simulated sync: profile=primary rounds=1 calls=\d+ items=11 accepted=10 source_not_allowed=1 asks_found=8 asks_nothing_found=19 asks_source_unavailable=0 asks_declined=0$/u,
      );
      assert.equal(consent.accepted.length, 1);
    },
  );
});

test("what the simulator prints holds no content, token, code, handle, id or the invite", async () => {
  await withConnector(
    {
      allowedSourceGroups: primaryGroups,
      roleTitles: corpus.roles.map((r) => r.title),
    },
    async (fake) => {
      const output = lines();
      const consent = fake.consentPort();
      await runSimulatedAssistantCli(argvFor(fake), output.io, {
        openConsent: () => Promise.resolve(consent),
        sleep: () => Promise.resolve(),
      });
      const printed = [...output.out, ...output.err].join("\n");
      assert.deepEqual(findPersonalDataMatches(printed), []);
      assert.doesNotMatch(printed, new RegExp(token, "u"));
      for (const item of corpus.items) {
        assert.ok(!printed.includes(item.title), item.key);
        for (const line of item.content.split("\n").filter(Boolean))
          assert.ok(!printed.includes(line), item.key);
      }
      for (const request of fake.requests)
        assert.ok(!printed.includes(request.requestId));
      assert.doesNotMatch(
        printed,
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9_-]{43}/u,
      );
    },
  );
});

test("consent that needs review exits 1 with no token exchange and no sync", async () => {
  await withConnector({ allowedSourceGroups: primaryGroups }, async (fake) => {
    const output = lines();
    const code = await runSimulatedAssistantCli(argvFor(fake), output.io, {
      openConsent: () => Promise.resolve(fake.consentPort("needs_review")),
    });
    assert.equal(code, 1);
    assert.deepEqual(output.out, []);
    assert.deepEqual(output.err, [
      "simulated sign-in failed: reason=consent_needs_review",
    ]);
    assert.equal(fake.tokensIssued, 0);
    assert.equal(fake.toolCalls, 0);
  });
});

test("a closed gate exits 1 with the hint and never opens consent", async () => {
  await withConnector({ gate: "off" }, async (fake) => {
    const output = lines();
    let consentOpened = 0;
    const code = await runSimulatedAssistantCli(argvFor(fake), output.io, {
      openConsent: () => {
        consentOpened += 1;
        return Promise.resolve(fake.consentPort());
      },
    });
    assert.equal(code, 1);
    assert.deepEqual(output.err, [
      "simulated sign-in failed: reason=connector_unavailable",
      "Start the workflows server with MCP_CONNECT_ENABLED=1.",
    ]);
    assert.equal(consentOpened, 0);
  });
});

test("a connection that allows no source reports each ask unavailable and still ends normally", async () => {
  await withConnector(
    { allowedSourceGroups: [], roleTitles: [] },
    async (fake) => {
      const output = lines();
      const code = await runSimulatedAssistantCli(argvFor(fake), output.io, {
        openConsent: () => Promise.resolve(fake.consentPort()),
        sleep: () => Promise.resolve(),
      });
      assert.equal(code, 0);
      assert.match(output.out.join(""), /asks_source_unavailable=4 /u);
    },
  );
});

test("a failed sync exits 1 and says only the closed reason", async () => {
  await withConnector(
    { allowedSourceGroups: primaryGroups, rateLimitFirst: 99 },
    async (fake) => {
      const output = lines();
      const code = await runSimulatedAssistantCli(argvFor(fake), output.io, {
        openConsent: () => Promise.resolve(fake.consentPort()),
        sleep: () => Promise.resolve(),
      });
      assert.equal(code, 1);
      assert.deepEqual(output.err, [
        "simulated sync failed: reason=rate_limited",
      ]);
    },
  );
});

function fakeTimers() {
  const callbacks: (() => void)[] = [];
  const cleared: unknown[] = [];
  const timers: PollerTimers = {
    setInterval: (callback) => {
      callbacks.push(callback);
      return callbacks.length;
    },
    clearInterval: (handle) => {
      cleared.push(handle);
    },
  };
  return { timers, tick: () => callbacks[0]?.(), cleared };
}

function gate() {
  let release: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { opened, release };
}

test("the poller syncs at once and then once per tick", async () => {
  const clock = fakeTimers();
  let runs = 0;
  const poller = startPoller({
    intervalMilliseconds: 3_600_000,
    timers: clock.timers,
    sync: () => {
      runs += 1;
      return Promise.resolve();
    },
  });
  assert.equal(runs, 1);
  await Promise.resolve();
  await Promise.resolve();
  clock.tick();
  assert.equal(runs, 2);
  await poller.stop();
  assert.deepEqual(clock.cleared, [1]);
});

test("the poller skips a tick that would overlap a running sync, and stop waits for it", async () => {
  const clock = fakeTimers();
  const first = gate();
  let runs = 0;
  const poller = startPoller({
    intervalMilliseconds: 60_000,
    timers: clock.timers,
    sync: async () => {
      runs += 1;
      await first.opened;
    },
  });
  clock.tick();
  clock.tick();
  assert.equal(runs, 1);
  assert.equal(poller.skipped(), 2);
  let stopped = false;
  const stopping = poller.stop().then(() => {
    stopped = true;
  });
  await Promise.resolve();
  assert.equal(stopped, false);
  first.release();
  await stopping;
  assert.equal(stopped, true);
  clock.tick();
  assert.equal(runs, 1);
});

test("the poller counts a failed sync and keeps its schedule", async () => {
  const clock = fakeTimers();
  let runs = 0;
  const poller = startPoller({
    intervalMilliseconds: 60_000,
    timers: clock.timers,
    sync: () => {
      runs += 1;
      return runs === 1
        ? Promise.reject(new Error("private"))
        : Promise.resolve();
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  clock.tick();
  await poller.stop();
  assert.equal(runs, 2);
  assert.equal(poller.failures(), 1);
});

function post(
  port: number,
  options: {
    path?: string;
    method?: string;
    authorization?: string;
    body?: string;
  } = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path: options.path ?? "/fire",
        method: options.method ?? "POST",
        headers: {
          ...(options.authorization === undefined
            ? {}
            : { authorization: options.authorization }),
          "content-length": Buffer.byteLength(options.body ?? ""),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.on("error", reject);
    request.end(options.body);
  });
}

async function withListener(
  sync: () => Promise<void>,
  body: (listener: FireListener) => Promise<void>,
) {
  const listener = await startFireListener({ port: 0, token: fireToken, sync });
  try {
    await body(listener);
  } finally {
    await listener.close();
  }
}

test("a fire with the token starts one sync and is answered 202 at once", async () => {
  let runs = 0;
  const running = gate();
  await withListener(
    async () => {
      runs += 1;
      await running.opened;
    },
    async (listener) => {
      const answer = await post(listener.port, {
        authorization: `Bearer ${fireToken}`,
        body: JSON.stringify({ ignored: "body" }),
      });
      assert.equal(answer.status, 202);
      assert.deepEqual(JSON.parse(answer.body), { status: "accepted" });
      assert.equal(runs, 1);
      running.release();
      await listener.idle();
      assert.equal(listener.syncs(), 1);
    },
  );
});

test("a fire with no token or the wrong one is refused and starts nothing", async () => {
  let runs = 0;
  await withListener(
    () => {
      runs += 1;
      return Promise.resolve();
    },
    async (listener) => {
      for (const authorization of [
        undefined,
        "Bearer wrong",
        `Bearer ${fireToken}x`,
        fireToken,
        `Basic ${fireToken}`,
      ])
        assert.equal(
          (
            await post(listener.port, {
              ...(authorization === undefined ? {} : { authorization }),
            })
          ).status,
          401,
          String(authorization),
        );
      await listener.idle();
      assert.equal(runs, 0);
    },
  );
});

test("another path is 404, another method 405, and a body over 8 KB is 413", async () => {
  let runs = 0;
  await withListener(
    () => {
      runs += 1;
      return Promise.resolve();
    },
    async (listener) => {
      const authorization = `Bearer ${fireToken}`;
      assert.equal(
        (await post(listener.port, { path: "/other", authorization })).status,
        404,
      );
      assert.equal(
        (await post(listener.port, { method: "GET", authorization })).status,
        405,
      );
      assert.equal(
        (
          await post(listener.port, {
            authorization,
            body: "x".repeat(8 * 1024 + 1),
          })
        ).status,
        413,
      );
      assert.equal(
        (
          await post(listener.port, {
            authorization,
            body: "x".repeat(8 * 1024),
          })
        ).status,
        202,
      );
      await listener.idle();
      assert.equal(runs, 1);
    },
  );
});

test("fires during a sync collapse into exactly one follow-up", async () => {
  const first = gate();
  let runs = 0;
  await withListener(
    async () => {
      runs += 1;
      if (runs === 1) await first.opened;
    },
    async (listener) => {
      const authorization = `Bearer ${fireToken}`;
      for (let index = 0; index < 4; index += 1)
        assert.equal(
          (await post(listener.port, { authorization })).status,
          202,
        );
      assert.equal(runs, 1);
      first.release();
      await listener.idle();
      assert.equal(runs, 2);
      assert.equal(listener.syncs(), 2);
    },
  );
});

test("a failed sync is counted and the listener keeps answering", async () => {
  let runs = 0;
  await withListener(
    () => {
      runs += 1;
      return runs === 1
        ? Promise.reject(new Error("private"))
        : Promise.resolve();
    },
    async (listener) => {
      const authorization = `Bearer ${fireToken}`;
      await post(listener.port, { authorization });
      await listener.idle();
      assert.equal(listener.failures(), 1);
      assert.equal((await post(listener.port, { authorization })).status, 202);
      await listener.idle();
      assert.equal(listener.syncs(), 2);
    },
  );
});

test("the listener binds the loopback address only", async () => {
  await withListener(
    () => Promise.resolve(),
    async (listener) => {
      const socket = await new Promise<string>((resolve, reject) => {
        const probe = httpRequest(
          { host: "127.0.0.1", port: listener.port, path: "/x", method: "GET" },
          (response) => {
            resolve(response.socket.remoteAddress ?? "");
            response.resume();
          },
        );
        probe.on("error", reject);
        probe.end();
      });
      assert.equal(socket, "127.0.0.1");
    },
  );
});

test("poll mode through the command syncs now and stops on the signal", async () => {
  await withConnector(
    {
      allowedSourceGroups: primaryGroups,
      roleTitles: corpus.roles.map((r) => r.title),
    },
    async (fake) => {
      const output = lines();
      const clock = fakeTimers();
      let stop: () => void = fail;
      let poller: Poller | undefined;
      const deps: CliDependencies = {
        openConsent: () => Promise.resolve(fake.consentPort()),
        sleep: () => Promise.resolve(),
        timers: clock.timers,
        onStopSignal: (handler) => {
          stop = handler;
          return () => undefined;
        },
        onPolling: (started) => {
          poller = started;
        },
      };
      const finished = runSimulatedAssistantCli(
        argvFor(fake, "--mode", "poll", "--interval-minutes", "1"),
        output.io,
        deps,
      );
      for (let index = 0; index < 200 && output.out.length === 0; index += 1)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(output.out.length, 1);
      stop();
      assert.equal(await finished, 0);
      assert.equal(poller?.failures(), 0);
      assert.deepEqual(clock.cleared, [1]);
    },
  );
});

test("poll mode releases the consent port before its first sync and keeps no lock while it runs", async () => {
  await withConnector(
    {
      allowedSourceGroups: primaryGroups,
      roleTitles: corpus.roles.map((r) => r.title),
    },
    async (fake) => {
      const output = lines();
      const consent = fake.consentPort();
      let stop: () => void = fail;
      const finished = runSimulatedAssistantCli(
        argvFor(fake, "--mode", "poll", "--interval-minutes", "1"),
        output.io,
        {
          openConsent: () => Promise.resolve(consent),
          sleep: () => Promise.resolve(),
          timers: fakeTimers().timers,
          onStopSignal: (handler) => {
            stop = handler;
            return () => undefined;
          },
        },
      );
      for (let index = 0; index < 200 && output.out.length === 0; index += 1)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(output.out.length, 1);
      // The sync has run and the process is still polling, yet the port closed before any tool call.
      assert.deepEqual(consent.closes(), { count: 1, toolCallsAtClose: 0 });
      assert.ok(fake.toolCalls > 0);
      stop();
      assert.equal(await finished, 0);
      assert.equal(consent.closes().count, 1);
    },
  );
});

test("fired mode through the command syncs when the bell fires and stops on the signal", async () => {
  await withConnector(
    {
      allowedSourceGroups: primaryGroups,
      roleTitles: corpus.roles.map((r) => r.title),
    },
    async (fake) => {
      const output = lines();
      const port = await freePort();
      let stop: () => void = fail;
      let listener: FireListener | undefined;
      const finished = runSimulatedAssistantCli(
        argvFor(
          fake,
          "--mode",
          "fired",
          "--listen-port",
          String(port),
          "--fire-token",
          fireToken,
        ),
        output.io,
        {
          openConsent: () => Promise.resolve(fake.consentPort()),
          sleep: () => Promise.resolve(),
          onStopSignal: (handler) => {
            stop = handler;
            return () => undefined;
          },
          onListening: (started) => {
            listener = started;
          },
        },
      );
      for (let index = 0; index < 200 && listener === undefined; index += 1)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.ok(listener);
      assert.equal(
        (
          await post(listener.port, {
            authorization: `Bearer ${fireToken}`,
          })
        ).status,
        202,
      );
      await listener.idle();
      assert.equal(listener.syncs(), 1);
      stop();
      assert.equal(await finished, 0);
      assert.deepEqual(output.out[0], "simulated bell listening on 127.0.0.1");
      assert.match(output.out[1] ?? "", /^simulated sync: profile=primary /u);
    },
  );
});
