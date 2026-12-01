import assert from "node:assert/strict";
import test from "node:test";

import { clientContextSyncCorpus } from "@provena/testkit";

import { FakeConnector } from "./simulated-connector-fake.ts";
import {
  SignInFailed,
  mcpToolPort,
  runSync,
  signIn,
  type SignedInSession,
  type SyncToolPort,
} from "./simulated-assistant-session.ts";
import { LocalOriginRefused, SimulatedSyncFailure } from "./simulated-sync.ts";

const corpus = clientContextSyncCorpus;
const inviteToken = "A".repeat(43);
const roleTitles = corpus.roles.map((role) => role.title);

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

function signInOptions(
  fake: FakeConnector,
  consent: ReturnType<FakeConnector["consentPort"]>,
  profile: "primary" | "second" = "primary",
) {
  return {
    connectorUrl: fake.mcpUrl,
    inviteToken,
    contact: corpus.connections[profile],
    consent,
  };
}

async function failureOf(operation: Promise<unknown>): Promise<unknown> {
  try {
    await operation;
  } catch (caught) {
    return caught;
  }
  return assert.fail("The operation did not fail.");
}

const primaryGroups = [...corpus.connections.primary.sourceGroups];

test("signIn registers, authorizes through consent, exchanges the code and connects", async () => {
  await withConnector(
    { allowedSourceGroups: primaryGroups, roleTitles },
    async (fake) => {
      const consent = fake.consentPort();
      const session = await signIn(signInOptions(fake, consent));
      try {
        assert.equal(fake.registeredClients, 1);
        assert.equal(fake.tokensIssued, 1);
        assert.equal(consent.accepted.length, 1);
        assert.equal(consent.accepted[0]?.inviteToken, inviteToken);
        assert.equal(consent.accepted[0]?.contactName, "Wren Calloway");
        assert.deepEqual(
          consent.accepted[0]?.sourceGroups,
          corpus.connections.primary.sourceGroups,
        );
        const paths = fake.log.map((entry) => entry.path);
        for (const expected of [
          "/mcp",
          "/.well-known/oauth-protected-resource/mcp",
          "/.well-known/oauth-authorization-server",
          "/oauth/register",
          "/oauth/authorize",
          "/oauth/token",
        ])
          assert.ok(paths.includes(expected), expected);
      } finally {
        await session.close();
      }
    },
  );
});

test("the consent port is closed once Allow is done, before the session is used and not again", async () => {
  await withConnector(
    { allowedSourceGroups: primaryGroups, roleTitles },
    async (fake) => {
      const consent = fake.consentPort();
      const session = await signIn(signInOptions(fake, consent));
      try {
        assert.deepEqual(consent.closes(), { count: 1, toolCallsAtClose: 0 });
        await mcpToolPort(session.client).call("provena_connection_status", {});
        assert.equal(consent.closes().count, 1);
      } finally {
        await session.close();
      }
      assert.equal(consent.closes().count, 1);
    },
  );
});

test("the consent port is closed when sign-in stops", async () => {
  await withConnector({ allowedSourceGroups: primaryGroups }, async (fake) => {
    const consent = fake.consentPort("needs_review");
    await failureOf(signIn(signInOptions(fake, consent)));
    assert.equal(consent.closes().count, 1);
  });
});

