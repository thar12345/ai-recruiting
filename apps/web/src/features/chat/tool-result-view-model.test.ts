import { describe, expect, it } from "vitest";

import { toolRefusalCodes, toolResultKinds } from "@provena/contracts";

import englishMessages from "../../../messages/en.json";

import {
  chatFixtureIds as ids,
  companyDetailBareFixture,
  companyDetailFixture,
  companyListEmptyFixture,
  companyListFixture,
  conflictFixture,
  conversationFocusClearedFixture,
  conversationFocusCompanyFixture,
  conversationFocusFixture,
  conversationTitleFixture,
  conversationTitleKeptFixture,
  type DatalessState,
  memberIdentityFixture,
  memberIdentityUnnamedFixture,
  okCall,
  proposedCall,
  sourcingRunProposalFixture,
  roleDetailCompleteFixture,
  roleDetailIncompleteFixture,
  roleListCompanyFixture,
  roleListDashboardFixture,
  roleListEmptyFixture,
  stateCall,
} from "./chat-fixtures";
import {
  companyHref,
  conflictMessageKey,
  parseToolCallPart,
  refusalMessageKey,
  roleHref,
  toToolCallView,
  toolResultViews,
} from "./tool-result-view-model";

const chat = englishMessages.Product.Chat;

function keyExists(key: string): boolean {
  let node: unknown = chat;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null || !(part in node)) {
      return false;
    }
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string";
}

describe("tool result view registry", () => {
  it("covers every result kind, with a loading shape for each", () => {
    expect(Object.keys(toolResultViews).toSorted()).toEqual(
      [...toolResultKinds].toSorted(),
    );
    for (const kind of toolResultKinds) {
      expect(["card", "line", "list"]).toContain(toolResultViews[kind].shape);
    }
  });
});

describe("member identity", () => {
  it("keeps the display name and drops the ids", () => {
    const view = toToolCallView(
      okCall("member_identity", memberIdentityFixture),
    );

    expect(view).toEqual({
      kind: "member_identity",
      view: { model: { displayName: "Synthetic Owner" }, state: "ready" },
    });
    expect(JSON.stringify(view)).not.toContain(ids.member);
  });

  it("keeps a missing name as null", () => {
    expect(
      toToolCallView(okCall("member_identity", memberIdentityUnnamedFixture)),
    ).toMatchObject({ view: { model: { displayName: null } } });
  });
});

describe("conversation results", () => {
  it("keeps the focus names and drops the ids", () => {
    const view = toToolCallView(
      okCall("conversation_focus", conversationFocusFixture),
    );

    expect(view).toEqual({
      kind: "conversation_focus",
      view: {
        model: { company: "Northwind Synthetic", role: "Staff Engineer" },
        state: "ready",
      },
    });
    expect(JSON.stringify(view)).not.toContain(ids.companyA);
    expect(JSON.stringify(view)).not.toContain(ids.roleA1);
  });

  it("keeps a Company-only focus and a cleared focus as nulls", () => {
    expect(
      toToolCallView(
        okCall("conversation_focus", conversationFocusCompanyFixture),
      ),
    ).toMatchObject({
      view: { model: { company: "Northwind Synthetic", role: null } },
    });
    expect(
      toToolCallView(
        okCall("conversation_focus", conversationFocusClearedFixture),
      ),
    ).toMatchObject({ view: { model: { company: null, role: null } } });
  });

  it("keeps whether a rename applied and drops the title", () => {
    for (const [fixture, applied] of [
      [conversationTitleFixture, true],
      [conversationTitleKeptFixture, false],
    ] as const) {
      const view = toToolCallView(okCall("conversation_title", fixture));
      expect(view).toEqual({
        kind: "conversation_title",
        view: { model: { applied }, state: "ready" },
      });
      expect(JSON.stringify(view)).not.toContain(fixture.title);
    }
  });

  it("parses streamed focus and title results and refuses a stale shape", () => {
    const ok = (data: unknown) => ({ data, replayed: false, status: "ok" });
    expect(
      parseToolCallPart({
        kind: "conversation_focus",
        state: ok(conversationFocusFixture),
        toolCallId: "call",
      }),
    ).toMatchObject({ call: { kind: "conversation_focus" }, type: "tool" });
    expect(
      parseToolCallPart({
        kind: "conversation_title",
        state: ok(conversationTitleFixture),
        toolCallId: "call",
      }),
    ).toMatchObject({ call: { kind: "conversation_title" }, type: "tool" });
    expect(
      parseToolCallPart({
        kind: "conversation_title",
        state: ok({ title: "No flag" }),
        toolCallId: "call",
      }),
    ).toEqual({ type: "unsupported" });
  });
});

