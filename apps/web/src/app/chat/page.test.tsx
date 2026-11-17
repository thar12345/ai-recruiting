// @vitest-environment node

import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadChatFocusOptions: vi.fn(),
  loadChatWaitingData: vi.fn(),
  requireChatPilot: vi.fn(),
  requireMember: vi.fn(),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock("@/components/document-title", () => ({ DocumentTitle: () => null }));
vi.mock("@/features/chat/chat-focus-options-data", () => ({
  loadChatFocusOptions: mocks.loadChatFocusOptions,
}));
vi.mock("@/features/chat/chat-pilot.server", () => ({
  requireChatPilot: mocks.requireChatPilot,
}));
vi.mock("@/features/chat/chat-waiting-data", () => ({
  loadChatWaitingData: mocks.loadChatWaitingData,
}));
vi.mock("@/features/chat/chat-waiting-view-model", () => ({
  toWaitingView: () => ({ items: [], unavailable: false }),
}));
vi.mock("@/features/chat/components/chat-home", () => ({
  ChatHome: () => null,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));

import ChatHomePage from "./page";

const companyId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000301";
const archivedRoleId = "00000000-0000-4000-8000-000000000302";
const ready = {
  options: {
    companies: [{ companyId, name: "Acme" }],
    roles: [
      {
        companyId,
        companyName: "Acme",
        roleId,
        status: "active",
        title: "Founding Engineer",
      },
    ],
  },
  status: "ready",
};

type HomeProps = {
  initialFocus: { companyId: string | null; roleId: string | null };
  options: { companies: { companyId: string }[] } | null;
  key: string | null;
};

async function render(searchParams: Record<string, string | string[]>) {
  const result = (await ChatHomePage({
    params: Promise.resolve({}),
    searchParams: Promise.resolve(searchParams),
  } as never)) as ReactElement<{ children: ReactElement<HomeProps>[] }>;
  const home = result.props.children[1] as ReactElement<HomeProps> & {
    key: string | null;
  };
  return { key: home.key, props: home.props };
}

describe("the chat home page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.loadChatFocusOptions.mockResolvedValue(ready);
    mocks.loadChatWaitingData.mockResolvedValue({});
  });

  it("checks the Member and the pilot before reading anything", async () => {
    await render({});
    expect(mocks.requireMember).toHaveBeenCalledOnce();
    expect(mocks.requireChatPilot).toHaveBeenCalledOnce();
  });

  it("starts on no focus without a role parameter", async () => {
    const { props } = await render({});
    expect(props.initialFocus).toEqual({ companyId: null, roleId: null });
  });

  it("preselects the Company and Role named by ?role= when it is a focus option", async () => {
    const { key, props } = await render({ role: roleId });
    expect(props.initialFocus).toEqual({ companyId, roleId });
    expect(key).toBe(roleId);
  });

  it("adds the Role's Company to the pickers when the Company list does not hold it", async () => {
    mocks.loadChatFocusOptions.mockResolvedValue({
      ...ready,
      options: { ...ready.options, companies: [] },
    });
    const { props } = await render({ role: roleId });
    expect(props.initialFocus).toEqual({ companyId, roleId });
    expect(props.options?.companies).toEqual([{ companyId, name: "Acme" }]);
  });

  it("leaves the Company list as it is when it already holds the Company", async () => {
    const { props } = await render({ role: roleId });
    expect(props.options?.companies).toEqual([{ companyId, name: "Acme" }]);
  });

  it("ignores a Role that is not among the focus options", async () => {
    const { key, props } = await render({ role: archivedRoleId });
    expect(props.initialFocus).toEqual({ companyId: null, roleId: null });
    expect(key).toBe("no-role");
  });

  it.each(["not-a-uuid", "", ["a", "b"]])(
    "ignores a malformed role parameter %j",
    async (value) => {
      const { props } = await render({ role: value });
      expect(props.initialFocus).toEqual({ companyId: null, roleId: null });
    },
  );

  it("ignores the parameter when the focus options could not be read", async () => {
    mocks.loadChatFocusOptions.mockResolvedValue({ status: "unavailable" });
    const { props } = await render({ role: roleId });
    expect(props.initialFocus).toEqual({ companyId: null, roleId: null });
  });
});
