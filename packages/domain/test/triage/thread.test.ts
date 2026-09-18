import { describe, expect, it } from "vitest";

import {
  canClassifyAgain,
  deriveTriageInboxTab,
  deriveTriageRowBadge,
  isTriageThreadClosed,
  isTriageThreadReopened,
  replyClassificationStates,
  replyLabelSources,
  triageCloseOutcomes,
  triageConversationStatuses,
  triageEdgeTags,
  triageRowBadges,
  triageSystemEdgeCaseTypes,
  triageThreadStates,
  type TriageRowBadge,
  type TriageThreadFacts,
} from "../../src/index.js";

const handledTime = "2026-09-10T12:00:00.000Z";
const beforeHandled = "2026-09-09T12:00:00.000Z";
const afterHandled = "2026-09-11T12:00:00.000Z";

function facts(overrides: Partial<TriageThreadFacts> = {}): TriageThreadFacts {
  return {
    classificationJobLive: false,
    classificationState: "labelled",
    closeOutcome: null,
    currentLabel: "interested",
    currentLabelSource: "ai",
    edgeTag: null,
    handledAt: null,
    latestInboundContentAvailable: true,
    latestReplyFromDifferentAddress: false,
    providerStopPending: false,
    reopenedAt: null,
    status: "open",
    triageState: "unread",
    ...overrides,
  };
}

/**
 * One representative per equivalence class the rules distinguish: which close
 * outcome (Not interested or any other), which timestamp ordering, whether a
 * label and tag are present. Every class is still enumerated in full.
 */
function* factClasses(): Generator<TriageThreadFacts> {
  const booleans = [false, true];
  for (const status of triageConversationStatuses)
    for (const triageState of triageThreadStates)
      for (const closeOutcome of [null, "not_interested", "declined"] as const)
        for (const [handledAt, reopenedAt] of [
          [null, null],
          [null, afterHandled],
          [handledTime, null],
          [handledTime, beforeHandled],
          [handledTime, afterHandled],
        ] as const)
          for (const currentLabel of [null, "interested"] as const)
            for (const currentLabelSource of [null, ...replyLabelSources])
              for (const classificationState of replyClassificationStates)
                for (const classificationJobLive of booleans)
                  for (const latestInboundContentAvailable of booleans)
                    for (const latestReplyFromDifferentAddress of booleans)
                      for (const providerStopPending of booleans)
                        for (const edgeTag of [null, "referral"] as const)
                          yield {
                            classificationJobLive,
                            classificationState,
                            closeOutcome,
                            currentLabel,
                            currentLabelSource,
                            edgeTag,
                            handledAt,
                            latestInboundContentAvailable,
                            latestReplyFromDifferentAddress,
                            providerStopPending,
                            reopenedAt,
                            status,
                            triageState,
                          };
}

describe("triage thread invariants over every equivalence class", () => {
  it("keeps closed badges behind Show closed, Unmatched on open unmatched rows, the tab rule, and Classify again with Needs a label", () => {
    // Plain comparisons collected rather than an expect per class, so the
    // enumeration stays well inside the default timeout.
    const failures: unknown[] = [];
    const fail = (
      rule: string,
      thread: TriageThreadFacts,
      detail?: unknown,
    ) => {
      if (failures.length < 5) failures.push({ detail, rule, thread });
    };
    const closedBadges: ReadonlySet<TriageRowBadge | null> = new Set([
      "closed",
      "stopping_at_provider",
    ]);

    let classes = 0;
    for (const thread of factClasses()) {
      classes += 1;
      const closed = thread.triageState === "handled";
      const hidden = deriveTriageRowBadge(thread, { showClosed: false });
      const shown = deriveTriageRowBadge(thread, { showClosed: true });
      const classifyAgain = canClassifyAgain(thread);

      if (isTriageThreadClosed(thread) !== closed) fail("closed", thread);
      if (closed) {
        if (hidden !== null) fail("closed row without Show closed", thread);
        if (!closedBadges.has(shown)) fail("closed row badge", thread, shown);
        if (classifyAgain) fail("classify again on a closed row", thread);
        if (isTriageThreadReopened(thread)) fail("closed and reopened", thread);
      } else {
        if (hidden !== shown) fail("Show closed changed an open row", thread);
        if (closedBadges.has(hidden)) fail("open row closed badge", thread);
        if (thread.status === "unmatched" && hidden !== "unmatched") {
          fail("unmatched row", thread, hidden);
        }
        if (classifyAgain !== (hidden === "needs_label")) {
          fail("classify again follows Needs a label", thread, hidden);
        }
        if (
          thread.status !== "unmatched" &&
          !thread.latestInboundContentAvailable &&
          hidden !== "content_not_available"
        ) {
          fail("missing content outranks everything", thread, hidden);
        }
      }
      if (
        classifyAgain &&
        (thread.currentLabelSource === "member" ||
          thread.status === "unmatched" ||
          thread.classificationJobLive ||
          !thread.latestInboundContentAvailable)
      ) {
        fail(
          "classify again over a final label, live job or no content",
          thread,
        );
      }

      const expectedTab =
        thread.status === "unmatched"
          ? "unmatched"
          : (thread.currentLabel ?? "other");
      if (deriveTriageInboxTab(thread) !== expectedTab) fail("tab", thread);
    }

    expect(failures).toStrictEqual([]);
    expect(classes).toBe(3 * 3 * 3 * 5 * 2 * 3 * 6 * 2 * 2 * 2 * 2 * 2);
  });
});