test("a whole sync of the primary profile sends its items and reports each ask", async () => {
  await withConnector(
    { allowedSourceGroups: primaryGroups, roleTitles },
    async (fake) => {
      const session = await signIn(signInOptions(fake, fake.consentPort()));
      try {
        const report = await runSync(mcpToolPort(session.client), {
          corpus,
          profile: "primary",
          availableSourceGroups: primaryGroups,
          partCharacters: 1500,
          runId: "t1",
          sleep: () => Promise.resolve(),
        });
        assert.equal(report.rounds, 1);
        assert.deepEqual(report.fixtures, {
          company_overview: "accepted",
          org_chart: "accepted",
          org_chart_revised: "accepted",
          board_update: "accepted",
          planning_notes_instruction: "accepted",
          founder_background: "accepted",
          platform_job_description: "accepted",
          platform_kickoff: "accepted",
          platform_hiring_thread: "accepted",
          platform_email_thread: "source_not_allowed",
          graduate_job_description: "accepted",
        });
        assert.deepEqual(report.askResults, {
          found: 8,
          nothing_found: 19,
          source_unavailable: 0,
          declined: 0,
        });
        assert.deepEqual(report.calls.provena_finish_request, { ok: 3 });
        assert.deepEqual(report.calls.provena_connection_status, { ok: 1 });
        assert.deepEqual(report.calls.provena_start_sync, { ok: 2 });
        // The long items arrived in parts and joined back to the exact text.
        const submitted = fake.submissions.filter(
          (entry) => entry.title === "Northwind board update",
        );
        assert.ok(submitted.length > 1);
        assert.equal(
          submitted.map((entry) => entry.content).join(""),
          corpus.items.find((entry) => entry.key === "board_update")?.content,
        );
        assert.deepEqual(
          fake.results.filter((entry) => entry.outcome === "found").length,
          8,
        );
      } finally {
        await session.close();
      }
    },
  );
});

test("the second profile sends its own items and a repeat of the first one's text is a duplicate", async () => {
  await withConnector(
    {
      allowedSourceGroups: [...corpus.connections.second.sourceGroups],
      roleTitles,
    },
    async (fake) => {
      const first = await signIn(signInOptions(fake, fake.consentPort()));
      await first.close();
      const session = await signIn(
        signInOptions(fake, fake.consentPort(), "second"),
      );
      try {
        const report = await runSync(mcpToolPort(session.client), {
          corpus,
          profile: "second",
          availableSourceGroups: [...corpus.connections.second.sourceGroups],
          partCharacters: 1500,
          runId: "t2",
          sleep: () => Promise.resolve(),
        });
        assert.deepEqual(report.fixtures, {
          company_one_pager_old: "accepted",
          platform_kickoff: "accepted",
          platform_email_thread: "accepted",
          graduate_kickoff: "accepted",
        });
      } finally {
        await session.close();
      }
    },
  );
});

test("an access token that ends is refreshed with the refresh token and the sync goes on", async () => {
  await withConnector(
    { allowedSourceGroups: primaryGroups, roleTitles },
    async (fake) => {
      const consent = fake.consentPort();
      const requests: { streamProbe?: Promise<Response> } = {};
      const session = await signIn({
        ...signInOptions(fake, consent),
        fetch: (input, init) => {
          const response = fetch(input, init);
          if (init?.method === "GET" && String(input) === fake.mcpUrl.href) {
            requests.streamProbe = response;
          }
          return response;
        },
      });
      try {
        const tools = mcpToolPort(session.client);
        assert.equal(
          (await tools.call("provena_connection_status", {})).ok,
          true,
        );
        // The SDK opens a background stream after initialization. Finish that probe while
        // the token is valid so the tool call alone exercises the refresh.
        assert.equal((await requests.streamProbe)?.status, 405);
        fake.expireAccessTokens();
        assert.equal(
          (await tools.call("provena_connection_status", {})).ok,
          true,
        );
        assert.equal(fake.refreshes, 1);
        assert.equal(fake.registeredClients, 1);
        assert.equal(consent.accepted.length, 1);
      } finally {
        await session.close();
      }
    },
  );
});

test("a rate limit is waited out and the same call is retried", async () => {
  await withConnector(
    { allowedSourceGroups: primaryGroups, roleTitles, rateLimitFirst: 2 },
    async (fake) => {
      const session = await signIn(signInOptions(fake, fake.consentPort()));
      const waits: number[] = [];
      try {
        const report = await runSync(mcpToolPort(session.client), {
          corpus,
          profile: "primary",
          availableSourceGroups: primaryGroups,
          partCharacters: 1500,
          runId: "t3",
          sleep: (milliseconds) => {
            waits.push(milliseconds);
            return Promise.resolve();
          },
        });
        assert.deepEqual(waits, [1000, 1000]);
        assert.deepEqual(report.calls.provena_start_sync, {
          rate_limited: 2,
          ok: 2,
        });
      } finally {
        await session.close();
      }
    },
  );
});

