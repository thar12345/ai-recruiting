import {
  contextBrainSegmentKey,
  deriveContextBrainStableKey,
  type ContextBrainEvidenceRow,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  contextBrainDraftItemsMaximum,
  listContextBrainVersionsForMember,
  loadContextBrainForBuild,
  loadContextBrainForMember,
  prepareComposedContextBrainVersion,
  publishComposedContextBrainVersion,
  type ComposedContextBrainItem,
  type ContextBrainPort,
  type ContextBrainItemDocument,
  type ContextBrainPublishPortResult,
  type ContextBrainVersionDocument,
  type PublishComposedContextBrainCommand,
} from "../src/context-brain.ts";

const actor = {
  actorMemberId: "11111111-1111-4111-8111-111111111111",
  actorAuthUserId: "22222222-2222-4222-8222-222222222222",
};
const companyId = "33333333-3333-4333-8333-333333333333";
const roleId = "44444444-4444-4444-8444-444444444444";
const contextItemId = "55555555-5555-4555-8555-555555555555";
const aiRunId = "66666666-6666-4666-8666-666666666666";
const buildId = "77777777-7777-4777-8777-777777777777";
const correlationId = "88888888-8888-4888-8888-888888888888";
const memberId = "99999999-9999-4999-8999-999999999999";
const stableKey = "a".repeat(32);

const segments = new Map<string, string | null>([
  [
    contextBrainSegmentKey(contextItemId, 1),
    "We sell to  mid-size\nlogistics firms.",
  ],
  [contextBrainSegmentKey(contextItemId, 2), null],
]);

function port() {
  return {
    publishContextBrainVersion:
      vi.fn<ContextBrainPort["publishContextBrainVersion"]>(),
    loadContextBrainForBuild:
      vi.fn<ContextBrainPort["loadContextBrainForBuild"]>(),
    loadContextBrain: vi.fn<ContextBrainPort["loadContextBrain"]>(),
    listContextBrainVersions:
      vi.fn<ContextBrainPort["listContextBrainVersions"]>(),
  };
}

function item(
  overrides: Partial<ComposedContextBrainItem> = {},
): ComposedContextBrainItem {
  return {
    sectionKey: "what_they_do",
    text: "  Sells to   mid-size logistics firms ",
    origin: "composed",
    pinned: false,
    evidence: [
      {
        kind: "context_segment",
        contextItemId,
        segmentPosition: 1,
        quote: "mid-size  logistics firms",
      },
    ],
    ...overrides,
  };
}

function command(
  overrides: Partial<PublishComposedContextBrainCommand> = {},
): PublishComposedContextBrainCommand {
  return {
    companyId,
    roleId: null,
    expectedLockVersion: 0,
    aiRunId,
    buildId,
    correlationId,
    currentVersion: null,
    items: [item()],
    seniorityBand: null,
    segments,
    ...overrides,
  };
}

const published: ContextBrainPublishPortResult = {
  outcome: "published",
  brainId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  versionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  versionNumber: 1,
  lockVersion: 1,
};

