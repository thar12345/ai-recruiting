import { describe, expect, it } from "vitest";

import { sampleOutreachTemplates } from "../sample-data/outreach";
import {
  createInitialState,
  outreachReducer,
  previewCandidateOf,
  remainingHeld,
  selectedTemplate,
  statsOf,
  statusOf,
  type OutreachAction,
  type OutreachState,
} from "./outreach-state";

function run(state: OutreachState, ...actions: OutreachAction[]) {
  return actions.reduce(outreachReducer, state);
}

function stateFor(id: "ae" | "fe" | "hod") {
  return createInitialState(sampleOutreachTemplates, id);
}

function statusFor(state: OutreachState, id: "ae" | "fe" | "hod") {
  const template = state.templates.find((item) => item.id === id);
  if (template === undefined) throw new Error(`No template ${id}`);

  return statusOf(state, template);
}

describe("createInitialState", () => {
  it("opens on the requested template", () => {
    expect(selectedTemplate(stateFor("fe"))?.id).toBe("fe");
  });

  it("falls back to the first template for an unknown id", () => {
    const state = createInitialState(sampleOutreachTemplates, null);

    expect(selectedTemplate(state)?.id).toBe("ae");
  });

  it("has no selection without templates", () => {
    expect(selectedTemplate(createInitialState([], null))).toBeNull();
  });
});

describe("approval", () => {
  it("approves an awaiting template and zeroes its figures", () => {
    const state = run(
      stateFor("ae"),
      { type: "approveStarted", id: "ae" },
      { type: "approveSucceeded", id: "ae" },
    );
    const template = selectedTemplate(state);

    expect(statusFor(state, "ae")).toBe("approved");
    expect(state.approval.pendingId).toBeNull();
    expect(template && statsOf(state, template)).toEqual({
      contacted: 0,
      replied: 0,
      held: 0,
    });
  });

  it("keeps an approved template approved and ignores a second approval", () => {
    const state = run(
      stateFor("fe"),
      { type: "approveStarted", id: "fe" },
      { type: "approveSucceeded", id: "fe" },
    );

    expect(statusFor(state, "fe")).toBe("approved");
    expect(state.statusOverrides).toEqual({});
    expect(state.approval.pendingId).toBeNull();
  });

  it("records a failure without changing the status", () => {
    const state = run(
      stateFor("ae"),
      { type: "approveStarted", id: "ae" },
      { type: "approveFailed", id: "ae" },
    );

    expect(statusFor(state, "ae")).toBe("awaiting");
    expect(state.approval).toEqual({ pendingId: null, failed: true });
  });
});

describe("requesting changes", () => {
  it("opens only while the template awaits approval", () => {
    expect(run(stateFor("ae"), { type: "openChanges" }).changes.open).toBe(
      true,
    );
    expect(run(stateFor("fe"), { type: "openChanges" }).changes.open).toBe(
      false,
    );
  });

  it("cannot be sent for an approved template", () => {
    const state = run(stateFor("fe"), { type: "changesSent", id: "fe" });

    expect(statusFor(state, "fe")).toBe("approved");
  });

  it("moves an awaiting template to changes requested and closes the panel", () => {
    const state = run(
      stateFor("ae"),
      { type: "openChanges" },
      { type: "editChanges", text: "Shorter" },
      { type: "changesStarted" },
      { type: "changesSent", id: "ae" },
    );

    expect(statusFor(state, "ae")).toBe("changesRequested");
    expect(state.changes).toEqual({
      open: false,
      text: "",
      error: null,
      pending: false,
    });
  });

  it("keeps the text and shows the error when the send fails", () => {
    const state = run(
      stateFor("ae"),
      { type: "openChanges" },
      { type: "editChanges", text: "fail" },
      { type: "changesStarted" },
      { type: "changesFailed", id: "ae" },
    );

    expect(state.changes).toEqual({
      open: true,
      text: "fail",
      error: "failed",
      pending: false,
    });
  });

  it("clears an error when the text changes", () => {
    const state = run(
      stateFor("ae"),
      { type: "openChanges" },
      { type: "changesRejected", error: "required" },
      { type: "editChanges", text: "x" },
    );

    expect(state.changes.error).toBeNull();
  });

  it("cannot be approved once changes were requested", () => {
    const state = run(
      stateFor("ae"),
      { type: "changesSent", id: "ae" },
      { type: "approveStarted", id: "ae" },
      { type: "approveSucceeded", id: "ae" },
    );

    expect(statusFor(state, "ae")).toBe("changesRequested");
  });
});

describe("selection", () => {
  it("resets the step, panel and preview when another template is picked", () => {
    const state = run(
      stateFor("ae"),
      { type: "selectStep", index: 2 },
      { type: "openChanges" },
      { type: "openPreview" },
      { type: "selectTemplate", id: "fe" },
    );

    expect(state.selectedId).toBe("fe");
    expect(state.stepIndex).toBe(0);
    expect(state.changes.open).toBe(false);
    expect(state.preview.open).toBe(false);
  });
});

describe("preview", () => {
  it("defaults to the first candidate and resets the test on a change", () => {
    const opened = run(stateFor("ae"), { type: "openPreview" });
    const template = selectedTemplate(opened);
    if (template === null) throw new Error("No template");

    expect(previewCandidateOf(opened, template)?.id).toBe("ae-daniel");

    const sent = run(
      opened,
      { type: "testStarted" },
      { type: "testSent", candidateId: "ae-daniel" },
    );
    expect(sent.preview.test).toBe("sent");

    const switched = run(sent, { type: "selectCandidate", id: "ae-maya" });
    expect(switched.preview.test).toBe("idle");
    expect(previewCandidateOf(switched, template)?.id).toBe("ae-maya");
  });

  it("ignores a test result for a candidate that is no longer shown", () => {
    const state = run(
      stateFor("ae"),
      { type: "openPreview" },
      { type: "testStarted" },
      { type: "selectCandidate", id: "ae-maya" },
      { type: "testSent", candidateId: "ae-daniel" },
    );

    expect(state.preview.test).toBe("idle");
  });
});

describe("held messages", () => {
  it("removes a resolved message and lowers the held figure", () => {
    const state = run(
      stateFor("fe"),
      { type: "heldStarted", id: "fe-held-1" },
      { type: "heldResolved", id: "fe-held-1", resolution: "notSent" },
    );
    const template = selectedTemplate(state);
    if (template === null) throw new Error("No template");

    expect(remainingHeld(state, template)).toEqual([]);
    expect(statsOf(state, template).held).toBe(0);
    expect(state.heldPendingIds).toEqual([]);
  });

  it("keeps the message and flags the failure", () => {
    const state = run(
      stateFor("fe"),
      { type: "heldStarted", id: "fe-held-1" },
      { type: "heldFailed", id: "fe-held-1" },
    );
    const template = selectedTemplate(state);
    if (template === null) throw new Error("No template");

    expect(remainingHeld(state, template)).toHaveLength(1);
    expect(state.heldFailedIds).toEqual(["fe-held-1"]);
    expect(state.heldPendingIds).toEqual([]);
  });
});
