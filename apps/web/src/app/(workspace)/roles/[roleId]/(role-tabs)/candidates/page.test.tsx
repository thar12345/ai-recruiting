// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const roleId = "10000000-0000-4000-8000-000000000001";
const candidacyId = "20000000-0000-4000-8000-000000000002";
const mocks = vi.hoisted(() => ({
  loadCandidateStagesData: vi.fn(),
  loadRoleCandidatesData: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NOT_FOUND");
  }),
  readCurrentMemberChatPilot: vi.fn(),
  requireMember: vi.fn(async () => undefined),
}));

vi.mock("@/features/chat/chat-pilot.server", () => ({
  readCurrentMemberChatPilot: mocks.readCurrentMemberChatPilot,
}));
vi.mock("@/features/roles/candidate-stages-data", () => ({
  loadCandidateStagesData: mocks.loadCandidateStagesData,
}));
vi.mock("@/features/roles/role-candidates-data", () => ({
  loadRoleCandidatesData: mocks.loadRoleCandidatesData,
}));
vi.mock("@/features/roles/components/candidates-screen", () => ({
  CandidatesScreen: () => null,
  CandidatesTableSkeleton: () => null,
}));
vi.mock("@/features/roles/components/candidates-table", () => ({
  CandidatesTable: () => null,
}));
vi.mock("@/features/roles/components/candidate-stages-section", () => ({
  CandidateStagesSection: () => null,
  CandidateStagesSkeleton: () => null,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));

import RoleCandidatesPage from "./page";

async function render(searchParams: Record<string, string | string[]>) {
  return RoleCandidatesPage({
    params: Promise.resolve({ roleId }),
    searchParams: Promise.resolve(searchParams),
  } as never) as Promise<{
    props: {
      stagesSection: { props: { children: { props: { roleId: string } } } };
      table: {
        props: {
          children: {
            props: Record<string, unknown>;
            type: (props: Record<string, unknown>) => Promise<unknown>;
          };
        };
      };
    };
  }>;
}

describe("Role Candidates route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readCurrentMemberChatPilot.mockResolvedValue("not_enrolled");
    mocks.loadRoleCandidatesData.mockResolvedValue({
      status: "ready",
      view: {},
    });
    mocks.loadCandidateStagesData.mockResolvedValue({ status: "unavailable" });
  });

  it("reads the filter and page from the address", async () => {
    const result = await render({
      candidatesPage: "3",
      state: "cpl_approved",
    });

    expect(result.props.table.props.children.props).toEqual({
      candidacyId: null,
      page: 3,
      roleId,
      state: "cpl_approved",
    });
  });

  it("passes the candidate the address names to the table", async () => {
    const result = await render({ candidate: candidacyId.toUpperCase() });

    expect(result.props.table.props.children.props).toEqual({
      candidacyId,
      page: 1,
      roleId,
      state: null,
    });
  });

  it.each([
    { candidate: "not-an-id" },
    { candidate: "" },
    { candidate: [candidacyId, candidacyId] },
  ])("opens no candidate for %j", async (query) => {
    const result = await render(query);

    expect(result.props.table.props.children.props).toMatchObject({
      candidacyId: null,
    });
  });

  it("opens the table with the candidate the address names, whichever page it is on", async () => {
    const result = await render({ candidate: candidacyId });
    const section = result.props.table.props.children;

    await expect(section.type(section.props)).resolves.toMatchObject({
      props: { initialCandidacyId: candidacyId, roleId },
    });
  });

  it.each([
    { candidatesPage: "0", state: "paused" },
    { candidatesPage: ["2"], state: ["surfaced"] },
    {},
  ])("falls back to the first page and no filter for %j", async (query) => {
    const result = await render(query);

    expect(result.props.table.props.children.props).toEqual({
      candidacyId: null,
      page: 1,
      roleId,
      state: null,
    });
  });

  it("reads the table for the Role, the filter and the page", async () => {
    const result = await render({ candidatesPage: "2", state: "replied" });
    const section = result.props.table.props.children;

    await section.type(section.props);

    expect(mocks.loadRoleCandidatesData).toHaveBeenCalledExactlyOnceWith(
      roleId,
      "replied",
      2,
    );
  });

  it("links the chat that found a candidate only for a Member who is not in the chat", async () => {
    for (const [pilot, linked] of [
      ["not_enrolled", true],
      ["enrolled", false],
      ["unavailable", false],
    ] as const) {
      mocks.readCurrentMemberChatPilot.mockResolvedValueOnce(pilot);
      const result = await render({});
      const section = result.props.table.props.children;

      await expect(section.type(section.props)).resolves.toMatchObject({
        props: { linkFoundBy: linked },
      });
    }
  });

  it("answers not found when the pipeline read does", async () => {
    mocks.loadRoleCandidatesData.mockResolvedValueOnce({
      status: "not_found",
    });
    const result = await render({});
    const section = result.props.table.props.children;

    await expect(section.type(section.props)).rejects.toThrow("NOT_FOUND");
  });

  it("renders the unavailable table instead of failing the route", async () => {
    mocks.loadRoleCandidatesData.mockResolvedValueOnce({
      status: "unavailable",
    });
    const result = await render({});
    const section = result.props.table.props.children;

    await expect(section.type(section.props)).resolves.toMatchObject({
      props: { data: { status: "unavailable" }, roleId },
    });
  });

  it("answers not found for a Role id that is not an id", async () => {
    await expect(
      RoleCandidatesPage({
        params: Promise.resolve({ roleId: "not-a-uuid" }),
        searchParams: Promise.resolve({}),
      } as never),
    ).rejects.toThrow("NOT_FOUND");
    expect(mocks.loadRoleCandidatesData).not.toHaveBeenCalled();
  });
});
