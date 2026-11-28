import { describe, expect, it } from "vitest";

import {
  initialTriageState,
  triageReducer,
  type TriageState,
} from "./triage-state";

const start = initialTriageState({ companyId: null, roleId: null }, "held");
const reply = { kind: "draft", text: "Hello" } as const;

function run(
  state: TriageState,
  ...actions: Parameters<typeof triageReducer>[1][]
) {
  return actions.reduce(triageReducer, state);
}

describe("triageReducer", () => {
  it("ignores a send for a reply that is already pending", () => {
    const pending = run(start, {
      type: "sendStarted",
      id: "r1",
      action: "draft",
    });

    expect(
      triageReducer(pending, { type: "sendStarted", id: "r1", action: "own" }),
    ).toBe(pending);
    expect(
      triageReducer(pending, {
        type: "sendStarted",
        id: "r2",
        action: "draft",
      }),
    ).toBe(pending);
  });

  it("ignores a send for a reply that is already sent", () => {
    const sent = run(
      start,
      { type: "sendStarted", id: "r1", action: "draft" },
      { type: "sendSucceeded", id: "r1", firstName: "Priya", reply },
    );

    expect(
      triageReducer(sent, { type: "sendStarted", id: "r1", action: "draft" }),
    ).toBe(sent);
    expect(sent.pending).toBeNull();
    expect(sent.note).toEqual({ firstName: "Priya", kind: "sent" });
  });

  it("keeps the reply held and shows the error when a send fails", () => {
    const failed = run(
      start,
      { type: "writeStarted", id: "r1" },
      { type: "ownTyped", text: "fail" },
      { type: "sendStarted", id: "r1", action: "own" },
      { type: "sendFailed", id: "r1" },
    );

    expect(failed.sent).toEqual({});
    expect(failed.pending).toBeNull();
    expect(failed.sendError).toEqual({ id: "r1" });
    expect(failed.writingId).toBe("r1");
    expect(failed.ownText).toBe("fail");
  });

  it("asks the client once", () => {
    const asked = run(start, {
      type: "askedClient",
      id: "r1",
      firstName: "Priya",
    });

    expect(asked.note).toEqual({ firstName: "Priya", kind: "asked" });
    expect(
      triageReducer(asked, {
        type: "askedClient",
        id: "r1",
        firstName: "Priya",
      }),
    ).toBe(asked);
  });

  it("opens, validates and cancels the own-reply form", () => {
    const writing = run(start, { type: "writeStarted", id: "r2" });
    expect(writing.writingId).toBe("r2");

    const rejected = run(writing, { type: "ownRejected" });
    expect(rejected.ownError).toBe(true);
    expect(run(rejected, { type: "ownTyped", text: "Hi" }).ownError).toBe(
      false,
    );

    expect(run(rejected, { type: "writeCancelled" }).writingId).toBeNull();
  });

  it("closes the form when the focus, view or selection changes", () => {
    const writing = run(
      start,
      { type: "writeStarted", id: "r1" },
      { type: "ownTyped", text: "Draft" },
    );

    for (const action of [
      { type: "focusChanged", focus: { companyId: "string", roleId: null } },
      { type: "viewChanged", view: "answered" },
      { type: "replySelected", id: "r2" },
    ] as const) {
      const next = triageReducer(writing, action);

      expect(next.writingId).toBeNull();
      expect(next.ownText).toBe("");
    }
  });

  it("keeps the form while its own send is running", () => {
    const sending = run(
      start,
      { type: "writeStarted", id: "r1" },
      { type: "ownTyped", text: "Hi" },
      { type: "sendStarted", id: "r1", action: "own" },
      { type: "viewChanged", view: "answered" },
    );

    expect(sending.writingId).toBe("r1");
    expect(sending.view).toBe("answered");
  });

  it("remembers the selection for each view and the label the Member sets", () => {
    const next = run(
      start,
      { type: "replySelected", id: "r2" },
      { type: "viewChanged", view: "answered" },
      { type: "replySelected", id: "s3" },
      { type: "labelSet", id: "s3", label: "other" },
    );

    expect(next.selected).toEqual({ held: "r2", answered: "s3" });
    expect(next.labels).toEqual({ s3: "other" });
  });
});