test("a rate limit that does not lift stops the run after three retries", async () => {
  await withConnector(
    { allowedSourceGroups: primaryGroups, roleTitles, rateLimitFirst: 99 },
    async (fake) => {
      const session = await signIn(signInOptions(fake, fake.consentPort()));
      try {
        const caught = await failureOf(
          runSync(mcpToolPort(session.client), {
            corpus,
            profile: "primary",
            availableSourceGroups: primaryGroups,
            partCharacters: 1500,
            runId: "t4",
            sleep: () => Promise.resolve(),
          }),
        );
        assert.ok(caught instanceof SimulatedSyncFailure);
        assert.equal(caught.reason, "rate_limited");
        assert.equal(fake.toolCalls, 4);
      } finally {
        await session.close();
      }
    },
  );
});

test("consent that needs review stops sign-in with no token exchange", async () => {
  await withConnector({ allowedSourceGroups: primaryGroups }, async (fake) => {
    const caught = await failureOf(
      signIn(signInOptions(fake, fake.consentPort("needs_review"))),
    );
    assert.ok(caught instanceof SignInFailed);
    assert.equal(caught.reason, "consent_needs_review");
    assert.equal(fake.tokensIssued, 0);
    assert.ok(!fake.log.some((entry) => entry.path === "/oauth/token"));
  });
});

test("consent that is refused any other way stops sign-in", async () => {
  for (const outcome of [
    "unavailable",
    "invite_required",
    "invalid_request",
  ] as const)
    await withConnector(
      { allowedSourceGroups: primaryGroups },
      async (fake) => {
        const caught = await failureOf(
          signIn(signInOptions(fake, fake.consentPort(outcome))),
        );
        assert.ok(caught instanceof SignInFailed);
        assert.equal(caught.reason, "consent_refused");
        assert.equal(fake.tokensIssued, 0);
      },
    );
});

test("a callback whose state or redirect does not match stops sign-in", async () => {
  await withConnector({ allowedSourceGroups: primaryGroups }, async (fake) => {
    const wrongState = fake.consentPort(undefined, (answer) =>
      answer.outcome === "connected" ? { ...answer, state: "other" } : answer,
    );
    const caught = await failureOf(signIn(signInOptions(fake, wrongState)));
    assert.ok(caught instanceof SignInFailed);
    assert.equal(caught.reason, "callback_mismatch");
    assert.equal(fake.tokensIssued, 0);
  });
  await withConnector({ allowedSourceGroups: primaryGroups }, async (fake) => {
    const wrongRedirect = fake.consentPort(undefined, (answer) =>
      answer.outcome === "connected"
        ? { ...answer, redirectUri: "http://127.0.0.1:1/other" }
        : answer,
    );
    const caught = await failureOf(signIn(signInOptions(fake, wrongRedirect)));
    assert.ok(caught instanceof SignInFailed);
    assert.equal(caught.reason, "callback_mismatch");
  });
});

test("a closed gate is reported as an unavailable connector", async () => {
  await withConnector({ gate: "off" }, async (fake) => {
    const consent = fake.consentPort();
    const caught = await failureOf(signIn(signInOptions(fake, consent)));
    assert.ok(caught instanceof SignInFailed);
    assert.equal(caught.reason, "connector_unavailable");
    assert.equal(consent.accepted.length, 0);
    assert.deepEqual(
      fake.log.map((entry) => entry.path),
      ["/mcp"],
    );
  });
});

test("an authorize route that redirects anywhere but the consent page stops sign-in before consent", async () => {
  await withConnector(
    {
      allowedSourceGroups: primaryGroups,
      consentPageLocation: (origin) => `${origin}/callback?error=access_denied`,
    },
    async (fake) => {
      const consent = fake.consentPort();
      const caught = await failureOf(signIn(signInOptions(fake, consent)));
      assert.ok(caught instanceof SignInFailed);
      assert.equal(caught.reason, "authorize_failed");
      assert.equal(consent.accepted.length, 0);
    },
  );
});

