// @vitest-environment node

import { mcpSyncPromptName } from "@provena/contracts";
import { FakeMcpConnectionStore } from "@provena/testkit";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import {
  connectMcpClient,
  mcpClientEras,
} from "../../test/mcp-endpoint-client";
import {
  acmeConnection,
  acmeToken,
  betaConnection,
  betaToken,
  grantFixtureTokens,
  mcpEndpointRig,
} from "../../test/mcp-endpoint-rig";

const longText = ["line one", "line two", "line three"].map(
  (line) => `${line}\n`,
);
const sentinel = "CONTENT-SENTINEL-Northwind";

function newRig() {
  return mcpEndpointRig(grantFixtureTokens(new FakeMcpConnectionStore()));
}

type Json = Record<string, unknown>;

async function call(
  client: Awaited<ReturnType<typeof connectMcpClient>>["client"],
  name: string,
  args: Json,
) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent as Json;
}

describe.each(mcpClientEras)(
  "a whole sync by an MCP client of the $label",
  ({ options }) => {
    it("starts, sends a short item, sends a long item in shuffled parts, is refused a source and finishes", async () => {
      const rig = newRig();
      const store = rig.store;
      const company = store.addRequest({
        companyId: acmeConnection.companyId,
        scope: "company",
        askCount: 2,
      });
      const role = store.addRequest({
        companyId: acmeConnection.companyId,
        scope: "role",
        roleTitle: "Staff Engineer",
        askCount: 2,
      });
      const beta = store.addRequest({
        companyId: betaConnection.companyId,
        scope: "company",
        askCount: 3,
      });
      const { client } = await connectMcpClient(rig, acmeToken, options);

      const prompt = await client.getPrompt({ name: mcpSyncPromptName });
      expect(prompt.messages).toHaveLength(1);
      const callsBeforeTools = store.calls.length;
      expect(callsBeforeTools).toBe(0);

      const started = await call(client, "provena_start_sync", {
        availableSourceGroups: ["gmail", "slack"],
      });
      expect(started).toMatchObject({
        companyName: "Acme Robotics",
        allowedSourceGroups: ["gmail", "slack"],
        partMaximumCharacters: 100_000,
        truncated: false,
        summary: "4 asks are open in 2 requests.",
      });
      expect(
        store.sync.reported.get(acmeConnection.connectionId),
      ).toStrictEqual(["gmail", "slack"]);
      const requests = started.requests as {
        requestId: string;
        scope: string;
        roleReference: string | null;
        asks: { askId: string }[];
      }[];
      expect(requests.map((request) => request.requestId)).toStrictEqual([
        company.requestId,
        role.requestId,
      ]);
      expect(JSON.stringify(started)).not.toContain(beta.requestId);
      expect(JSON.stringify(started)).not.toContain("Beta");
      const companyAsks = requests[0]!.asks;
      const roleAsks = requests[1]!.asks;
      const roleReference = requests[1]!.roleReference;
      expect(roleReference).toBe(role.roleReference);

      const short = await call(client, "provena_submit_context", {
        askId: companyAsks[0]!.askId,
        kind: "note",
        sourceGroup: "slack",
        originLabel: "Slack · Hiring",
        title: "Company note",
        content: `Acme builds robots. ${sentinel}`,
        idempotencyKey: "short-1",
      });
      expect(short.outcome).toBe("accepted");
      expect(JSON.stringify(short)).not.toContain(sentinel);

      const parts: Json[] = [];
      for (const index of [3, 1, 2]) {
        parts.push(
          await call(client, "provena_submit_context", {
            askId: roleAsks[0]!.askId,
            roleReference,
            kind: "chat_thread",
            sourceGroup: "slack",
            originLabel: "Slack · #platform-hiring",
            title: "Platform hiring thread",
            content: longText[index - 1],
            partIndex: index,
            partCount: 3,
            itemKey: "thread-1",
            idempotencyKey: `thread-part-${String(index)}`,
          }),
        );
      }
      expect(parts.map((part) => part.outcome)).toStrictEqual([
        "received",
        "received",
        "accepted",
      ]);
      expect(parts.map((part) => part.partsReceived)).toStrictEqual([
        1,
        2,
        null,
      ]);
      expect(store.sync.items.map((item) => item.content)).toStrictEqual([
        `Acme builds robots. ${sentinel}`,
        longText.join(""),
      ]);
      expect(store.sync.items[1]).toMatchObject({
        roleId: role.roleId,
        askStatus: "linked",
      });

      const refused = await call(client, "provena_submit_context", {
        kind: "note",
        sourceGroup: "notion",
        originLabel: "Notion · Wiki",
        title: "From a source the client did not allow",
        content: "Text from a refused source.",
        idempotencyKey: "refused-1",
      });
      expect(refused.outcome).toBe("source_not_allowed");
      expect(store.sync.items).toHaveLength(2);

      const bad = await call(client, "provena_submit_context", {
        askId: beta.asks[0]!.askId,
        kind: "note",
        sourceGroup: "slack",
        originLabel: "Slack · Hiring",
        title: "Another Company's ask",
        content: "Not for this connection.",
        idempotencyKey: "other-company-1",
      });
      expect(bad.outcome).toBe("not_found");

      const partial = await call(client, "provena_finish_request", {
        requestId: company.requestId,
        results: [{ askId: companyAsks[0]!.askId, outcome: "found" }],
      });
      expect(partial).toMatchObject({
        outcome: "recorded",
        requestStatus: "in_progress",
        anythingStillOpen: true,
      });
      const finished = await call(client, "provena_finish_request", {
        requestId: role.requestId,
        results: roleAsks.map((ask, index) => ({
          askId: ask.askId,
          outcome: index === 0 ? "found" : "source_unavailable",
        })),
      });
      expect(finished).toMatchObject({
        outcome: "recorded",
        recordedCount: 2,
        asksStillOpenInRequest: 0,
      });
      const rest = await call(client, "provena_finish_request", {
        requestId: company.requestId,
        results: [{ askId: companyAsks[1]!.askId, outcome: "nothing_found" }],
      });
      expect(rest).toMatchObject({
        outcome: "recorded",
        anythingStillOpen: false,
        message:
          "Provena recorded 1 result. Nothing else is open for this connection.",
      });

      const again = await call(client, "provena_start_sync", {});
      expect(again).toMatchObject({
        requests: [],
        summary: "Provena has nothing open for this connection right now.",
      });

      expect(
        store.calls.map((entry) => [entry.tool, entry.outcome]),
      ).toStrictEqual([
        ["provena_start_sync", "ok"],
        ["provena_submit_context", "ok"],
        ["provena_submit_context", "ok"],
        ["provena_submit_context", "ok"],
        ["provena_submit_context", "ok"],
        ["provena_submit_context", "ok"],
        ["provena_submit_context", "ok"],
        ["provena_finish_request", "ok"],
        ["provena_finish_request", "ok"],
        ["provena_finish_request", "ok"],
        ["provena_start_sync", "ok"],
      ]);
      expect(
        store.calls.every(
          (entry) =>
            entry.companyId === acmeConnection.companyId &&
            entry.connectionId === acmeConnection.connectionId,
        ),
      ).toBe(true);
      expect(JSON.stringify(store.calls)).not.toContain(sentinel);
      await client.close();
    });

    it("shows a Member's question as a person's, takes a note against it and records the outcome", async () => {
      const rig = newRig();
      const store = rig.store;
      const question = "Why did the last two senior hires leave within a year?";
      const asked = store.addRequest({
        companyId: acmeConnection.companyId,
        scope: "company",
        memberQuestion: question,
      });
      const { client } = await connectMcpClient(rig, acmeToken, options);

      const started = await call(client, "provena_start_sync", {});
      expect(started.summary).toBe("1 ask is open in 1 request.");
      const ask = (
        started.requests as {
          requestId: string;
          asks: {
            askId: string;
            author: string;
            ask: string;
            itemKinds: string[];
          }[];
        }[]
      )[0]!.asks[0]!;
      expect(ask).toMatchObject({
        askId: asked.asks[0]!.askId,
        author: "provena_member",
        ask: question,
        itemKinds: ["note"],
      });

      const answer = await call(client, "provena_submit_context", {
        askId: ask.askId,
        kind: "note",
        sourceGroup: "slack",
        originLabel: "Slack · Hiring",
        title: "Why they left",
        content: `Both left for larger teams. ${sentinel}`,
        idempotencyKey: "member-question-1",
      });
      expect(answer.outcome).toBe("accepted");
      expect(store.sync.items[0]).toMatchObject({
        askId: ask.askId,
        askStatus: "linked",
      });
      expect(JSON.stringify(answer)).not.toContain(sentinel);

      const finished = await call(client, "provena_finish_request", {
        requestId: asked.requestId,
        results: [{ askId: ask.askId, outcome: "found" }],
      });
      expect(finished).toMatchObject({
        outcome: "recorded",
        anythingStillOpen: false,
      });
      expect(JSON.stringify(store.calls)).not.toContain("senior hires");
      await client.close();
    });

    it("shows each token only its own Company's asks and stores nothing across Companies", async () => {
      const rig = newRig();
      const acmeRequest = rig.store.addRequest({
        companyId: acmeConnection.companyId,
        scope: "company",
        askCount: 1,
      });
      const betaRequest = rig.store.addRequest({
        companyId: betaConnection.companyId,
        scope: "company",
        askCount: 1,
      });
      const acme = await connectMcpClient(rig, acmeToken, options);
      const beta = await connectMcpClient(rig, betaToken, options);
      const first = await call(acme.client, "provena_start_sync", {});
      const second = await call(beta.client, "provena_start_sync", {
        availableSourceGroups: ["notion"],
      });
      expect(JSON.stringify(first)).toContain(acmeRequest.requestId);
      expect(JSON.stringify(first)).not.toContain(betaRequest.requestId);
      expect(JSON.stringify(second)).toContain(betaRequest.requestId);
      expect(JSON.stringify(second)).not.toContain(acmeRequest.requestId);
      expect(rig.store.sync.reported.has(acmeConnection.connectionId)).toBe(
        false,
      );
      expect(
        rig.store.sync.reported.get(betaConnection.connectionId),
      ).toStrictEqual(["notion"]);
      const crossed = await call(acme.client, "provena_finish_request", {
        requestId: betaRequest.requestId,
        results: [{ askId: betaRequest.asks[0]!.askId, outcome: "found" }],
      });
      expect(crossed.outcome).toBe("not_found");
      expect(
        rig.store.sync.resultOf(
          betaRequest.asks[0]!.askId,
          betaConnection.connectionId,
        ),
      ).toBeNull();
      await Promise.all([acme.client.close(), beta.client.close()]);
    });

    it("refuses a call from a connection that has ended before any tool runs", async () => {
      const rig = newRig();
      const { client } = await connectMcpClient(rig, acmeToken, options);
      rig.store.deactivate(acmeConnection.connectionId);
      await expect(
        client.callTool({ name: "provena_start_sync", arguments: {} }),
      ).rejects.toThrow();
      expect(rig.store.calls).toHaveLength(0);
      await client.close().catch(() => undefined);
    });
  },
);