describe("publishComposedContextBrainVersion", () => {
  it("hands the port the normalized text, a derived key, positions and every section", async () => {
    const brain = port();
    brain.publishContextBrainVersion.mockResolvedValue(published);

    const result = await publishComposedContextBrainVersion(brain, command());

    expect(result).toEqual({
      ...published,
      dropped: { ungrounded: 0, duplicate: 0, invalid: 0, refused: 0 },
    });
    expect(brain.publishContextBrainVersion).toHaveBeenCalledOnce();
    const sent = brain.publishContextBrainVersion.mock.calls[0]![0];
    expect(sent).toMatchObject({
      companyId,
      roleId: null,
      expectedLockVersion: 0,
      aiRunId,
      buildId,
      correlationId,
      seniorityBand: null,
    });
    expect(sent.sections).toHaveLength(8);
    expect(
      sent.sections.filter(({ coverage }) => coverage === "covered"),
    ).toEqual([{ sectionKey: "what_they_do", coverage: "covered" }]);
    expect(sent.items).toEqual([
      {
        sectionKey: "what_they_do",
        position: 1,
        text: "Sells to mid-size logistics firms",
        origin: "composed",
        stableKey: await deriveContextBrainStableKey(
          "what_they_do",
          "Sells to mid-size logistics firms",
        ),
        pinned: false,
        evidence: [
          {
            position: 1,
            kind: "context_segment",
            contextItemId,
            segmentPosition: 1,
            quote: "mid-size logistics firms",
            webUrl: null,
            webTitle: null,
            webPublisher: null,
            memberId: null,
          } satisfies ContextBrainEvidenceRow,
        ],
      },
    ]);
  });

  it("keeps a key the caller carried over from an earlier version", async () => {
    const brain = port();
    brain.publishContextBrainVersion.mockResolvedValue(published);

    await publishComposedContextBrainVersion(
      brain,
      command({ items: [item({ stableKey })] }),
    );

    expect(
      brain.publishContextBrainVersion.mock.calls[0]![0].items[0]!.stableKey,
    ).toBe(stableKey);
  });

  it("publishes a Role Brain with the band it earned", async () => {
    const brain = port();
    brain.publishContextBrainVersion.mockResolvedValue(published);
    const band = {
      levelMin: "mid",
      levelMax: "senior",
      yearsMin: 3,
      yearsMax: 8,
    };

    await publishComposedContextBrainVersion(
      brain,
      command({
        roleId,
        seniorityBand: band,
        items: [item({ sectionKey: "seniority" })],
      }),
    );

    const sent = brain.publishContextBrainVersion.mock.calls[0]![0];
    expect(sent.roleId).toBe(roleId);
    expect(sent.sections).toHaveLength(9);
    expect(sent.seniorityBand).toEqual(band);
  });

  it.each([
    ["a company that is not an id", { companyId: "acme" }],
    ["a role that is not an id", { roleId: "role" }],
    ["a lock version below zero", { expectedLockVersion: -1 }],
    ["a lock version that is not an integer", { expectedLockVersion: 1.5 }],
    ["a lock version that is a string", { expectedLockVersion: "0" }],
    ["an AI run that is not an id", { aiRunId: "run" }],
    ["no build id", { buildId: null }],
    ["a correlation id that is not an id", { correlationId: "x" }],
    ["items that are not a list", { items: "none" }],
    ["segments that are not a map", { segments: {} }],
    [
      "more items than a composition may propose",
      {
        items: Array.from({ length: contextBrainDraftItemsMaximum + 1 }, () =>
          item(),
        ),
      },
    ],
  ] as const)(
    "refuses %s without calling the port",
    async (_name, overrides) => {
      const brain = port();

      expect(
        await publishComposedContextBrainVersion(
          brain,
          command(overrides as Partial<PublishComposedContextBrainCommand>),
        ),
      ).toEqual({ outcome: "invalid_request" });
      expect(brain.publishContextBrainVersion).not.toHaveBeenCalled();
    },
  );

  it("drops items whose text mentions age or gender or holds contact details, and counts them", async () => {
    const brain = port();
    brain.publishContextBrainVersion.mockResolvedValue(published);

    const result = await publishComposedContextBrainVersion(
      brain,
      command({
        items: [
          item({ text: "Looking for young engineers" }),
          item({ text: "Write to jane.doe@example.test" }),
          item({ text: "Call +44 20 7946 0958" }),
          item({ text: "Sells to mid-size logistics firms" }),
        ],
      }),
    );

    expect(result).toMatchObject({
      outcome: "published",
      dropped: { refused: 3, ungrounded: 0, duplicate: 0, invalid: 0 },
    });
    expect(
      brain.publishContextBrainVersion.mock.calls[0]![0].items.map(
        ({ text }) => text,
      ),
    ).toEqual(["Sells to mid-size logistics firms"]);
  });

  it("drops ungrounded items and counts each kind of drop", async () => {
    const brain = port();
    brain.publishContextBrainVersion.mockResolvedValue(published);

    const result = await publishComposedContextBrainVersion(
      brain,
      command({
        items: [
          item(),
          item({ text: "No evidence at all", evidence: [] }),
          item({
            text: "A changed word",
            evidence: [
              {
                kind: "context_segment",
                contextItemId,
                segmentPosition: 1,
                quote: "mid-size shipping firms",
              },
            ],
          }),
          item({ text: "SELLS to mid-size   logistics firms" }),
          item({ text: "   " }),
        ],
      }),
    );

    expect(result).toMatchObject({
      outcome: "published",
      dropped: { ungrounded: 2, duplicate: 1, invalid: 1, refused: 0 },
    });
    expect(
      brain.publishContextBrainVersion.mock.calls[0]![0].items,
    ).toHaveLength(1);
  });

  it("answers nothing_to_publish without calling the port when nothing is grounded", async () => {
    const brain = port();

    const result = await publishComposedContextBrainVersion(
      brain,
      command({
        items: [
          item({ evidence: [] }),
          item({ text: "Mentions a woman", evidence: [] }),
        ],
      }),
    );

    expect(result).toEqual({
      outcome: "nothing_to_publish",
      dropped: { ungrounded: 1, duplicate: 0, invalid: 0, refused: 1 },
    });
    expect(brain.publishContextBrainVersion).not.toHaveBeenCalled();
  });

  it("answers nothing_to_publish for an empty composition", async () => {
    const brain = port();

    expect(
      await publishComposedContextBrainVersion(brain, command({ items: [] })),
    ).toEqual({
      outcome: "nothing_to_publish",
      dropped: { ungrounded: 0, duplicate: 0, invalid: 0, refused: 0 },
    });
    expect(brain.publishContextBrainVersion).not.toHaveBeenCalled();
  });

  it("does not trust an item that is not shaped like one", async () => {
    const brain = port();

    const result = await publishComposedContextBrainVersion(
      brain,
      command({
        items: [
          {
            sectionKey: "nope",
            text: 4,
          } as unknown as ComposedContextBrainItem,
          {
            ...item(),
            evidence: "all of it",
          } as unknown as ComposedContextBrainItem,
          {
            ...item(),
            evidence: [null],
          } as unknown as ComposedContextBrainItem,
        ],
      }),
    );

    expect(result).toEqual({
      outcome: "nothing_to_publish",
      dropped: { ungrounded: 1, duplicate: 0, invalid: 2, refused: 0 },
    });
  });

  describe("a Member item", () => {
    const memberItem = (overrides: Partial<ComposedContextBrainItem> = {}) =>
      item({
        origin: "member",
        pinned: true,
        stableKey,
        evidence: [{ kind: "member_statement", memberId }],
        ...overrides,
      });
    const current = (
      overrides: Partial<ContextBrainItemDocument> = {},
    ): ContextBrainVersionDocument => ({
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      versionNumber: 2,
      source: "member_edit",
      aiRunId: null,
      buildId: null,
      replacesVersionId: null,
      restoredFromVersionId: null,
      createdByMemberId: memberId,
      createdAt: "2026-11-29T18:00:00+00:00",
      withdrawn: false,
      seniorityBand: null,
      sections: [],
      items: [
        {
          id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          sectionKey: "what_they_do",
          position: 1,
          text: "Sells to mid-size logistics firms",
          origin: "member",
          stableKey,
          pinned: true,
          evidence: [
            {
              position: 1,
              kind: "member_statement",
              contextItemId: null,
              segmentPosition: null,
              quote: null,
              webUrl: null,
              webTitle: null,
              webPublisher: null,
              memberId,
            },
          ],
          ...overrides,
        },
      ],
    });

    it("is kept when the current version holds it unchanged", async () => {
      const brain = port();
      brain.publishContextBrainVersion.mockResolvedValue(published);

      const result = await publishComposedContextBrainVersion(
        brain,
        command({ items: [memberItem()], currentVersion: current() }),
      );

      expect(result).toMatchObject({
        outcome: "published",
        dropped: { ungrounded: 0 },
      });
      expect(
        brain.publishContextBrainVersion.mock.calls[0]![0].items[0],
      ).toMatchObject({ origin: "member", pinned: true, stableKey });
    });

    it.each([
      ["new when nothing is current", memberItem(), null],
      [
        "new beside a current version without it",
        memberItem({ stableKey: "b".repeat(32) }),
        current(),
      ],
      [
        "changed in its text",
        memberItem({ text: "Sells to large firms" }),
        current(),
      ],
      ["changed in its pinned flag", memberItem({ pinned: false }), current()],
      [
        "given to another Member",
        memberItem({
          evidence: [
            {
              kind: "member_statement",
              memberId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            },
          ],
        }),
        current(),
      ],
      [
        "claimed against a composed item of the same key",
        memberItem(),
        current({ origin: "composed" }),
      ],
    ] as const)(
      "is refused when it is %s",
      async (_name, proposed, currentVersion) => {
        const brain = port();

        expect(
          await publishComposedContextBrainVersion(
            brain,
            command({
              items: [proposed],
              currentVersion: currentVersion as never,
            }),
          ),
        ).toEqual({
          outcome: "nothing_to_publish",
          dropped: { ungrounded: 1, duplicate: 0, invalid: 0, refused: 0 },
        });
        expect(brain.publishContextBrainVersion).not.toHaveBeenCalled();
      },
    );

    it("is refused without a usable current version", async () => {
      const brain = port();

      expect(
        await publishComposedContextBrainVersion(
          brain,
          command({ currentVersion: {} as never }),
        ),
      ).toEqual({ outcome: "invalid_request" });
      expect(brain.publishContextBrainVersion).not.toHaveBeenCalled();
    });
  });

  it.each<ContextBrainPublishPortResult>([
    {
      outcome: "unchanged",
      versionId: published.outcome === "published" ? published.versionId : "",
      versionNumber: 3,
      lockVersion: 4,
    },
    {
      outcome: "replayed",
      versionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      versionNumber: 2,
    },
    { outcome: "stale", lockVersion: 5 },
    { outcome: "invalid_version", reason: "evidence_unresolved", itemIndex: 0 },
    {
      outcome: "invalid_version",
      reason: "sections_incomplete",
      itemIndex: null,
    },
    { outcome: "company_archived" },
    { outcome: "role_archived" },
    { outcome: "not_found" },
    { outcome: "invalid_request" },
  ])(
    "passes the door's $outcome answer through with the drop counts",
    async (answer) => {
      const brain = port();
      brain.publishContextBrainVersion.mockResolvedValue(answer);

      expect(
        await publishComposedContextBrainVersion(brain, command()),
      ).toEqual({
        ...answer,
        dropped: { ungrounded: 0, duplicate: 0, invalid: 0, refused: 0 },
      });
    },
  );

  it("never returns item text, quotes or addresses", async () => {
    const brain = port();
    brain.publishContextBrainVersion.mockResolvedValue({
      outcome: "invalid_version",
      reason: "evidence_unresolved",
      itemIndex: 0,
    });

    const result = await publishComposedContextBrainVersion(
      brain,
      command({
        items: [item({ text: "Synthetic private fact about a client" })],
      }),
    );

    expect(JSON.stringify(result)).not.toMatch(/Synthetic private|mid-size/u);
  });
});