test("an authorize redirect to a host off this machine is refused before consent", async () => {
  await withConnector(
    {
      allowedSourceGroups: primaryGroups,
      consentPageLocation: (_origin, handle) =>
        `https://example.com/connect/mcp/authorize/${handle}`,
    },
    async (fake) => {
      const consent = fake.consentPort();
      const caught = await failureOf(signIn(signInOptions(fake, consent)));
      assert.ok(caught instanceof LocalOriginRefused);
      assert.equal(consent.accepted.length, 0);
    },
  );
});

test("a token endpoint off this machine is never requested", async () => {
  const requested: string[] = [];
  await withConnector(
    {
      allowedSourceGroups: primaryGroups,
      tokenEndpoint: "https://example.com/oauth/token",
    },
    async (fake) => {
      const caught = await failureOf(
        signIn({
          ...signInOptions(fake, fake.consentPort()),
          fetch: (url, init) => {
            requested.push(String(url));
            return fetch(url, init);
          },
        }),
      );
      assert.ok(caught instanceof LocalOriginRefused);
      assert.ok(requested.every((url) => url.startsWith("http://127.0.0.1:")));
      assert.equal(fake.tokensIssued, 0);
    },
  );
});

test("signIn refuses a connector off this machine before any request", async () => {
  let requests = 0;
  const caught = await failureOf(
    signIn({
      connectorUrl: new URL("https://example.com/mcp"),
      inviteToken,
      contact: corpus.connections.primary,
      consent: {
        accept: () => Promise.reject(new Error("never")),
        close: () => Promise.resolve(),
      },
      fetch: () => {
        requests += 1;
        return Promise.reject(new Error("never"));
      },
    }),
  );
  assert.ok(caught instanceof LocalOriginRefused);
  assert.equal(requests, 0);
});

test("a tool that fails stops the run with a closed reason", async () => {
  const tools: SyncToolPort = {
    call: () =>
      Promise.resolve({
        ok: false,
        code: "tool_failed",
        retryAfterSeconds: null,
      }),
  };
  const caught = await failureOf(
    runSync(tools, {
      corpus,
      profile: "primary",
      availableSourceGroups: primaryGroups,
      partCharacters: 1500,
      runId: "t5",
      sleep: () => Promise.resolve(),
    }),
  );
  assert.ok(caught instanceof SimulatedSyncFailure);
  assert.equal(caught.reason, "tool_error");
  assert.doesNotMatch(caught.message, /tool_failed/u);
});

test("a sync that never drains stops after five rounds", async () => {
  const tools: SyncToolPort = {
    call: (name) => {
      if (name === "provena_start_sync")
        return Promise.resolve({
          ok: true,
          data: {
            requests: [
              {
                requestId: "r",
                scope: "company",
                roleTitle: null,
                roleReference: null,
                asks: [
                  {
                    askId: "a",
                    ask: "What the company does and the products it sells.",
                  },
                ],
              },
            ],
          },
        });
      if (name === "provena_submit_context")
        return Promise.resolve({
          ok: true,
          data: { outcome: "accepted" },
        });
      return Promise.resolve({ ok: true, data: { outcome: "recorded" } });
    },
  };
  const caught = await failureOf(
    runSync(tools, {
      corpus,
      profile: "primary",
      availableSourceGroups: primaryGroups,
      partCharacters: 1500,
      runId: "t6",
      sleep: () => Promise.resolve(),
    }),
  );
  assert.ok(caught instanceof SimulatedSyncFailure);
  assert.equal(caught.reason, "rounds_exhausted");
});

test("an ask the catalogue does not know stops the run", async () => {
  const tools: SyncToolPort = {
    call: () =>
      Promise.resolve({
        ok: true,
        data: {
          requests: [
            {
              requestId: "r",
              scope: "company",
              roleTitle: null,
              roleReference: null,
              asks: [{ askId: "a", ask: "A question nobody wrote." }],
            },
          ],
        },
      }),
  };
  const caught = await failureOf(
    runSync(tools, {
      corpus,
      profile: "primary",
      availableSourceGroups: primaryGroups,
      partCharacters: 1500,
      runId: "t7",
      sleep: () => Promise.resolve(),
    }),
  );
  assert.ok(caught instanceof SimulatedSyncFailure);
  assert.equal(caught.reason, "unknown_ask");
});