describe("triage row badges from the screens.md §B table", () => {
  const unlabelled = {
    currentLabel: null,
    currentLabelSource: null,
  } as const;

  it.each<[string, Partial<TriageThreadFacts>, boolean, TriageRowBadge | null]>(
    [
      ["an ordinary labelled unread row", {}, false, null],
      [
        "1 content not yet available, over a failed classification and a tag",
        {
          ...unlabelled,
          classificationState: "failed",
          edgeTag: "referral",
          latestInboundContentAvailable: false,
        },
        false,
        "content_not_available",
      ],
      [
        "2 classification failed",
        { ...unlabelled, classificationState: "failed" },
        false,
        "needs_label",
      ],
      [
        "2 classifier not enabled, over different address",
        {
          ...unlabelled,
          classificationState: "not_enabled",
          latestReplyFromDifferentAddress: true,
        },
        false,
        "needs_label",
      ],
      [
        "3 classification requested",
        { ...unlabelled, classificationState: "requested" },
        false,
        "classifying",
      ],
      [
        "3 retry job live over a failed state",
        {
          ...unlabelled,
          classificationJobLive: true,
          classificationState: "failed",
        },
        false,
        "classifying",
      ],
      [
        "3 content arrived for an awaiting reply, no job yet",
        { ...unlabelled, classificationState: "awaiting_content" },
        false,
        "classifying",
      ],
      [
        "no classification badge once a Member has labelled",
        {
          classificationState: "failed",
          currentLabel: "other",
          currentLabelSource: "member",
        },
        false,
        null,
      ],
      [
        "4 unmatched, even with no content and a failed state",
        {
          ...unlabelled,
          classificationState: "failed",
          latestInboundContentAvailable: false,
          status: "unmatched",
        },
        false,
        "unmatched",
      ],
      [
        "5 reopened, over different address",
        {
          closeOutcome: "declined",
          handledAt: handledTime,
          latestReplyFromDifferentAddress: true,
          reopenedAt: afterHandled,
        },
        false,
        "reopened",
      ],
      [
        "5 retires once the reopened thread is opened",
        {
          closeOutcome: "declined",
          handledAt: handledTime,
          latestReplyFromDifferentAddress: true,
          reopenedAt: afterHandled,
          triageState: "open",
        },
        false,
        "different_address",
      ],
      [
        "6 different address, over a tag",
        { edgeTag: "third_party", latestReplyFromDifferentAddress: true },
        false,
        "different_address",
      ],
      [
        "7 stopping at Instantly",
        {
          closeOutcome: "not_interested",
          handledAt: handledTime,
          providerStopPending: true,
          triageState: "handled",
        },
        true,
        "stopping_at_provider",
      ],
      [
        "7 hidden without Show closed",
        {
          closeOutcome: "not_interested",
          handledAt: handledTime,
          providerStopPending: true,
          triageState: "handled",
        },
        false,
        null,
      ],
      [
        "8 a stop pending on a declined thread is still Declined",
        {
          closeOutcome: "declined",
          handledAt: handledTime,
          providerStopPending: true,
          triageState: "handled",
        },
        true,
        "closed",
      ],
      [
        "8 a closed row with a failed classification and a tag shows its outcome",
        {
          ...unlabelled,
          classificationState: "failed",
          closeOutcome: "submitted",
          edgeTag: "referral",
          handledAt: handledTime,
          triageState: "handled",
        },
        true,
        "closed",
      ],
      [
        "8 a dismissed unmatched reply",
        {
          ...unlabelled,
          closeOutcome: "dismissed",
          handledAt: handledTime,
          status: "unmatched",
          triageState: "handled",
        },
        true,
        "closed",
      ],
      [
        "9 tagged when nothing above applies",
        { edgeTag: "machine_reply", triageState: "open" },
        false,
        "tagged",
      ],
    ],
  )("%s", (_label, overrides, showClosed, badge) => {
    expect(deriveTriageRowBadge(facts(overrides), { showClosed })).toBe(badge);
  });

  it.each<[string, Partial<TriageThreadFacts>, boolean]>([
    [
      "failed and unlabelled",
      { ...unlabelled, classificationState: "failed" },
      true,
    ],
    [
      "not enabled and unlabelled",
      { ...unlabelled, classificationState: "not_enabled" },
      true,
    ],
    [
      "closed while failed and unlabelled",
      {
        ...unlabelled,
        classificationState: "failed",
        closeOutcome: "declined",
        handledAt: handledTime,
        triageState: "handled",
      },
      false,
    ],
    [
      "awaiting content that has arrived",
      { ...unlabelled, classificationState: "awaiting_content" },
      false,
    ],
    [
      "failed but unmatched",
      { ...unlabelled, classificationState: "failed", status: "unmatched" },
      false,
    ],
    [
      "failed with the content missing",
      {
        ...unlabelled,
        classificationState: "failed",
        latestInboundContentAvailable: false,
      },
      false,
    ],
  ])("Classify again when %s: %s", (_label, overrides, expected) => {
    expect(canClassifyAgain(facts(overrides))).toBe(expected);
  });
});

