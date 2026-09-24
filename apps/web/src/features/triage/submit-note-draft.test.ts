// @vitest-environment node

import {
  messageDraftErrorCodes,
  type MessageDraftStateResult,
} from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  toSubmitNoteDraftFailureReason,
  toSubmitNoteDraftState,
} from "./submit-note-draft";

type Loaded = Extract<MessageDraftStateResult, { outcome: "loaded" }>;

const draft = Object.freeze({
  draftId: "55555555-5555-4555-8555-555555555555",
  regeneratedFromDraftId: null,
  sourceReplyMessageId: "88888888-8888-4888-8888-888888888888",
  sources: [
    { label: "reply", type: "message" },
    { label: "profile", type: "profile_snapshot" },
    { label: "reply", type: "message" },
  ],
  status: "suggested",
  text: "Dana ran outbound at Plaid.",
  unverifiedProperNouns: ["Plaid"],
} as const);

function state(overrides: Partial<Loaded> = {}): Loaded {
  return {
    draft: null,
    generatedAt: "2026-09-17T10:00:00.000Z",
    included: {
      clientReviewEnabled: true,
      linkedinUrl: null,
      profileSnapshotAvailable: false,
      transcriptMessageCount: 2,
    },
    job: null,
    outcome: "loaded",
    ...overrides,
  };
}

function job(
  status: NonNullable<Loaded["job"]>["status"],
  errorCode: NonNullable<Loaded["job"]>["errorCode"] = null,
): Loaded["job"] {
  return {
    attemptNumber: 2,
    createdAt: "2026-09-17T09:59:00.000Z",
    errorCode,
    jobId: "77777777-7777-4777-8777-777777777777",
    sourceReplyMessageId: "88888888-8888-4888-8888-888888888888",
    status,
    triggerKind: "regenerate",
  };
}

describe("toSubmitNoteDraftState", () => {
  it("is idle with no job and no draft, and says what goes with it", () => {
    expect(toSubmitNoteDraftState(state())).toEqual({
      draft: { draft: null, kind: "idle" },
      included: {
        clientReviewEnabled: true,
        linkedinUrl: null,
        profileSnapshotAvailable: false,
        transcriptMessageCount: 2,
      },
    });
  });

  it("dedupes the draft's sources in recorded order", () => {
    expect(
      toSubmitNoteDraftState(state({ draft, job: job("succeeded") })).draft,
    ).toEqual({
      draft: {
        draftId: draft.draftId,
        sources: ["reply", "profile"],
        text: draft.text,
      },
      kind: "idle",
    });
  });

  it.each(["pending", "processing"] as const)(
    "is drafting while the job is %s, keeping the draft it replaces",
    (status) => {
      const view = toSubmitNoteDraftState(state({ draft, job: job(status) }));
      expect(view.draft.kind).toBe("drafting");
      expect(view.draft.draft?.draftId).toBe(draft.draftId);
    },
  );

  it.each([
    ["failed", "draft_grounding_refused", "grounding_refused"],
    ["dead_lettered", "workflow_retries_exhausted", "retries_exhausted"],
    ["cancelled", "provider_timeout", "could_not_finish"],
  ] as const)("names a %s job's reason", (status, code, reason) => {
    expect(
      toSubmitNoteDraftState(state({ job: job(status, code) })).draft,
    ).toEqual({ draft: null, kind: "failed", reason });
  });
});

describe("toSubmitNoteDraftFailureReason", () => {
  it("gives every stored code a phrase", () => {
    expect(
      Object.fromEntries(
        messageDraftErrorCodes.map((code) => [
          code,
          toSubmitNoteDraftFailureReason(code),
        ]),
      ),
    ).toEqual({
      configuration_unavailable: "not_configured",
      draft_grounding_refused: "grounding_refused",
      message_draft_output_invalid: "output_unusable",
      message_draft_input_unavailable: "could_not_finish",
      provider_authentication_failed: "could_not_finish",
      provider_credits_exhausted: "out_of_credit",
      provider_permission_denied: "could_not_finish",
      provider_rate_limited: "could_not_finish",
      provider_refused: "declined",
      provider_timeout: "timed_out",
      provider_unavailable: "could_not_finish",
      provider_unknown_failure: "could_not_finish",
      workflow_retries_exhausted: "retries_exhausted",
    });
    expect(toSubmitNoteDraftFailureReason(null)).toBe("could_not_finish");
  });
});
