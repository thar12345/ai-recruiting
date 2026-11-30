import {
  listContextBrainVersionsForMember,
  loadContextBrainForBuild,
  loadContextBrainForMember,
  publishComposedContextBrainVersion,
  type ContextBrainPort,
  type ContextBrainPublishPortResult,
  type PublishComposedContextBrainCommand,
} from "@provena/application";
import { contextBrainSegmentKey } from "@provena/domain";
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
const contextItemId = "55555555-5555-4555-8555-555555555555";
const buildId = "66666666-6666-4666-8666-666666666666";
const correlationId = "77777777-7777-4777-8777-777777777777";
const versionId = "88888888-8888-4888-8888-888888888888";
const brainId = "99999999-9999-4999-8999-999999999999";

const quote = `Reach me at ${syntheticPersonalData.emailAddress}`;
const segmentText = `${syntheticPersonalData.messageBody} ${quote}.`;
const segments = new Map<string, string | null>([
  [contextBrainSegmentKey(contextItemId, 1), segmentText],
]);

function publish(
  text: string,
  overrides: Partial<PublishComposedContextBrainCommand> = {},
): PublishComposedContextBrainCommand {
  return {
    companyId,
    roleId,
    expectedLockVersion: 0,
    aiRunId: null,
    buildId,
    correlationId,
    currentVersion: null,
    items: [
      {
        sectionKey: "must_have",
        text,
        origin: "composed",
        pinned: false,
        evidence: [
          { kind: "context_segment", contextItemId, segmentPosition: 1, quote },
        ],
      },
    ],
    seniorityBand: null,
    segments,
    ...overrides,
  };
}

const publishAnswers: readonly ContextBrainPublishPortResult[] = [
  {
    outcome: "published",
    brainId,
    versionId,
    versionNumber: 1,
    lockVersion: 1,
  },
  { outcome: "unchanged", versionId, versionNumber: 1, lockVersion: 1 },
  { outcome: "replayed", versionId, versionNumber: 1 },
  { outcome: "stale", lockVersion: 4 },
  { outcome: "invalid_version", reason: "evidence_unresolved", itemIndex: 0 },
  { outcome: "invalid_version", reason: "refused_content", itemIndex: null },
  { outcome: "not_found" },
  { outcome: "company_archived" },
  { outcome: "role_archived" },
  { outcome: "invalid_request" },
];

function failingPort(failure: Error): ContextBrainPort {
  return {
    publishContextBrainVersion: () => Promise.reject(failure),
    loadContextBrainForBuild: () => Promise.reject(failure),
    loadContextBrain: () => Promise.reject(failure),
    listContextBrainVersions: () => Promise.reject(failure),
  };
}

describe("Brain text and quotes never come back out of the publish path", () => {
  it("fires on the canary text, so the checks below can fail", () => {
    expect(findPersonalDataLeaks({ echoed: quote })).not.toEqual([]);
    expect(findPersonalDataLeaks({ echoed: segmentText })).not.toEqual([]);
  });

  it.each(publishAnswers)(
    "returns no personal data for the publish answer %j",
    async (answer) => {
      const port: ContextBrainPort = {
        ...failingPort(new Error("unreachable")),
        publishContextBrainVersion: () => Promise.resolve(answer),
      };

      const result = await publishComposedContextBrainVersion(
        port,
        publish(syntheticPersonalData.messageBody),
      );

      expect(findPersonalDataLeaks(result)).toEqual([]);
      expect(JSON.stringify(result)).not.toContain("Northwind");
    },
  );

  it("returns no personal data when the text is refused or nothing is grounded", async () => {
    const port = failingPort(new Error("unreachable"));

    for (const text of [
      `Write to ${syntheticPersonalData.emailAddress}`,
      `Call ${syntheticPersonalData.phoneNumber}`,
      `See ${syntheticPersonalData.linkedInUrl}`,
    ]) {
      const result = await publishComposedContextBrainVersion(
        port,
        publish(text),
      );
      expect(result).toMatchObject({
        outcome: "nothing_to_publish",
        dropped: { refused: 1 },
      });
      assertNoPersonalData("refused text", result);
    }
    assertNoPersonalData(
      "ungrounded text",
      await publishComposedContextBrainVersion(
        port,
        publish(syntheticPersonalData.messageBody, {
          segments: new Map(),
        }),
      ),
    );
    assertNoPersonalData(
      "refused ids",
      await publishComposedContextBrainVersion(
        port,
        publish(syntheticPersonalData.messageBody, { companyId: "acme" }),
      ),
    );
  });

  it("hands the port the text and the quote only through the command it is called with", async () => {
    let seen: unknown;
    const port: ContextBrainPort = {
      ...failingPort(new Error("unreachable")),
      publishContextBrainVersion: (command) => {
        seen = command;
        return Promise.resolve({
          outcome: "replayed",
          versionId,
          versionNumber: 1,
        });
      },
    };

    const result = await publishComposedContextBrainVersion(
      port,
      publish(syntheticPersonalData.messageBody),
    );

    expect(seen).toMatchObject({
      items: [
        {
          text: syntheticPersonalData.messageBody,
          evidence: [{ quote }],
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain(quote);
    expect(JSON.stringify(result)).not.toContain(
      syntheticPersonalData.messageBody,
    );
  });

  it("adds no text to a port failure on any door", async () => {
    const failure = new Error("The database request failed.");
    const port = failingPort(failure);

    const caught = await Promise.all([
      publishComposedContextBrainVersion(
        port,
        publish(syntheticPersonalData.messageBody),
      ).catch((error: unknown) => error),
      loadContextBrainForMember(port, { actor, companyId, roleId }).catch(
        (error: unknown) => error,
      ),
      listContextBrainVersionsForMember(port, {
        actor,
        companyId,
        roleId,
        limit: 10,
        beforeVersionNumber: null,
      }).catch((error: unknown) => error),
      loadContextBrainForBuild(port, { companyId, roleId }).catch(
        (error: unknown) => error,
      ),
    ]);

    for (const error of caught) {
      expect(error).toBe(failure);
      for (const value of syntheticPersonalDataValues)
        expect((error as Error).message).not.toContain(value);
    }
  });

  it("refuses a bad read without any text in the answer", async () => {
    const port = failingPort(new Error("unreachable"));

    assertNoPersonalData(
      "bad Member read",
      await loadContextBrainForMember(port, {
        actor,
        companyId: syntheticPersonalData.emailAddress,
        roleId,
      }),
    );
    assertNoPersonalData(
      "bad list",
      await listContextBrainVersionsForMember(port, {
        actor,
        companyId,
        roleId,
        limit: 0,
        beforeVersionNumber: null,
      }),
    );
  });
});
