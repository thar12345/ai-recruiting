import { describe, expect, it } from "vitest";

import {
  composeChaseMessage,
  composeIntroMessage,
  composeTaskSentence,
  isSlackTaskKind,
  slackChannelHealthReasonLabels,
  slackChannelHealthReasons,
  slackFixedPassReasonLabels,
  slackFixedPassReasons,
  slackTaskKinds,
} from "../../src/index.js";

describe("task sentences", () => {
  it("pins the task kinds", () => {
    expect(slackTaskKinds).toStrictEqual([
      "post_approval_intro",
      "client_passed",
      "pending_client_chase",
      "submission_delivery_failed",
      "slack_channel_unhealthy",
      "booking_ambiguous",
      "candidate_meeting_cancelled",
      "booking_connection_unhealthy",
      "candidate_not_booked",
    ]);
    expect(Object.isFrozen(slackTaskKinds)).toBe(true);
    for (const kind of slackTaskKinds) expect(isSlackTaskKind(kind)).toBe(true);
    expect(isSlackTaskKind("client_approved")).toBe(false);
    expect(isSlackTaskKind("")).toBe(false);
  });

  it("composes the intro and chase sentences verbatim", () => {
    expect(
      composeTaskSentence("post_approval_intro", {
        company: "Warp",
        candidate: "Priya Shah",
      }),
    ).toBe("Warp approved Priya Shah — send the intro");
    expect(
      composeTaskSentence("pending_client_chase", {
        company: "Warp",
        candidate: "Priya Shah",
        days: 3,
      }),
    ).toBe("Priya Shah's card has waited 3 days — chase Warp");
    expect(
      composeTaskSentence("candidate_not_booked", {
        company: "Warp",
        candidate: "Priya Shah",
      }),
    ).toBe(
      "Priya Shah hasn't booked a call with Warp after three business days — follow up",
    );
  });

  it("names the connection's booking tool, and none when unknown", () => {
    expect(
      composeTaskSentence("booking_ambiguous", {
        company: "Warp",
        provider: "Calendly",
      }),
    ).toBe(
      "A Calendly booking at Warp matches more than one candidate — choose one",
    );
    expect(
      composeTaskSentence("booking_ambiguous", {
        company: "Warp",
        provider: null,
      }),
    ).toBe("A booking at Warp matches more than one candidate — choose one");
    expect(
      composeTaskSentence("booking_connection_unhealthy", {
        company: "Warp",
        provider: "cal.com",
      }),
    ).toBe(
      "A hiring manager's cal.com at Warp stopped syncing — send a new connect link",
    );
    expect(
      composeTaskSentence("booking_connection_unhealthy", {
        company: "Warp",
        provider: null,
      }),
    ).toBe(
      "A hiring manager's booking calendar at Warp stopped syncing — send a new connect link",
    );
  });

  it.each(slackFixedPassReasons)(
    "lowers only the first letter of the %s label on a pass",
    (code) => {
      const label = slackFixedPassReasonLabels[code];

      expect(
        composeTaskSentence("client_passed", {
          company: "Warp",
          candidate: "Priya Shah",
          reasonLabel: label,
        }),
      ).toBe(
        `Warp passed on Priya Shah — ${label.charAt(0).toLowerCase()}${label.slice(1)}`,
      );
    },
  );

  it("keeps the rest of a reason label as written", () => {
    expect(
      composeTaskSentence("client_passed", {
        company: "Warp",
        candidate: "Priya Shah",
        reasonLabel: "Ex-FAANG only",
      }),
    ).toBe("Warp passed on Priya Shah — ex-FAANG only");
    expect(
      composeTaskSentence("client_passed", {
        company: "Warp",
        candidate: "Priya Shah",
        reasonLabel: "",
      }),
    ).toBe("Warp passed on Priya Shah — ");
  });

  it.each(slackChannelHealthReasons)(
    "names the %s health reason on both channel tasks",
    (reason) => {
      const label = slackChannelHealthReasonLabels[reason];

      expect(
        composeTaskSentence("submission_delivery_failed", {
          candidate: "Priya Shah",
          reason,
        }),
      ).toBe(`Could not deliver Priya Shah's card — ${label}`);
      expect(
        composeTaskSentence("slack_channel_unhealthy", {
          company: "Warp",
          reason,
        }),
      ).toBe(`Warp's Slack channel needs attention — ${label}`);
    },
  );
});

describe("message templates", () => {
  it("fills the chase template", () => {
    expect(
      composeChaseMessage({
        hmFirstName: "Dana",
        candidateName: "Priya Shah",
        date: "18 September 2026",
      }),
    ).toBe(
      "Hi Dana, Priya Shah has been waiting for a decision since 18 September 2026. Could you take a look when you get a moment?",
    );
  });

  it("fills the intro template", () => {
    expect(
      composeIntroMessage({
        candidateFirstName: "Priya",
        company: "Warp",
        schedulingLink: "https://cal.example/warp/priya",
        cplFirstName: "Sarah",
      }),
    ).toBe(
      "Hi Priya, good news — Warp would like to meet you. You can pick a time that suits you here: https://cal.example/warp/priya. Looking forward to it, Sarah",
    );
  });
});
