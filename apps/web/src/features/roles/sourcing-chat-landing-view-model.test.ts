import { describe, expect, it } from "vitest";

import { toSourcingChatLandingView } from "./sourcing-chat-landing-view-model";

const roleId = "10000000-0000-4000-8000-000000000001";
const conversationId = "30000000-0000-4000-8000-000000000001";

describe("toSourcingChatLandingView", () => {
  it("continues the newest chat about the Role", () => {
    expect(
      toSourcingChatLandingView({
        archived: false,
        locked: false,
        conversation: { conversationId, status: "ready" },
        roleId,
      }),
    ).toEqual({ href: `/chat/${conversationId}`, kind: "continue" });
  });

  it("starts a chat with the Role preselected when there is none", () => {
    expect(
      toSourcingChatLandingView({
        archived: false,
        locked: false,
        conversation: { conversationId: null, status: "ready" },
        roleId,
      }),
    ).toEqual({
      href: `/chat?role=${roleId}`,
      kind: "start",
      lookupFailed: false,
    });
  });

  it("still offers a chat when the look for one failed, and says so", () => {
    expect(
      toSourcingChatLandingView({
        archived: false,
        locked: false,
        conversation: { status: "unavailable" },
        roleId,
      }),
    ).toEqual({
      href: `/chat?role=${roleId}`,
      kind: "start",
      lookupFailed: true,
    });
  });

  it("offers neither for an archived Role, whatever the look found", () => {
    for (const conversation of [
      { conversationId, status: "ready" },
      { conversationId: null, status: "ready" },
      { status: "unavailable" },
    ] as const)
      expect(
        toSourcingChatLandingView({
          archived: true,
          conversation,
          locked: false,
          roleId,
        }),
      ).toEqual({ kind: "archived" });
  });

  it("offers neither for a locked Role, whatever the look found", () => {
    for (const conversation of [
      { conversationId, status: "ready" },
      { conversationId: null, status: "ready" },
      { status: "unavailable" },
    ] as const)
      expect(
        toSourcingChatLandingView({
          archived: false,
          conversation,
          locked: true,
          roleId,
        }),
      ).toEqual({ kind: "locked" });
  });

  it("says archived before locked", () => {
    expect(
      toSourcingChatLandingView({
        archived: true,
        conversation: { conversationId, status: "ready" },
        locked: true,
        roleId,
      }),
    ).toEqual({ kind: "archived" });
  });

  it("encodes what it puts in an address", () => {
    expect(
      toSourcingChatLandingView({
        archived: false,
        locked: false,
        conversation: { conversationId: "a/b", status: "ready" },
        roleId,
      }),
    ).toEqual({ href: "/chat/a%2Fb", kind: "continue" });
  });
});
