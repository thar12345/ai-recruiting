import { describe, expect, it } from "vitest";

import type { ChatWaitingData } from "./chat-waiting-data";
import { toWaitingView } from "./chat-waiting-view-model";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const pack = (n: number, overrides = {}) => ({
  companyName: `Company ${n}`,
  conversationId: id(n),
  conversationTitle: null,
  matchCount: n,
  roleId: id(80 + n),
  roleTitle: `Role ${n}`,
  runNumber: n,
  settledAt: new Date("2026-11-13T10:00:00.000Z"),
  watchId: id(200 + n),
  ...overrides,
});

const nothing: ChatWaitingData = {
  packs: { items: [], status: "ready" },
  tasks: { status: "closed" },
  triage: { status: "closed" },
};

describe("toWaitingView", () => {
  it("is empty and complete when every group is empty or closed", () => {
    expect(toWaitingView(nothing)).toEqual({ items: [], unavailable: false });
    expect(
      toWaitingView({
        packs: { items: [], status: "ready" },
        tasks: { count: 0, status: "ready" },
        triage: { count: 0, status: "ready" },
      }),
    ).toEqual({ items: [], unavailable: false });
  });

  it("lists the finished packs first, each opening its chat", () => {
    const view = toWaitingView({
      ...nothing,
      packs: {
        items: [pack(1), pack(2, { matchCount: null })],
        status: "ready",
      },
      tasks: { count: 2, status: "ready" },
      triage: { count: 4, status: "ready" },
    });
    expect(view.items).toEqual([
      {
        companyName: "Company 1",
        count: 1,
        href: `/chat/${id(1)}`,
        key: `pack-${id(201)}`,
        kind: "pack",
        roleTitle: "Role 1",
        runNumber: 1,
      },
      {
        companyName: "Company 2",
        count: null,
        href: `/chat/${id(2)}`,
        key: `pack-${id(202)}`,
        kind: "pack",
        roleTitle: "Role 2",
        runNumber: 2,
      },
      { count: 4, href: "/triage", key: "triage", kind: "triage" },
      { count: 2, href: "/tasks", key: "tasks", kind: "tasks" },
    ]);
    expect(view.unavailable).toBe(false);
  });

  it("keys a pack on its watch, so two runs numbered alike stay apart", () => {
    const view = toWaitingView({
      ...nothing,
      packs: {
        items: [
          pack(1, { runNumber: 1, watchId: id(301) }),
          pack(2, { runNumber: 1, watchId: id(302) }),
          pack(1, { runNumber: 2, watchId: id(303) }),
        ],
        status: "ready",
      },
    });
    expect(view.items.map((item) => item.key)).toEqual([
      `pack-${id(301)}`,
      `pack-${id(302)}`,
      `pack-${id(303)}`,
    ]);
  });

  it("gives no triage item while the gate is closed, whatever else is waiting", () => {
    const view = toWaitingView({
      packs: { items: [pack(1)], status: "ready" },
      tasks: { count: 3, status: "ready" },
      triage: { status: "closed" },
    });
    expect(view.items.map((item) => item.kind)).toEqual(["pack", "tasks"]);
  });

  it("gives no tasks item while its gate is closed", () => {
    const view = toWaitingView({
      packs: { items: [], status: "ready" },
      tasks: { status: "closed" },
      triage: { count: 3, status: "ready" },
    });
    expect(view.items.map((item) => item.kind)).toEqual(["triage"]);
  });

  it("marks the list incomplete when a group could not be read, and still lists the rest", () => {
    const view = toWaitingView({
      packs: { status: "unavailable" },
      tasks: { count: 2, status: "ready" },
      triage: { status: "unavailable" },
    });
    expect(view.items.map((item) => item.kind)).toEqual(["tasks"]);
    expect(view.unavailable).toBe(true);
  });

  it("is incomplete, not empty, when the only open group failed", () => {
    expect(
      toWaitingView({
        packs: { status: "unavailable" },
        tasks: { status: "closed" },
        triage: { status: "closed" },
      }),
    ).toEqual({ items: [], unavailable: true });
  });
});
