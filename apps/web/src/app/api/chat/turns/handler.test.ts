// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/observability", () => ({ webLogger: { info: vi.fn() } }));
vi.mock("@/lib/auth/require-member", () => ({ readActiveMember: vi.fn() }));
vi.mock("@provena/config/web-server", () => ({ loadWebServerConfig: vi.fn() }));
vi.mock("@provena/database", () => ({ createDatabase: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));

const sentry = vi.hoisted(() => ({
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  captureRequestError: vi.fn(),
  setContext: vi.fn(),
  setExtra: vi.fn(),
}));
vi.mock("@sentry/nextjs", () => sentry);

import type { AgentProposalCreationPort } from "@provena/application";
import {
  emptySourcingBrief,
  type AgentCompanyLookupRequest,
} from "@provena/contracts";
import type { ActiveMember } from "@provena/domain";
import { createLogger } from "@provena/observability";
import {
  FakeAgentModel,
  FakeAgentToolPorts,
  FakeAgentTurnStore,
  FakeJobDescriptionResolver,
  RecordingAgentAuditContext,
  agentToolFakeIds as ids,
  assertNoPersonalData,
  syntheticPersonalData,
  testUuid,
  type FakeAgentStep,
  type FakeAgentTurnStoreOptions,
} from "@provena/testkit";

import {
  createChatTurnsHandler,
  type ChatTurnLogFields,
  type ChatTurnsConfig,
  type ChatTurnsHandlerDependencies,
} from "./handler";

const origin = "https://app.example.test";
const member = {
  authUserId: ids.authUserId,
  id: ids.memberId,
} as unknown as ActiveMember;
const jobUrl = "https://jobs.example.test/payments-engineer";
const rolesCall = {
  input: { companyId: null, status: null },
  toolName: "roles_list",
};

type Overrides = Partial<ChatTurnsHandlerDependencies>;

/** A brief with the four required items answered "any", as the Member would leave it. */
function readyBrief() {
  const empty = emptySourcingBrief(null);
  const anyCompanies = {
    answer: {
      any: true,
      companies: [],
      description: null,
      quantifier: "any" as const,
    },
    citations: [],
    skipReason: null,
    source: "member" as const,
    status: "answered" as const,
  };
  return {
    briefJson: {
      ...empty,
      items: {
        ...empty.items,
        excluded_companies: anyCompanies,
        location: {
          answer: {
            any: true,
            countryCodes: [],
            places: [],
            relocationOk: null,
            workMode: "any" as const,
          },
          citations: [],
          skipReason: null,
          source: "member" as const,
          status: "answered" as const,
        },
        seniority: {
          answer: {
            any: true,
            leadsTeam: null,
            levels: [],
            maxYears: null,
            minYears: null,
          },
          citations: [],
          skipReason: null,
          source: "member" as const,
          status: "answered" as const,
        },
        target_companies: anyCompanies,
      },
    },
    source: "member" as const,
  };
}

const proposeSearchInput = {
  preferences: [],
  prompt: [
    { source: "member", text: "Staff engineers for payments platforms." },
  ],
  roleId: ids.roleA1,
  variants: [{ numResults: 20, query: "staff engineers building payments" }],
};

function setup(
  script: readonly FakeAgentStep[] = [
    { toolCalls: [rolesCall] },
    { text: ["You have ", "three roles."] },
  ],
  options: FakeAgentTurnStoreOptions & {
    config?: Partial<ChatTurnsConfig>;
    overrides?: Overrides;
    tools?: ConstructorParameters<typeof FakeAgentToolPorts>[0];
  } = {},
) {
  const store = new FakeAgentTurnStore(options);
  const model = new FakeAgentModel(script);
  const audit = new RecordingAgentAuditContext();
  const tools = new FakeAgentToolPorts({
    ...options.tools,
    auditContext: audit,
  });
  const resolver = new FakeJobDescriptionResolver(
    { [jobUrl]: { text: "Own payments reliability." } },
    tools,
  );
  const logs: ChatTurnLogFields[] = [];
  const tasks: Promise<unknown>[] = [];
  const opened: string[] = [];
  const proposals: Parameters<
    AgentProposalCreationPort["createAgentProposedAction"]
  >[0][] = [];
  const runnerTokens: string[] = [];
  const lookups: {
    correlationId: string;
    request: AgentCompanyLookupRequest;
  }[] = [];
  let closed = 0;
  let nextId = 0;
  const dependencies: ChatTurnsHandlerDependencies = {
    agentModel: () => model,
    clock: { nowMs: () => Date.now() },
    companyLookup: async (request, correlationId) => {
      lookups.push({ correlationId, request });
      return {
        companies: [
          {
            description: null,
            foundedYear: null,
            fundingTotalUsd: null,
            headcount: null,
            headquarters: null,
            latestRound: null,
            name: "Northwind Synthetic",
            providerCompanyId: "northwind",
          },
        ],
        droppedCount: 0,
        outcome: "found",
      };
    },
    jobDescriptions: resolver,
    loadConfig: () => ({
      appOrigin: origin,
      databaseUrl: "postgresql://synthetic",
      openAiApiKey: "synthetic-key",
      ...options.config,
    }),
    log: (fields) => logs.push(fields),
    newId: () => testUuid(7000 + (nextId += 1)),
    openDatabase: (url) => {
      opened.push(url);
      return {
        ...store,
        ...tools,
        beginAgentToolCall: async (command) => {
          runnerTokens.push(command.runnerToken);
          return store.beginAgentToolCall(command);
        },
        close: async () => {
          closed += 1;
        },
        withAgentContext: audit.withAgentContext,
        createAgentProposedAction: async (command) => {
          proposals.push(command);
          return {
            expiresAt: new Date("2026-11-13T12:30:00.000Z"),
            outcome: "created",
            payloadSha256: "a".repeat(64),
            proposalId: testUuid(7900),
          };
        },
      };
    },
    openGates: () => [],
    readMember: async () => ({ member, status: "active" }),
    readPilot: async () => "enrolled",
    schedule: (task) => {
      tasks.push(task());
    },
    ...options.overrides,
  };
  return {
    audit,
    closed: () => closed,
    handle: createChatTurnsHandler(dependencies),
    tools,
    logs,
    lookups,
    model,
    opened,
    proposals,
    resolver,
    runnerTokens,
    settled: () => Promise.all(tasks),
    store,
  };
}

const body = (overrides: Record<string, unknown> = {}) => ({
  conversationId: null,
  focus: null,
  idempotencyKey: testUuid(6001),
  message: "Which roles do I have?",
  retryOfTurnId: null,
  ...overrides,
});

function post(
  payload: unknown = body(),
  headers: Record<string, string> = {},
): Request {
  return new Request(`${origin}/api/chat/turns`, {
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
    headers: {
      "content-type": "application/json",
      origin,
      ...headers,
    },
    method: "POST",
  });
}

type Chunk = { type: string } & Record<string, unknown>;

function chunksOf(text: string): Chunk[] {
  return text
    .split("\n\n")
    .map((block) => block.trim())
    .filter((block) => block.startsWith("data: ") && !block.endsWith("[DONE]"))
    .map((block) => JSON.parse(block.slice("data: ".length)) as Chunk);
}

async function refusal(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return (await response.json()) as Record<string, unknown>;
}

describe("a normal turn", () => {
  it("streams text and a typed tool result and saves the whole turn", async () => {
    const { handle, logs, settled, store } = setup();
    const response = await handle(post());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const chunks = chunksOf(await response.text());
    await settled();

    expect(chunks[0]).toMatchObject({ type: "start" });
    const tool = chunks.filter(
      (chunk) => chunk.type === "data-agent-tool-call",
    );
    expect(tool).toHaveLength(2);
    expect(tool[0]).toMatchObject({
      data: { kind: "role_list", state: { status: "running" } },
    });
    expect(tool[1]).toMatchObject({
      data: { kind: "role_list", state: { status: "ok" } },
      id: tool[0]?.id,
    });
    expect(
      chunks
        .filter((chunk) => chunk.type === "text-delta")
        .map((chunk) => chunk.delta)
        .join(""),
    ).toBe("You have three roles.");
    const turnParts = chunks.filter(
      (chunk) => chunk.type === "data-agent-turn",
    );
    expect(turnParts.at(-1)).toMatchObject({
      data: { errorCode: null, status: "succeeded" },
    });
    expect(chunks.at(-1)).toEqual({ type: "finish" });

    expect(store.requests).toHaveLength(1);
    expect(store.requests[0]).toMatchObject({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      messageText: "Which roles do I have?",
    });
    expect(
      store.messages.map((message) => [message.author, message.text]),
    ).toEqual([
      ["member", "Which roles do I have?"],
      ["assistant", ""],
      ["assistant", "You have three roles."],
    ]);
    expect(store.toolCalls).toHaveLength(1);
    expect(store.toolCalls[0]).toMatchObject({
      resultKind: "role_list",
      status: "ok",
      toolName: "roles_list",
    });
    expect(store.toolCalls[0]?.resultJson).toMatchObject({ status: "ok" });
    expect(store.toolCalls[0]?.modelResultJson).not.toBeNull();
    expect(store.turns[0]).toMatchObject({ status: "succeeded", stepCount: 2 });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      outcome: "succeeded",
      steps: 2,
      tool_calls: 1,
    });
  });

  it("runs the tool in the Member's own context and focus", async () => {
    const { handle, settled, store } = setup([
      {
        toolCalls: [{ input: {}, toolName: "whoami" }],
      },
      { text: ["Hello."] },
    ]);
    const response = await handle(
      post(body({ focus: { companyId: ids.companyA, roleId: null } })),
    );
    await response.text();
    await settled();
    expect(store.requests[0]).toMatchObject({
      focusCompanyId: ids.companyA,
      focusRoleId: null,
    });
    expect(store.toolCalls[0]?.resultJson).toMatchObject({
      data: {
        focus: { companyId: ids.companyA, roleId: null },
        memberId: ids.memberId,
      },
      status: "ok",
    });
  });

  it("runs every tool call inside an audit context of the turn, the call and the runner token", async () => {
    const { audit, handle, runnerTokens, settled, store, tools } = setup([
      {
        toolCalls: [
          {
            input: { companyId: ids.companyA, roleId: null },
            toolName: "focus_set",
          },
        ],
      },
      { toolCalls: [rolesCall] },
      { text: ["Done."] },
    ]);
    const response = await handle(post(body()));
    await response.text();
    await settled();

    const turn = store.turns[0];
    expect(store.toolCalls).toHaveLength(2);
    expect(audit.opened).toEqual(
      store.toolCalls.map((call) => ({
        kind: "turn",
        runnerToken: runnerTokens[0],
        toolCallId: call.toolCallId,
        turnId: turn?.id,
      })),
    );
    // The write the first tool made, and the read the second made, each ran
    // inside the context of its own call and none ran outside one.
    expect(tools.contextsAtCall).toHaveLength(tools.calls.length);
    expect(tools.contextsAtCall.every((context) => context !== null)).toBe(
      true,
    );
    expect(audit.active).toBeNull();
  });

  it("reads a job description link through the injected resolver, inside the turn's audit context", async () => {
    const { audit, handle, resolver, settled, store, tools } = setup([
      {
        toolCalls: [
          {
            input: {
              jobDescription: { kind: "url", url: jobUrl },
              title: "Payments Engineer",
            },
            toolName: "roles_create_draft",
          },
        ],
      },
      { text: ["Created a draft."] },
    ]);
    const response = await handle(
      post(body({ focus: { companyId: ids.companyA, roleId: null } })),
    );
    await response.text();
    await settled();

    expect(resolver.calls).toMatchObject([
      { correlationId: testUuid(7001), sourceUrl: jobUrl },
    ]);
    expect(store.toolCalls[0]?.resultJson).toMatchObject({
      data: { jobDescription: { sourceKind: "url" }, status: "draft" },
      status: "ok",
    });
    const created = tools.calls.indexOf("createDraftRole");
    expect(created).toBeGreaterThanOrEqual(0);
    expect(tools.contextsAtCall[created]).toMatchObject({ kind: "turn" });
    expect(audit.active).toBeNull();
  });

  it("binds a proposal to the turn's fence without handing the runner token to the tool", async () => {
    const { handle, proposals, runnerTokens, settled, store } = setup(
      [
        {
          toolCalls: [
            {
              input: proposeSearchInput,
              toolName: "sourcing_propose_search",
            },
          ],
        },
        { text: ["I proposed it."] },
      ],
      {
        overrides: { openGates: () => ["exa_search"] },
        tools: { sourcingBriefVersions: [readyBrief()] },
      },
    );
    const response = await handle(
      post(body({ focus: { companyId: ids.companyA, roleId: ids.roleA1 } })),
    );
    await response.text();
    await settled();

    const turn = store.turns[0];
    const call = store.toolCalls[0];
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      runnerToken: runnerTokens[0],
      tier: "spend",
      toolCallId: call?.toolCallId,
      turnId: turn?.id,
    });
    expect(store.toolCalls[0]?.resultJson).toMatchObject({
      proposalId: testUuid(7900),
      status: "proposed",
    });
    expect(runnerTokens[0]).toEqual(expect.any(String));
    // Neither the stored result nor what the model saw holds the token.
    for (const stored of [call?.resultJson, call?.modelResultJson]) {
      expect(JSON.stringify(stored)).not.toContain(String(runnerTokens[0]));
    }
  });

  it("binds a company lookup to its own turn and call while the paid search gate is closed", async () => {
    const { handle, lookups, settled, store } = setup(
      [
        {
          toolCalls: [
            {
              input: {
                numResults: 5,
                query: "payments infrastructure startups",
              },
              toolName: "company_lookup",
            },
          ],
        },
        { text: ["I found one."] },
      ],
      {},
    );
    const response = await handle(post());
    await response.text();
    await settled();

    expect(lookups).toEqual([
      {
        correlationId: testUuid(7001),
        request: {
          numResults: 5,
          query: "payments infrastructure startups",
          toolCallId: store.toolCalls[0]?.toolCallId,
          turnId: store.turns[0]?.id,
        },
      },
    ]);
    expect(store.toolCalls[0]?.resultJson).toMatchObject({
      data: { companies: [{ providerCompanyId: "northwind" }] },
      status: "ok",
    });
  });

  it("saves the target companies a Member names from their own lookups while the paid search gate is closed", async () => {
    const named = [
      { name: "Northwind Synthetic", providerCompanyId: "northwind" },
      { name: "Contoso Synthetic", providerCompanyId: "contoso" },
      { name: "Fabrikam Synthetic", providerCompanyId: "fabrikam" },
    ];
    const lookupInput = (company: { name: string }) => ({
      input: { numResults: 3, query: company.name },
      toolName: "company_lookup",
    });
    const flat = {
      any: null,
      companies: named,
      countryCodes: null,
      currency: null,
      degreeLevels: null,
      description: null,
      fields: null,
      fundingStages: null,
      highGrowth: null,
      industries: null,
      leadsTeam: null,
      levels: null,
      max: null,
      maxYears: null,
      min: null,
      minTotalRaisedUsd: null,
      minYears: null,
      mustHaves: null,
      note: null,
      places: null,
      quantifier: "current",
      relocationOk: null,
      schools: null,
      workMode: null,
    };
    const lookups: AgentCompanyLookupRequest[] = [];
    const { handle, settled, store, tools } = setup(
      [
        {
          toolCalls: [
            { input: { roleId: ids.roleA1 }, toolName: "sourcing_get_brief" },
          ],
        },
        { toolCalls: named.map(lookupInput) },
        {
          toolCalls: [
            {
              input: {
                changes: [
                  {
                    answer: flat,
                    educationRequiredBy: null,
                    item: "target_companies",
                    origin: "member",
                    roleBrainCitations: null,
                    roleBrainOrdinal: null,
                    status: "answered",
                  },
                ],
                expectedVersion: 1,
                roleId: ids.roleA1,
              },
              toolName: "sourcing_update_brief",
            },
          ],
        },
        { text: ["Added all three."] },
      ],
      {
        overrides: {
          companyLookup: async (request) => {
            lookups.push(request);
            const company = named.find(
              (candidate) => candidate.name === request.query,
            );
            return company === undefined
              ? { code: "unavailable", outcome: "failed" }
              : {
                  companies: [
                    {
                      description: null,
                      foundedYear: null,
                      fundingTotalUsd: null,
                      headcount: null,
                      headquarters: null,
                      latestRound: null,
                      ...company,
                    },
                  ],
                  droppedCount: 0,
                  outcome: "found",
                };
          },
        },
        tools: {
          groundedCompanies: named,
          sourcingBriefVersions: [
            { briefJson: emptySourcingBrief(null), source: "member" },
          ],
        },
      },
    );
    const response = await handle(
      post(
        body({
          focus: { companyId: ids.companyA, roleId: ids.roleA1 },
          message: "Target Northwind, Contoso and Fabrikam Synthetic.",
        }),
      ),
    );
    await response.text();
    await settled();

    expect(store.turns[0]).toMatchObject({ status: "succeeded" });
    expect(lookups).toEqual(
      named.map((company, index) => ({
        numResults: 3,
        query: company.name,
        toolCallId: store.toolCalls[index + 1]?.toolCallId,
        turnId: store.turns[0]?.id,
      })),
    );
    expect(new Set(lookups.map((lookup) => lookup.toolCallId)).size).toBe(3);
    expect(tools.sourcingBriefVersions).toHaveLength(2);
    expect(
      tools.sourcingBriefVersions[1]?.briefJson.items.target_companies,
    ).toMatchObject({
      answer: { companies: named },
      status: "answered",
    });
  });

  it("offers and runs the paid search tool only while the gate is open", async () => {
    const { handle, proposals, settled, store } = setup(
      [
        {
          toolCalls: [
            {
              input: proposeSearchInput,
              toolName: "sourcing_propose_search",
            },
          ],
        },
        { text: ["Done."] },
      ],
      {},
    );
    const response = await handle(
      post(body({ focus: { companyId: ids.companyA, roleId: ids.roleA1 } })),
    );
    await response.text();
    await settled();

    // The tool was never offered, so a model that names it anyway fails the
    // turn before any call is stored.
    expect(proposals).toEqual([]);
    expect(store.toolCalls).toEqual([]);
    expect(store.turns[0]).toMatchObject({
      errorCode: "model_output_invalid",
      status: "failed",
    });
  });

  it("closes the database once the run has finished", async () => {
    const { closed, handle, settled } = setup();
    const response = await handle(post());
    await response.text();
    await settled();
    expect(closed()).toBe(1);
  });
});