test("a Member's question is reported as nothing found and never stops the run", async () => {
  let started = 0;
  const submitted: unknown[] = [];
  const finished: unknown[] = [];
  const tools: SyncToolPort = {
    call: (name, args) => {
      if (name === "provena_start_sync") {
        started += 1;
        return Promise.resolve({
          ok: true,
          data: {
            requests:
              started > 1
                ? []
                : [
                    {
                      requestId: "r",
                      scope: "company",
                      roleTitle: null,
                      roleReference: null,
                      asks: [
                        {
                          askId: "q",
                          author: "provena_member",
                          ask: "Why did the last two senior hires leave within a year?",
                        },
                      ],
                    },
                  ],
          },
        });
      }
      if (name === "provena_submit_context") submitted.push(args);
      if (name === "provena_finish_request") finished.push(args.results);
      return Promise.resolve({ ok: true, data: { outcome: "recorded" } });
    },
  };
  const report = await runSync(tools, {
    corpus,
    profile: "primary",
    availableSourceGroups: primaryGroups,
    partCharacters: 1500,
    runId: "t9",
    sleep: () => Promise.resolve(),
  });
  assert.deepEqual(submitted, []);
  assert.deepEqual(finished, [[{ askId: "q", outcome: "nothing_found" }]]);
  assert.equal(report.askResults.nothing_found, 1);
  assert.equal(JSON.stringify(report).includes("senior hires"), false);
});

test("an ask that claims a Provena author still has to be one of the catalogue's", async () => {
  const tools: SyncToolPort = {
    call: () =>
      Promise.resolve({
        ok: true,
        data: {
          requests: [
            {
              requestId: "r",
              scope: "company",
              roleTitle: null,
              roleReference: null,
              asks: [
                {
                  askId: "a",
                  author: "provena",
                  ask: "A question nobody wrote.",
                },
              ],
            },
          ],
        },
      }),
  };
  const caught = await failureOf(
    runSync(tools, {
      corpus,
      profile: "primary",
      availableSourceGroups: primaryGroups,
      partCharacters: 1500,
      runId: "t10",
      sleep: () => Promise.resolve(),
    }),
  );
  assert.ok(caught instanceof SimulatedSyncFailure);
  assert.equal(caught.reason, "unknown_ask");
});

test("a part that is not received before the last stops the item and is reported as it was answered", async () => {
  const submitted: unknown[] = [];
  let started = 0;
  const tools: SyncToolPort = {
    call: (name, args) => {
      if (name === "provena_start_sync") {
        started += 1;
        return Promise.resolve({
          ok: true,
          data: {
            requests:
              started > 1
                ? []
                : [
                    {
                      requestId: "r",
                      scope: "role",
                      roleTitle: "Platform Engineer",
                      roleReference: "ref",
                      asks: [
                        {
                          askId: "a1",
                          ask: "Notes or a transcript from the intake or kickoff meeting for this role.",
                        },
                      ],
                    },
                  ],
          },
        });
      }
      if (name === "provena_submit_context") {
        submitted.push(args.partIndex);
        return Promise.resolve({
          ok: true,
          data: { outcome: "source_not_allowed" },
        });
      }
      return Promise.resolve({ ok: true, data: { outcome: "recorded" } });
    },
  };
  const report = await runSync(tools, {
    corpus,
    profile: "primary",
    availableSourceGroups: primaryGroups,
    partCharacters: 500,
    runId: "t8",
    sleep: () => Promise.resolve(),
  });
  assert.deepEqual(submitted, [1]);
  assert.equal(report.fixtures.platform_kickoff, "source_not_allowed");
  assert.equal(report.askResults.source_unavailable, 1);
});

test("the closed session can be closed again", async () => {
  await withConnector({ allowedSourceGroups: primaryGroups }, async (fake) => {
    const session: SignedInSession = await signIn(
      signInOptions(fake, fake.consentPort()),
    );
    await session.close();
    await session.close();
  });
});
