import { describe, expect, it } from "vitest";

import {
  applySpamComplaintObservation,
  createSpamComplaintFactHandler,
  sendingComplaintCapability,
} from "../../src/sending/complaint-application.ts";

describe("spam complaint reduction", () => {
  it("leaves the fact pending for a consumer that does not exist", async () => {
    expect(await applySpamComplaintObservation()).toEqual({
      outcome: "pending_consumer",
      reasonCode: "complaint_source_unproven",
    });
  });

  it("holds no capability that could suppress anyone", () => {
    // The reducer takes no dependencies at all: there is no port through which
    // a complaint could reach suppression, a contact or a membership, so the
    // refusal cannot be undone by a branch or a configuration value.
    expect(createSpamComplaintFactHandler.length).toBe(0);
    expect(createSpamComplaintFactHandler().applyMatched.length).toBe(0);
  });

  it("registers for complaints without reducing an unmatched one", async () => {
    const handler = createSpamComplaintFactHandler();

    expect(handler.factKind).toBe("spam_complaint");
    expect(handler.unresolvedFactKind).toBeNull();
    // Never `applied`: an applied observation would claim a reduction, and a
    // reader counting applied complaints would then report a rate nobody can
    // source. Pending is the honest state.
    expect(await handler.applyMatched()).toEqual({
      outcome: "pending_consumer",
      reasonCode: "complaint_source_unproven",
    });
  });

  it("states the capability as unavailable rather than as a zero rate", () => {
    expect(sendingComplaintCapability).toEqual({
      reasonCode: "complaint_source_unproven",
      status: "unavailable",
    });
    expect(Object.isFrozen(sendingComplaintCapability)).toBe(true);
  });
});