describe("prepareComposedContextBrainVersion", () => {
  it("returns what the store takes, with the counts of what was dropped, and calls nothing", async () => {
    const prepared = await prepareComposedContextBrainVersion({
      scope: "company",
      items: [
        item(),
        item({ text: "Mentions a woman", evidence: [] }),
        item({ text: "Has no evidence at all", evidence: [] }),
      ],
      seniorityBand: null,
      segments,
      currentVersion: null,
    });

    expect(prepared).toMatchObject({
      outcome: "prepared",
      seniorityBand: null,
      dropped: { ungrounded: 1, duplicate: 0, invalid: 0, refused: 1 },
    });
    if (prepared.outcome !== "prepared") throw new Error("not prepared");
    expect(prepared.items).toHaveLength(1);
    expect(prepared.items[0]).toMatchObject({
      sectionKey: "what_they_do",
      position: 1,
      text: "Sells to mid-size logistics firms",
      stableKey: await deriveContextBrainStableKey(
        "what_they_do",
        "Sells to mid-size logistics firms",
      ),
    });
    expect(prepared.sections).toHaveLength(8);
    expect(prepared.sections[0]).toEqual({
      sectionKey: "what_they_do",
      coverage: "covered",
    });
  });

  it("says nothing is left to publish when every item is dropped", async () => {
    await expect(
      prepareComposedContextBrainVersion({
        scope: "company",
        items: [item({ evidence: [] })],
        seniorityBand: null,
        segments,
        currentVersion: null,
      }),
    ).resolves.toEqual({
      outcome: "nothing_to_publish",
      dropped: { ungrounded: 1, duplicate: 0, invalid: 0, refused: 0 },
    });
  });
});