describe("a client that disconnects", () => {
  it("still finishes and saves the turn", async () => {
    const { handle, settled, store } = setup([
      { chunkDelayMs: 20, text: ["one ", "two ", "three ", "four"] },
    ]);
    const response = await handle(post());
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await settled();
    expect(store.turns[0]).toMatchObject({ status: "succeeded", stepCount: 1 });
    expect(store.doorCalls).toContain("completeAgentTurn");
    expect(store.messages.at(-1)?.text).toBe("one two three four");
  });
});

describe("refusals", () => {
  it("answers 401 for no session and writes nothing", async () => {
    const { handle, opened, store } = setup(undefined, {
      overrides: { readMember: async () => ({ status: "unauthenticated" }) },
    });
    const response = await handle(post());
    expect(response.status).toBe(401);
    expect(await refusal(response)).toEqual({
      code: "unauthenticated",
      status: "refused",
    });
    expect(opened).toEqual([]);
    expect(store.requests).toEqual([]);
  });

  it("answers 403 for a revoked Member before reading the body or opening a database", async () => {
    const { handle, opened } = setup(undefined, {
      overrides: { readMember: async () => ({ status: "forbidden" }) },
    });
    const response = await handle(post("not even json"));
    expect(response.status).toBe(403);
    expect((await refusal(response)).code).toBe("actor_forbidden");
    expect(opened).toEqual([]);
  });

  it("answers 404 for a Member who is not enrolled, before the body, a database or a turn", async () => {
    const readPilot = vi.fn(async () => "not_enrolled" as const);
    const { handle, logs, opened, store } = setup(undefined, {
      overrides: { readPilot },
    });
    const response = await handle(post("not even json"));
    expect(response.status).toBe(404);
    expect(await refusal(response)).toEqual({
      code: "not_found",
      status: "refused",
    });
    expect(readPilot).toHaveBeenCalledExactlyOnceWith(member);
    expect(opened).toEqual([]);
    expect(store.requests).toEqual([]);
    expect(store.messages).toEqual([]);
    expect(logs).toMatchObject([{ code: "not_found", outcome: "refused" }]);
  });

  it("answers 503 when the pilot cannot be read, and starts nothing", async () => {
    const { handle, opened, store } = setup(undefined, {
      overrides: { readPilot: async () => "unavailable" },
    });
    const response = await handle(post());
    expect(response.status).toBe(503);
    expect((await refusal(response)).code).toBe("unavailable");
    expect(opened).toEqual([]);
    expect(store.requests).toEqual([]);
  });

  it("does not read the pilot for a request without a Member", async () => {
    const readPilot = vi.fn(async () => "enrolled" as const);
    const { handle } = setup(undefined, {
      overrides: {
        readMember: async () => ({ status: "unauthenticated" }),
        readPilot,
      },
    });
    await handle(post());
    expect(readPilot).not.toHaveBeenCalled();
  });

  it("answers 503 when the Member check cannot run", async () => {
    const { handle, opened } = setup(undefined, {
      overrides: {
        readMember: async () => ({
          error: new Error("down"),
          status: "unavailable",
        }),
      },
    });
    const response = await handle(post());
    expect(response.status).toBe(503);
    expect((await refusal(response)).code).toBe("unavailable");
    expect(opened).toEqual([]);
  });

  it("answers 503 for any unexpected throw, with no detail", async () => {
    const { handle } = setup(undefined, {
      overrides: {
        readMember: async () => {
          throw new Error(`failure ${syntheticPersonalData.emailAddress}`);
        },
      },
    });
    const response = await handle(post());
    expect(response.status).toBe(503);
    expect(JSON.stringify(await refusal(response))).not.toContain(
      syntheticPersonalData.emailAddress,
    );
  });

  it("refuses a cross-origin or origin-less request and opens no database", async () => {
    const { handle, opened } = setup();
    for (const headers of [
      { origin: "https://evil.example.test" },
      { origin: `${origin}.evil.test` },
      { origin: "null" },
    ]) {
      const response = await handle(post(body(), headers));
      expect(response.status).toBe(403);
      expect((await refusal(response)).code).toBe("cross_origin");
    }
    const missing = new Request(`${origin}/api/chat/turns`, {
      body: JSON.stringify(body()),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect((await handle(missing)).status).toBe(403);
    expect(opened).toEqual([]);
  });

  it("refuses a form or text body with 415 and opens no database", async () => {
    const { handle, opened } = setup();
    for (const type of [
      "text/plain",
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=x",
    ]) {
      const response = await handle(post(body(), { "content-type": type }));
      expect(response.status).toBe(415);
      expect((await refusal(response)).code).toBe("unsupported_media_type");
    }
    expect(opened).toEqual([]);
  });

  it("refuses a body over 64 KiB with 413", async () => {
    const { handle, opened } = setup();
    const response = await handle(post(body({ message: "a".repeat(70_000) })));
    expect(response.status).toBe(413);
    expect((await refusal(response)).code).toBe("payload_too_large");
    expect(opened).toEqual([]);
  });

  it.each([
    ["an unknown field", body({ extra: true })],
    ["an empty message", body({ message: "" })],
    [
      "a message and a retry together",
      body({ conversationId: testUuid(1), retryOfTurnId: testUuid(2) }),
    ],
    ["no message and no retry", body({ message: null })],
    ["whitespace only", body({ message: " \n\t " })],
    [
      "a retry without a conversation",
      body({ message: null, retryOfTurnId: testUuid(2) }),
    ],
    ["not JSON", "{oops"],
  ])("answers 400 for %s", async (_name, payload) => {
    const { handle, store } = setup();
    const response = await handle(post(payload));
    expect(response.status).toBe(400);
    expect((await refusal(response)).code).toBe("invalid_request");
    expect(store.turns).toEqual([]);
  });

  it("answers 503 before writing anything when there is no model key", async () => {
    const { handle, opened, store } = setup(undefined, {
      config: { openAiApiKey: undefined },
    });
    const response = await handle(post());
    expect(response.status).toBe(503);
    expect((await refusal(response)).code).toBe("configuration_unavailable");
    expect(opened).toEqual([]);
    expect(store.messages).toEqual([]);
    expect(store.turns).toEqual([]);
  });

  it("answers 503 when the configuration cannot be loaded", async () => {
    const { handle, opened } = setup(undefined, {
      overrides: {
        loadConfig: () => {
          throw new Error("Invalid web server configuration");
        },
      },
    });
    const response = await handle(post());
    expect(response.status).toBe(503);
    expect((await refusal(response)).code).toBe("configuration_unavailable");
    expect(opened).toEqual([]);
  });

  it("answers 503 prompt_unavailable and writes nothing when no prompt is active", async () => {
    const { closed, handle, store } = setup(undefined, {
      refuseWith: "prompt_unavailable",
    });
    const response = await handle(post());
    expect(response.status).toBe(503);
    expect(await refusal(response)).toEqual({
      code: "prompt_unavailable",
      status: "refused",
    });
    expect(store.messages).toEqual([]);
    expect(closed()).toBe(1);
  });

  it.each([
    ["actor_forbidden", 403],
    ["not_found", 404],
    ["focus_not_found", 404],
    ["conversation_archived", 409],
    ["idempotency_conflict", 409],
    ["retry_not_allowed", 409],
    ["turn_in_progress", 409],
    ["member_rate_limited", 429],
    ["member_turn_limit", 429],
    ["invalid_request", 400],
  ] as const)("maps the %s refusal to %i", async (code, status) => {
    const { closed, handle, logs } = setup(undefined, { refuseWith: code });
    const response = await handle(post());
    expect(response.status).toBe(status);
    expect(await refusal(response)).toEqual({ code, status: "refused" });
    expect(closed()).toBe(1);
    expect(logs[0]).toMatchObject({ code, outcome: "refused" });
  });

  it("answers 503 when the request door fails and still closes the database", async () => {
    const { closed, handle, store } = setup();
    store.throwOn.add("requestAgentTurn");
    const response = await handle(post());
    expect(response.status).toBe(503);
    expect((await refusal(response)).code).toBe("unavailable");
    expect(closed()).toBe(1);
  });
});

describe("a repeated request", () => {
  it("answers 409 replayed with the turn's ids and starts no second run", async () => {
    const { handle, model, settled, store } = setup();
    const first = await handle(post());
    await first.text();
    await settled();
    const second = await handle(post());
    expect(second.status).toBe(409);
    expect(await refusal(second)).toEqual({
      code: "replayed",
      conversationId: store.turns[0]?.conversationId,
      status: "refused",
      turnId: store.turns[0]?.id,
      turnStatus: "succeeded",
    });
    expect(store.turns).toHaveLength(1);
    expect(model.calls).toHaveLength(2);
  });
});

describe("retry", () => {
  it("answers a failed turn again without a second Member message", async () => {
    const { handle, settled, store } = setup([
      { fail: { errorCode: "provider_timeout", retryable: true } },
      { text: ["Second time lucky."] },
    ]);
    const first = await handle(post());
    const failedChunks = chunksOf(await first.text());
    await settled();
    expect(failedChunks.at(-3)).toMatchObject({
      data: { errorCode: "provider_timeout", status: "failed" },
    });
    expect(failedChunks.at(-2)).toEqual({
      errorText: "provider_timeout",
      type: "error",
    });
    const failed = store.turns[0];
    const retry = await handle(
      post(
        body({
          conversationId: failed?.conversationId,
          idempotencyKey: testUuid(6002),
          message: null,
          retryOfTurnId: failed?.id,
        }),
      ),
    );
    expect(retry.status).toBe(200);
    await retry.text();
    await settled();
    expect(store.turns).toHaveLength(2);
    expect(store.turns[1]).toMatchObject({
      retryOfTurnId: failed?.id,
      status: "succeeded",
    });
    expect(
      store.messages.filter((message) => message.author === "member"),
    ).toHaveLength(1);
  });
});

describe("a stopped turn", () => {
  it("ends cancelled and keeps the partial text", async () => {
    const { handle, settled, store } = setup([
      { chunkDelayMs: 300, stall: true, text: ["partial ", "answer"] },
    ]);
    const response = await handle(post());
    const read = response.text();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const turn = store.turns[0];
    await store.stopAgentTurn({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      correlationId: testUuid(1),
      turnId: turn?.id ?? "",
    });
    const chunks = chunksOf(await read);
    await settled();
    expect(
      chunks.filter((chunk) => chunk.type === "data-agent-turn").at(-1),
    ).toMatchObject({
      data: { status: "cancelled" },
    });
    expect(store.turns[0]?.status).toBe("cancelled");
    expect(store.doorCalls).not.toContain("completeAgentTurn");
  }, 10_000);
});

/**
 * The route's log goes through the same logger factory the web app builds its
 * `webLogger` with, writing to a buffer instead of stdout, so a test reads what
 * would have been serialized: the base fields, the redaction and the event name
 * included, not only the object the handler passed.
 */
function serializedLogger() {
  const lines: string[] = [];
  const logger = createLogger(
    {
      appVersion: "test",
      environment: "test",
      level: "info",
      service: "provena-web",
    },
    {
      write: (line: string) => {
        lines.push(line);
      },
    },
  );
  return {
    lines,
    log: (fields: ChatTurnLogFields) => logger.info(fields, "agent_chat_turn"),
    logger,
    records: () => lines.map((line) => JSON.parse(line) as unknown),
  };
}

describe("personal data", () => {
  it("keeps the canary out of logs, error chunks and refusals", async () => {
    const canary = syntheticPersonalData;
    const { handle, logs, settled, store } = setup(
      [
        {
          toolCalls: [
            { input: { query: "", limit: 5 }, toolName: "companies_search" },
          ],
        },
        { fail: { errorCode: "provider_unavailable", retryable: true } },
      ],
      {
        tools: {
          companies: [
            {
              companyId: ids.companyA,
              logoVersion: null,
              name: canary.messageBody,
              primaryDomain: null,
              slug: "canary-co",
            },
          ],
        },
      },
    );
    const response = await handle(
      post(
        body({
          message: `Find ${canary.emailAddress} or ${canary.phoneNumber} at ${canary.linkedInUrl}`,
        }),
      ),
    );
    const chunks = chunksOf(await response.text());
    await settled();

    assertNoPersonalData("route log records", logs);
    assertNoPersonalData(
      "stream error chunks",
      chunks.filter((chunk) => chunk.type === "error"),
    );
    // The words are saved where they belong and nowhere a log can reach.
    expect(store.messages[0]?.text).toContain(canary.emailAddress);
    expect(JSON.stringify(store.toolCalls[0]?.resultJson)).toContain(
      canary.messageBody,
    );

    const refused = setup(undefined, {
      overrides: {
        readMember: async () => {
          throw new Error(canary.emailAddress);
        },
      },
    });
    const denied = await refused.handle(post());
    assertNoPersonalData("refusal body", await denied.json());
    assertNoPersonalData("refusal log", refused.logs);
  });

  it("sends Sentry nothing that carries the canary, even when the model throws it", async () => {
    const canary = syntheticPersonalData;
    const throwing = {
      streamStep: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => {
            throw new Error(
              `${canary.messageBody} ${canary.emailAddress} ${canary.credential}`,
            );
          },
        }),
      }),
    };
    const { handle, logs, settled, store } = setup(undefined, {
      overrides: { agentModel: () => throwing },
      tools: {
        companies: [
          {
            companyId: ids.companyA,
            logoVersion: null,
            name: canary.messageBody,
            primaryDomain: null,
            slug: "canary-co",
          },
        ],
      },
    });
    const response = await handle(
      post(
        body({ message: `Find ${canary.emailAddress} ${canary.phoneNumber}` }),
      ),
    );
    const chunks = chunksOf(await response.text());
    await settled();
    expect(store.turns[0]).toMatchObject({
      errorCode: "provider_unknown_failure",
      status: "failed",
    });
    assertNoPersonalData(
      "everything passed to Sentry",
      Object.values(sentry).flatMap((capture) => capture.mock.calls),
    );
    assertNoPersonalData("failed turn logs", logs);
    assertNoPersonalData(
      "failed turn stream error chunks",
      chunks.filter((chunk) => chunk.type === "error"),
    );
  });

  it("logs one line per request with ids and counts only", async () => {
    const { handle, logs, settled } = setup();
    const response = await handle(post());
    await response.text();
    await settled();
    expect(logs).toHaveLength(1);
    expect(Object.keys(logs[0] ?? {}).sort()).toEqual([
      "code",
      "conversation_id",
      "correlation_id",
      "elapsed_ms",
      "outcome",
      "steps",
      "tool_calls",
      "turn_id",
    ]);
  });
  describe("in the lines the real logger writes", () => {
    const canary = syntheticPersonalData;

    it("are clean for a turn that carries the canary in the message, a tool result and a failure", async () => {
      const captured = serializedLogger();
      const { handle, settled } = setup(
        [
          {
            toolCalls: [
              { input: { query: "", limit: 5 }, toolName: "companies_search" },
            ],
          },
          { fail: { errorCode: "provider_unavailable", retryable: true } },
        ],
        {
          overrides: { log: captured.log },
          tools: {
            companies: [
              {
                companyId: ids.companyA,
                logoVersion: null,
                name: canary.messageBody,
                primaryDomain: null,
                slug: "canary-co",
              },
            ],
          },
        },
      );
      const response = await handle(
        post(
          body({
            message: `Find ${canary.emailAddress} or ${canary.phoneNumber} at ${canary.linkedInUrl}`,
          }),
        ),
      );
      await response.text();
      await settled();

      expect(captured.lines).toHaveLength(1);
      expect(captured.records()[0]).toMatchObject({
        event: "agent_chat_turn",
        outcome: "failed",
        service: "provena-web",
      });
      assertNoPersonalData("serialized route log lines", captured.records());
    });

    it("are clean for a refusal whose cause carried the canary", async () => {
      const captured = serializedLogger();
      const refused = setup(undefined, {
        overrides: {
          log: captured.log,
          readMember: async () => {
            throw new Error(canary.emailAddress);
          },
        },
      });

      const denied = await refused.handle(post());
      await denied.text();

      expect(captured.lines).toHaveLength(1);
      assertNoPersonalData("serialized refusal log lines", captured.records());
    });

    it("fail the canary when a line carries synthetic personal data in a field the logger does not redact", () => {
      const captured = serializedLogger();
      const line = {
        code: null,
        conversation_id: null,
        correlation_id: null,
        elapsed_ms: 1,
        outcome: "succeeded",
        steps: 1,
        tool_calls: 0,
        turn_id: null,
      };
      captured.log(line);
      expect(() =>
        assertNoPersonalData("serialized route log lines", captured.records()),
      ).not.toThrow();

      for (const value of Object.values(canary)) {
        const leaking = serializedLogger();
        leaking.log(line);
        leaking.log({ ...line, code: value });
        let message = "";
        try {
          assertNoPersonalData("serialized route log lines", leaking.records());
        } catch (error) {
          message = error instanceof Error ? error.message : "";
        }
        expect(message).toMatch(
          /serialized route log lines carries personal data at/u,
        );
        expect(message).not.toContain(value);
      }
    });

    it("show that the logger redacts a credential only under a field name it knows", () => {
      const named = serializedLogger();
      named.logger.info({ token: canary.credential }, "named");
      const unnamed = serializedLogger();
      unnamed.logger.info({ detail: canary.credential }, "unnamed");

      expect(named.lines.join("")).not.toContain(canary.credential);
      expect(unnamed.lines.join("")).toContain(canary.credential);
      expect(() =>
        assertNoPersonalData("serialized lines", unnamed.records()),
      ).toThrow(/carries personal data/u);
    });
  });
});