describe("triage thread examples from the screens", () => {
  it("TS6: a reopened thread comes back unread with the Reopened badge until opened", () => {
    const reopened = facts({
      closeOutcome: "declined",
      handledAt: handledTime,
      reopenedAt: afterHandled,
    });
    expect(isTriageThreadReopened(reopened)).toBe(true);
    expect(deriveTriageRowBadge(reopened, { showClosed: false })).toBe(
      "reopened",
    );

    const opened = facts({ ...reopened, triageState: "open" });
    expect(isTriageThreadReopened(opened)).toBe(true);
    expect(deriveTriageRowBadge(opened, { showClosed: false })).toBeNull();
  });

  it("TS7 and TS8: missing content outranks a missing label, and both sit in Other", () => {
    const awaiting = facts({
      classificationState: "awaiting_content",
      currentLabel: null,
      currentLabelSource: null,
      latestInboundContentAvailable: false,
    });
    expect(deriveTriageRowBadge(awaiting, { showClosed: false })).toBe(
      "content_not_available",
    );
    expect(deriveTriageInboxTab(awaiting)).toBe("other");
    expect(canClassifyAgain(awaiting)).toBe(false);

    const failed = facts({
      classificationState: "failed",
      currentLabel: null,
      currentLabelSource: null,
    });
    expect(deriveTriageRowBadge(failed, { showClosed: false })).toBe(
      "needs_label",
    );
    expect(canClassifyAgain(failed)).toBe(true);
  });

  it("never offers Classify again over a Member's label or a live job", () => {
    expect(
      canClassifyAgain(
        facts({
          classificationState: "failed",
          currentLabel: "other",
          currentLabelSource: "member",
        }),
      ),
    ).toBe(false);
    expect(
      canClassifyAgain(
        facts({
          classificationJobLive: true,
          classificationState: "failed",
          currentLabel: null,
          currentLabelSource: null,
        }),
      ),
    ).toBe(false);
  });

  it("TS10: a pending provider stop replaces the Not interested pill, only with Show closed on", () => {
    const stopping = facts({
      closeOutcome: "not_interested",
      currentLabel: "not_interested",
      handledAt: handledTime,
      providerStopPending: true,
      triageState: "handled",
    });
    expect(deriveTriageRowBadge(stopping, { showClosed: true })).toBe(
      "stopping_at_provider",
    );
    expect(deriveTriageRowBadge(stopping, { showClosed: false })).toBeNull();
    expect(
      deriveTriageRowBadge(
        { ...stopping, providerStopPending: false },
        { showClosed: true },
      ),
    ).toBe("closed");
  });

  it("marks a dismissed unmatched reply closed rather than unmatched", () => {
    const dismissed = facts({
      closeOutcome: "dismissed",
      currentLabel: null,
      currentLabelSource: null,
      handledAt: handledTime,
      status: "unmatched",
      triageState: "handled",
    });
    expect(deriveTriageInboxTab(dismissed)).toBe("unmatched");
    expect(deriveTriageRowBadge(dismissed, { showClosed: true })).toBe(
      "closed",
    );
  });

  it("keeps a dismissal a closed pill even when a Member tag stands, and never a tag", () => {
    const dismissed = facts({
      closeOutcome: "dismissed",
      currentLabel: null,
      currentLabelSource: null,
      edgeTag: "other",
      handledAt: handledTime,
      status: "unmatched",
      triageState: "handled",
    });
    expect(deriveTriageRowBadge(dismissed, { showClosed: true })).toBe(
      "closed",
    );
    expect(deriveTriageRowBadge(dismissed, { showClosed: false })).toBeNull();
  });

  it("keeps the system dismissal type out of the Member-writable tags", () => {
    expect(triageSystemEdgeCaseTypes).toStrictEqual(["not_a_candidate"]);
    expect(
      triageSystemEdgeCaseTypes.filter((type) =>
        (triageEdgeTags as readonly string[]).includes(type),
      ),
    ).toStrictEqual([]);
  });

  it("shows a tag only when nothing above it applies", () => {
    const tagged = facts({ edgeTag: "referral", triageState: "open" });
    expect(deriveTriageRowBadge(tagged, { showClosed: false })).toBe("tagged");
    expect(
      deriveTriageRowBadge(
        { ...tagged, latestReplyFromDifferentAddress: true },
        { showClosed: false },
      ),
    ).toBe("different_address");
  });

  it("freezes every closed set", () => {
    for (const set of [
      triageThreadStates,
      triageConversationStatuses,
      triageCloseOutcomes,
      triageEdgeTags,
      triageSystemEdgeCaseTypes,
      triageRowBadges,
    ]) {
      expect(Object.isFrozen(set)).toBe(true);
    }
  });
});