describe("the Brain reads", () => {
  it("passes a Member read through for a Company and for a Role", async () => {
    const brain = port();
    brain.loadContextBrain.mockResolvedValue({ outcome: "not_built" });

    expect(
      await loadContextBrainForMember(brain, {
        actor,
        companyId,
        roleId: null,
      }),
    ).toEqual({ outcome: "not_built" });
    await loadContextBrainForMember(brain, { actor, companyId, roleId });

    expect(brain.loadContextBrain).toHaveBeenNthCalledWith(1, actor, {
      companyId,
      roleId: null,
    });
    expect(brain.loadContextBrain).toHaveBeenNthCalledWith(2, actor, {
      companyId,
      roleId,
    });
  });

  it("refuses a Member read with a bad actor or id without calling the port", async () => {
    const brain = port();

    for (const bad of [
      { actor: { ...actor, actorMemberId: "me" }, companyId, roleId: null },
      { actor: { ...actor, actorAuthUserId: "" }, companyId, roleId: null },
      { actor, companyId: "acme", roleId: null },
      { actor, companyId: null, roleId: null },
      { actor, companyId, roleId: "role" },
      { actor, companyId, roleId: undefined },
    ])
      expect(await loadContextBrainForMember(brain, bad)).toEqual({
        outcome: "invalid_request",
      });
    expect(brain.loadContextBrain).not.toHaveBeenCalled();
  });

  it("passes a version list through with its limit and page cursor", async () => {
    const brain = port();
    brain.listContextBrainVersions.mockResolvedValue({
      outcome: "listed",
      versions: [],
      hasMore: false,
    });

    await listContextBrainVersionsForMember(brain, {
      actor,
      companyId,
      roleId,
      limit: 50,
      beforeVersionNumber: 7,
    });
    await listContextBrainVersionsForMember(brain, {
      actor,
      companyId,
      roleId: null,
      limit: 1,
      beforeVersionNumber: null,
    });

    expect(brain.listContextBrainVersions).toHaveBeenNthCalledWith(1, actor, {
      companyId,
      roleId,
      limit: 50,
      beforeVersionNumber: 7,
    });
    expect(brain.listContextBrainVersions).toHaveBeenNthCalledWith(2, actor, {
      companyId,
      roleId: null,
      limit: 1,
      beforeVersionNumber: null,
    });
  });

  it.each([
    { limit: 0 },
    { limit: 51 },
    { limit: 1.5 },
    { limit: "10" },
    { limit: null },
    { beforeVersionNumber: 0 },
    { beforeVersionNumber: 2_147_483_648 },
    { beforeVersionNumber: 1.5 },
    { beforeVersionNumber: "3" },
    { beforeVersionNumber: undefined },
    { companyId: "acme" },
    { actor: { ...actor, actorMemberId: "me" } },
  ])("refuses a version list with %j without calling the port", async (bad) => {
    const brain = port();

    expect(
      await listContextBrainVersionsForMember(brain, {
        actor,
        companyId,
        roleId: null,
        limit: 10,
        beforeVersionNumber: null,
        ...bad,
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(brain.listContextBrainVersions).not.toHaveBeenCalled();
  });

  it("passes the build read through and refuses bad ids", async () => {
    const brain = port();
    brain.loadContextBrainForBuild.mockResolvedValue({
      outcome: "not_built",
      lockVersion: 0,
    });

    expect(
      await loadContextBrainForBuild(brain, { companyId, roleId }),
    ).toEqual({ outcome: "not_built", lockVersion: 0 });
    expect(brain.loadContextBrainForBuild).toHaveBeenCalledWith({
      companyId,
      roleId,
    });
    expect(
      await loadContextBrainForBuild(brain, { companyId: "x", roleId: null }),
    ).toEqual({ outcome: "invalid_request" });
    expect(
      await loadContextBrainForBuild(brain, { companyId, roleId: 5 }),
    ).toEqual({ outcome: "invalid_request" });
    expect(brain.loadContextBrainForBuild).toHaveBeenCalledOnce();
  });
});