describe("company results", () => {
  it("maps a list to links and avatar props", () => {
    const view = toToolCallView(okCall("company_list", companyListFixture));

    expect(view).toMatchObject({
      kind: "company_list",
      view: {
        model: {
          companies: [
            {
              avatar: {
                companyId: ids.companyA,
                logoVersion: null,
                name: "Northwind Synthetic",
                primaryDomain: "northwind.example.test",
              },
              domain: "northwind.example.test",
              href: "/companies/northwind-synthetic",
              name: "Northwind Synthetic",
            },
            { avatar: { logoVersion: "3" }, domain: null },
          ],
        },
        state: "ready",
      },
    });
  });

  it("is empty when no Company matched", () => {
    expect(
      toToolCallView(okCall("company_list", companyListEmptyFixture)),
    ).toEqual({
      kind: "company_list",
      view: { messageKey: "toolResult.empty.companyList", state: "empty" },
    });
  });

  it("maps a detail with its Role counts and no domain", () => {
    expect(
      toToolCallView(okCall("company_detail", companyDetailFixture)),
    ).toMatchObject({
      view: {
        model: {
          href: "/companies/northwind-synthetic",
          roleCounts: { active: 2, archived: 1, draft: 1 },
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(okCall("company_detail", companyDetailBareFixture)),
    ).toMatchObject({
      view: {
        model: { domain: null, roleCounts: { active: 0 } },
        state: "ready",
      },
    });
  });

  it("encodes a slug as one path segment", () => {
    expect(companyHref("a b/c?d#e")).toBe("/companies/a%20b%2Fc%3Fd%23e");
    expect(roleHref("../x")).toBe("/roles/..%2Fx");
  });
});

describe("role results", () => {
  it("maps dashboard rows with health as booleans and numbers", () => {
    const view = toToolCallView(okCall("role_list", roleListDashboardFixture));

    expect(view).toMatchObject({
      kind: "role_list",
      view: {
        model: {
          company: null,
          counts: { active: 2, archived: 0, draft: 1 },
          filter: "active",
          rows: [
            {
              assignee: { name: "Synthetic Owner" },
              companyHref: "/companies/northwind-synthetic",
              companyName: "Northwind Synthetic",
              health: {
                approvedThisWeek: 1,
                behindTarget: true,
                pendingCount: 2,
                pendingSignal: "overdue",
                weeklyTarget: 5,
              },
              href: `/roles/${ids.roleA1}`,
              status: "active",
              title: "Staff Engineer",
            },
            {
              assignee: null,
              health: { behindTarget: false, pendingSignal: "none" },
              status: "paused",
            },
          ],
        },
        state: "ready",
      },
    });
  });

  it("maps Company rows without health or an assignee", () => {
    expect(
      toToolCallView(okCall("role_list", roleListCompanyFixture)),
    ).toMatchObject({
      view: {
        model: {
          company: {
            href: "/companies/northwind-synthetic",
            name: "Northwind Synthetic",
          },
          filter: "draft",
          rows: [{ assignee: null, health: null, status: "draft" }],
        },
        state: "ready",
      },
    });
  });

  it("keeps an assignee with no name as an assignee", () => {
    const withUnnamed = {
      ...roleListDashboardFixture,
      roles: [
        {
          ...roleListDashboardFixture.roles[0]!,
          assignee: { displayName: null, memberId: ids.member },
        },
      ],
    };

    expect(toToolCallView(okCall("role_list", withUnnamed))).toMatchObject({
      view: { model: { rows: [{ assignee: { name: null } }] } },
    });
  });

  it("is empty when the view has no Roles", () => {
    expect(toToolCallView(okCall("role_list", roleListEmptyFixture))).toEqual({
      kind: "role_list",
      view: { messageKey: "toolResult.empty.roleList", state: "empty" },
    });
  });

  it("maps setup to done and not done, and drops the contact details it never had", () => {
    expect(
      toToolCallView(okCall("role_detail", roleDetailCompleteFixture)),
    ).toEqual({
      kind: "role_detail",
      view: {
        model: {
          company: {
            href: "/companies/northwind-synthetic",
            name: "Northwind Synthetic",
          },
          href: `/roles/${ids.roleA1}`,
          roleId: ids.roleA1,
          setup: [
            { done: true, item: "jobDescription" },
            { done: true, item: "slackChannel" },
            { done: true, item: "scheduling" },
            { done: true, item: "hiringManager" },
          ],
          status: "active",
          title: "Staff Engineer",
          weeklyTarget: 5,
        },
        state: "ready",
      },
    });
    expect(
      toToolCallView(okCall("role_detail", roleDetailIncompleteFixture)),
    ).toMatchObject({
      view: {
        model: {
          setup: [
            { done: false, item: "jobDescription" },
            { done: true, item: "slackChannel" },
            { done: false, item: "scheduling" },
            { done: false, item: "hiringManager" },
          ],
          weeklyTarget: 3,
        },
      },
    });
  });
});

describe.each(toolResultKinds)("%s lifecycle", (kind) => {
  const call = (state: DatalessState) => stateCall(kind, state);

  it.each([
    [{ status: "running" }, "loading"],
    [{ status: "cancelled" }, "cancelled"],
    [{ status: "redacted" }, "redacted"],
  ] as const)("maps %j to %s", (state, expected) => {
    expect(toToolCallView(call(state)).view).toEqual({ state: expected });
  });

  it("maps a refusal to its code's message and never carries the reason", () => {
    const view = toToolCallView(
      call({
        code: "not_found",
        reason: "company_not_found_raw",
        status: "refused",
      }),
    );

    expect(view.view).toEqual({
      messageKey: "notices.refused.notFound",
      state: "refused",
    });
    expect(JSON.stringify(view)).not.toContain("company_not_found_raw");
  });

  it("maps a conflict to its resource type's message and never carries the id", () => {
    const view = toToolCallView(
      call({
        reason: "stale_version",
        resource: conflictFixture,
        status: "conflict",
      }),
    );

    expect(view.view).toEqual({
      messageKey: "notices.conflict.role",
      state: "conflict",
    });
    expect(JSON.stringify(view)).not.toContain(ids.roleA1);
  });

  it.each([true, false])("maps unavailable with retryable %s", (retryable) => {
    expect(
      toToolCallView(
        call({ reason: "provider_down", retryable, status: "unavailable" }),
      ).view,
    ).toEqual({ retryable, state: "unavailable" });
  });
});

describe("proposed results", () => {
  it("map their data like a ready result, as a proposal", () => {
    expect(
      toToolCallView(proposedCall("role_detail", roleDetailIncompleteFixture)),
    ).toMatchObject({
      kind: "role_detail",
      view: { model: { title: "Product Designer" }, state: "proposed" },
    });
  });

  it("carry the proposal the card reads its live state by", () => {
    expect(
      toToolCallView(
        proposedCall("sourcing_run_proposal", sourcingRunProposalFixture),
      ),
    ).toMatchObject({
      kind: "sourcing_run_proposal",
      view: {
        model: { costCapUsd: 2.5, roleTitle: "Staff Engineer" },
        proposalId: "00000000-0000-4000-8000-000000000e01",
        state: "proposed",
      },
    });
  });
});

describe("refusal and conflict copy", () => {
  it("has a catalogue message for every refusal code and no other", () => {
    expect(Object.keys(refusalMessageKey).toSorted()).toEqual(
      [...toolRefusalCodes].toSorted(),
    );
    for (const key of Object.values(refusalMessageKey)) {
      expect(keyExists(key)).toBe(true);
    }
  });

  it("names a Company, a Role, or says it generically", () => {
    expect(conflictMessageKey("company")).toBe("notices.conflict.company");
    expect(conflictMessageKey("role")).toBe("notices.conflict.role");
    for (const unknown of ["candidate", "", "Role", "__proto__"]) {
      expect(conflictMessageKey(unknown)).toBe("notices.conflict.generic");
    }
    for (const key of [
      "notices.conflict.company",
      "notices.conflict.role",
      "notices.conflict.generic",
    ]) {
      expect(keyExists(key)).toBe(true);
    }
  });
});

describe("parseToolCallPart", () => {
  const call = (kind: string, state: unknown) => ({
    kind,
    state,
    toolCallId: "call-1",
  });
  const unsupported = { type: "unsupported" };

  it("returns a typed call for a finished result of a known kind", () => {
    const state = {
      data: roleDetailCompleteFixture,
      replayed: false,
      status: "ok",
    };

    expect(parseToolCallPart(call("role_detail", state))).toEqual({
      call: { kind: "role_detail", state, toolCallId: "call-1" },
      type: "tool",
    });
  });

  it.each([
    { status: "running" },
    { status: "cancelled" },
    { status: "redacted" },
    { code: "not_found", reason: "company_not_found", status: "refused" },
    { reason: "database_down", retryable: false, status: "unavailable" },
    {
      reason: "stale_version",
      resource: { ...conflictFixture, resourceType: "something_new" },
      status: "conflict",
    },
  ])("accepts the %j state of any kind", (state) => {
    expect(parseToolCallPart(call("company_list", state))).toEqual({
      call: { kind: "company_list", state, toolCallId: "call-1" },
      type: "tool",
    });
  });

  it("words a conflict on a resource type it does not know generically", () => {
    const part = parseToolCallPart(
      call("role_detail", {
        reason: "stale_version",
        resource: { ...conflictFixture, resourceType: "something_new" },
        status: "conflict",
      }),
    );

    expect(part.type).toBe("tool");
    if (part.type !== "tool") return;
    expect(toToolCallView(part.call).view).toEqual({
      messageKey: "notices.conflict.generic",
      state: "conflict",
    });
  });

  it("is unsupported for an unknown kind", () => {
    expect(
      parseToolCallPart(call("candidate_pack", { status: "running" })),
    ).toEqual(unsupported);
    expect(parseToolCallPart(call("toString", { status: "running" }))).toEqual(
      unsupported,
    );
  });

  it("is unsupported for an unknown status", () => {
    for (const status of ["queued", "OK", "", "__proto__"]) {
      expect(parseToolCallPart(call("role_list", { status }))).toEqual(
        unsupported,
      );
    }
    expect(
      parseToolCallPart(
        call("role_list", {
          data: roleListEmptyFixture,
          replayed: false,
          status: "queued",
        }),
      ),
    ).toEqual(unsupported);
  });

  it("is unsupported for a refusal code it does not know", () => {
    expect(
      parseToolCallPart(
        call("role_list", { code: "teapot", reason: "x", status: "refused" }),
      ),
    ).toEqual(unsupported);
  });

  it("is unsupported for data its schema refuses", () => {
    for (const data of [
      { companies: "none" },
      { ...companyListFixture, extra: 1 },
      null,
    ]) {
      expect(
        parseToolCallPart(
          call("company_list", { data, replayed: false, status: "ok" }),
        ),
      ).toEqual(unsupported);
    }
  });

  it("is unsupported for a state that is not an object", () => {
    for (const state of [null, undefined, "ok", 7, []]) {
      expect(parseToolCallPart(call("company_list", state))).toEqual(
        unsupported,
      );
    }
  });
});
