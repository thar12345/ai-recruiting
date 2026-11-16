// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleBrainDiffWorkspace: vi.fn(),
  loadRoleBrainWorkspace: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  loadRoleBrainDiffWorkspace: mocks.loadRoleBrainDiffWorkspace,
  loadRoleBrainWorkspace: mocks.loadRoleBrainWorkspace,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { syntheticPersonalDataValues } from "@provena/testkit";

import { roleBrainStatusResponseSchema } from "@/features/chat/role-brain-status-contract";

import { GET, runtime } from "./route";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { authUserId: id(2), id: id(1) };
const roleId = id(3);
const transcriptId = id(4);

const workspace = (overrides: Record<string, unknown> = {}) => ({
  ok: true,
  workspace: {
    companyId: id(5),
    currentVersion: {
      items: [
        { displayText: "Synthetic must-have", id: id(20) },
        { displayText: "Synthetic nice-to-have", id: id(21) },
      ],
      versionNumber: 3,
    },
    currentVersionId: id(6),
    generation: {
      createdAt: new Date("2026-11-16T12:00:00.000Z"),
      errorCode: null,
      jobId: id(7),
      status: "succeeded",
      transcriptId,
    },
    latestApprovedVersionId: null,
    lockVersion: 2,
    roleBrainId: id(8),
    roleId,
    transcripts: [{ lines: [{ text: "Manager: private transcript line" }] }],
    ...overrides,
  },
});

const diffWorkspace = (latestChangeSet: unknown = null) => ({
  ok: true,
  workspace: {
    brainLockVersion: 2,
    currentVersionId: id(6),
    currentVersionTranscriptId: transcriptId,
    latestChangeSet,
    recovery: { action: "none" },
    roleId,
  },
});

function get(params: { roleId: string } = { roleId }) {
  return GET(new Request("http://localhost/status"), {
    params: Promise.resolve(params),
  });
}

describe("Role Brain status route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadRoleBrainWorkspace.mockResolvedValue(workspace());
    mocks.loadRoleBrainDiffWorkspace.mockResolvedValue(diffWorkspace());
  });

  it("runs on the Node.js runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("answers the extraction's standing as private JSON for the Member and Role it names", async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    const body: unknown = await response.json();
    expect(roleBrainStatusResponseSchema.parse(body)).toEqual({
      approval: "not_approved",
      currentVersionNumber: 3,
      diff: null,
      generation: {
        errorCode: null,
        jobId: id(7),
        status: "succeeded",
        transcriptId,
      },
      itemCount: 2,
    });
    const query = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    };
    expect(mocks.loadRoleBrainWorkspace).toHaveBeenCalledWith(
      expect.anything(),
      query,
    );
    expect(mocks.loadRoleBrainDiffWorkspace).toHaveBeenCalledWith(
      expect.anything(),
      query,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("carries tokens and counts only: no transcript line, Role Brain text or message", async () => {
    mocks.loadRoleBrainDiffWorkspace.mockResolvedValue(
      diffWorkspace({
        changeSetId: id(9),
        errorCode: null,
        proposals: [
          {
            beforeDisplayText: "Private before text",
            evidence: [{ text: "Private evidence" }],
            proposedDisplayText: "Private after text",
          },
        ],
        status: "reviewable",
        transcriptId,
      }),
    );

    const text = await (await get()).text();

    for (const text_ of [
      "private transcript line",
      "Synthetic must-have",
      "Private before text",
      "Private evidence",
      "Private after text",
      ...syntheticPersonalDataValues,
    ]) {
      expect(text).not.toContain(text_);
    }
    expect(JSON.parse(text)).toMatchObject({
      diff: { proposalCount: 1, status: "reviewable" },
    });
  });

  it.each([
    [null, null, "none"],
    [id(6), null, "not_approved"],
    [id(6), id(6), "approved"],
    [id(6), id(10), "changed_since_approval"],
  ])(
    "reports approval for current %s and approved %s as %s",
    async (currentVersionId, latestApprovedVersionId, approval) => {
      mocks.loadRoleBrainWorkspace.mockResolvedValue(
        workspace({
          currentVersion: null,
          currentVersionId,
          generation: null,
          latestApprovedVersionId,
        }),
      );

      const body = (await (await get()).json()) as Record<string, unknown>;

      expect(body).toMatchObject({
        approval,
        currentVersionNumber: null,
        itemCount: 0,
      });
    },
  );

  it("reports a stored error code that is not a token as no code", async () => {
    mocks.loadRoleBrainWorkspace.mockResolvedValue(
      workspace({
        generation: {
          errorCode: "Provider said: secret@example.test",
          jobId: id(7),
          status: "failed",
          transcriptId,
        },
      }),
    );

    await expect(
      get().then((response) => response.json()),
    ).resolves.toMatchObject({
      generation: { errorCode: null, status: "failed" },
    });
  });

  it("carries a worker failure's code", async () => {
    mocks.loadRoleBrainWorkspace.mockResolvedValue(
      workspace({
        generation: {
          errorCode: "provider_unavailable",
          jobId: id(7),
          status: "failed",
          transcriptId,
        },
      }),
    );

    await expect(
      get().then((response) => response.json()),
    ).resolves.toMatchObject({
      generation: { errorCode: "provider_unavailable", status: "failed" },
    });
  });

  it("refuses a malformed Role id before opening the database", async () => {
    const response = await get({ roleId: "not-an-id" });

    expect(response.status).toBe(404);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["the workspace read refuses the Member", "workspace", "forbidden", 403],
    ["the comparison read refuses the Member", "diff", "forbidden", 403],
    ["the workspace read finds no Role", "workspace", "not_found", 404],
    ["the comparison read finds no Role", "diff", "not_found", 404],
  ] as const)("answers %s with %s", async (_name, which, kind, status) => {
    const refused = {
      error: { code: `role_brain_${kind}`, kind },
      ok: false,
    };
    if (which === "workspace") {
      mocks.loadRoleBrainWorkspace.mockResolvedValue(refused);
    } else {
      mocks.loadRoleBrainDiffWorkspace.mockResolvedValue(refused);
    }

    const response = await get();

    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers 503 when a read throws, and closes the database", async () => {
    mocks.loadRoleBrainWorkspace.mockRejectedValue(new Error("down"));

    const response = await get();

    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers 503 when the database cannot be opened", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("down");
    });

    expect((await get()).status).toBe(503);
  });

  it("asks for the active Member before reading anything", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("redirect:/login"));

    await expect(get()).rejects.toThrow("redirect:/login");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
