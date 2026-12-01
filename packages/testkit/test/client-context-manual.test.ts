import {
  addMemberContextItem,
  importRoleInputsAsContext,
  removeMemberContextItem,
  type AddMemberContextItemPortResult,
  type ClientContextManualPort,
  type ImportRoleInputsAsContextResult,
  type RemoveMemberContextItemResult,
} from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  findPersonalDataLeaks,
  syntheticPersonalData,
  syntheticPersonalDataValues,
} from "../src/index.js";

const actor = {
  actorMemberId: "11111111-1111-4111-8111-111111111111",
  actorAuthUserId: "22222222-2222-4222-8222-222222222222",
};
const companyId = "33333333-3333-4333-8333-333333333333";
const roleId = "44444444-4444-4444-8444-444444444444";
const itemId = "66666666-6666-4666-8666-666666666666";
const eventId = "77777777-7777-4777-8777-777777777777";
const idempotencyKey = "88888888-8888-4888-8888-888888888888";
const correlationId = "99999999-9999-4999-8999-999999999999";
const submitted = `${syntheticPersonalData.messageBody} Reach me at ${syntheticPersonalData.emailAddress}.`;
const submittedTitle = `Call with ${syntheticPersonalData.emailAddress}`;

function add(text: string, title: string = submittedTitle) {
  return {
    actor,
    companyId,
    roleId,
    source: { kind: "paste", text } as const,
    itemKind: "note",
    title,
    idempotencyKey,
    correlationId,
  };
}

const addAnswers: readonly AddMemberContextItemPortResult[] = [
  { outcome: "added", itemId, outboxEventId: eventId },
  { outcome: "duplicate", itemId },
  { outcome: "not_found" },
  { outcome: "company_archived" },
  { outcome: "role_archived" },
  { outcome: "empty_content" },
  { outcome: "invalid_text" },
  { outcome: "too_large" },
  { outcome: "idempotency_conflict" },
  { outcome: "invalid_request" },
  { outcome: "actor_forbidden" },
];

const removeAnswers: readonly RemoveMemberContextItemResult[] = [
  { outcome: "removed", itemId, outboxEventId: eventId },
  { outcome: "already_removed", itemId },
  { outcome: "connector_item" },
  { outcome: "not_found" },
  { outcome: "invalid_request" },
  { outcome: "actor_forbidden" },
];

const importAnswers: readonly ImportRoleInputsAsContextResult[] = [
  {
    outcome: "imported",
    importedCount: 3,
    duplicateCount: 1,
    refusedCount: 2,
    hasMore: true,
  },
  { outcome: "invalid_request" },
];

function failingPort(failure: Error): ClientContextManualPort {
  return {
    addMemberContextItem: () => Promise.reject(failure),
    removeMemberContextItem: () => Promise.reject(failure),
    importRoleInputsAsContext: () => Promise.reject(failure),
  };
}

describe("a Member's text and title never come back out of the manual path", () => {
  it("fires on the canary text, so the checks below can fail", () => {
    expect(findPersonalDataLeaks({ echoed: submitted })).not.toEqual([]);
    expect(findPersonalDataLeaks({ echoed: submittedTitle })).not.toEqual([]);
  });

  it.each(addAnswers)(
    "returns no personal data for the add answer %j",
    async (answer) => {
      const port: ClientContextManualPort = {
        ...failingPort(new Error("unreachable")),
        addMemberContextItem: () => Promise.resolve(answer),
      };
      const result = await addMemberContextItem(port, add(submitted));
      expect(findPersonalDataLeaks(result)).toEqual([]);
      expect(JSON.stringify(result)).not.toContain("Northwind");
    },
  );

  it.each(removeAnswers)(
    "returns no personal data for the removal answer %j",
    async (answer) => {
      const port: ClientContextManualPort = {
        ...failingPort(new Error("unreachable")),
        removeMemberContextItem: () => Promise.resolve(answer),
      };
      const result = await removeMemberContextItem(port, {
        actor,
        itemId,
        correlationId,
      });
      expect(findPersonalDataLeaks(result)).toEqual([]);
    },
  );

  it.each(importAnswers)(
    "returns no personal data for the import answer %j",
    async (answer) => {
      const port: ClientContextManualPort = {
        ...failingPort(new Error("unreachable")),
        importRoleInputsAsContext: () => Promise.resolve(answer),
      };
      const result = await importRoleInputsAsContext(port, {
        limit: 25,
        correlationId,
      });
      expect(findPersonalDataLeaks(result)).toEqual([]);
    },
  );

  it("returns no personal data when the command refuses the text or file itself", async () => {
    const port = failingPort(new Error("unreachable"));
    for (const text of [
      `${submitted}\u0007`,
      `${submitted}${"a".repeat(900_000)}`,
      "  \n ",
    ]) {
      assertNoPersonalData(
        "refused text",
        await addMemberContextItem(port, add(text)),
      );
    }
    assertNoPersonalData(
      "refused kind",
      await addMemberContextItem(port, {
        ...add(submitted),
        itemKind: "chat_thread",
      }),
    );
    const encoder = new TextEncoder();
    for (const upload of [
      {
        filename: `${syntheticPersonalData.emailAddress}.pdf`,
        mediaType: "application/pdf",
        bytes: encoder.encode(submitted),
      },
      {
        filename: "call.md",
        mediaType: "text/markdown",
        bytes: Uint8Array.from([0xff, 0xfe, ...encoder.encode(submitted)]),
      },
      {
        filename: "call.vtt",
        mediaType: "text/vtt",
        bytes: encoder.encode(submitted),
      },
    ]) {
      assertNoPersonalData(
        "refused file",
        await addMemberContextItem(port, {
          ...add(submitted),
          source: { kind: "upload", ...upload },
        }),
      );
    }
  });

  it("adds no text to a port failure", async () => {
    const failure = new Error("The database request failed.");
    const port = failingPort(failure);
    const caught = await Promise.all([
      addMemberContextItem(port, add(submitted)).catch(
        (error: unknown) => error,
      ),
      removeMemberContextItem(port, { actor, itemId, correlationId }).catch(
        (error: unknown) => error,
      ),
      importRoleInputsAsContext(port, { limit: 25, correlationId }).catch(
        (error: unknown) => error,
      ),
    ]);
    for (const error of caught) {
      expect(error).toBe(failure);
      for (const value of syntheticPersonalDataValues) {
        expect((error as Error).message).not.toContain(value);
      }
    }
  });

  it("hands the port the text and title only through the command it is called with", async () => {
    let seen: unknown;
    const port: ClientContextManualPort = {
      ...failingPort(new Error("unreachable")),
      addMemberContextItem: (_actor, command) => {
        seen = command;
        return Promise.resolve({ outcome: "duplicate", itemId });
      },
    };
    const result = await addMemberContextItem(port, add(submitted));
    expect(seen).toMatchObject({ content: submitted, title: submittedTitle });
    expect(JSON.stringify(result)).not.toContain(submitted);
  });
});
