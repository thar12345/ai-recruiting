// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleCandidateDetail: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { roleCandidateHistoryActorKinds } from "@provena/application";

import { candidateDetailResponseSchema } from "@/features/roles/candidate-detail-contract";

import { GET, runtime } from "./route";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { authUserId: id(2), id: id(1) };
const roleId = id(3);
const candidacyId = id(4);
const evidence = {
  invalidWithinLimitCount: 0,
  omittedByLimitCount: 0,
  receivedCount: 1,
};
const profile = {
  collectionEvidence: {
    currentEmployment: evidence,
    pastEmployment: evidence,
    schools: evidence,
  },
  currentCompanyName: "Ramp",
  currentEmployment: [
    {
      employerDomain: "ramp.com",
      employerName: "Ramp",
      endDate: null,
      startDate: { precision: "month" as const, value: "2025-10" },
      title: "Founding AE",
    },
  ],
  currentTitle: "Founding AE",
  fullName: "River Bista",
  headline: "Senior SDR",
  linkedinUrl: "https://www.linkedin.com/in/river-bista",
  location: "New York, New York, United States",
  pastEmployment: [],
  photoUrl: "https://images.example.test/river.jpg",
  richerDetailsSaved: true,
  schools: [],
};
const detail = {
  candidacyId,
  currentCompanyName: "Ramp",
  currentState: "cpl_approved",
  currentTitle: "Founding AE",
  foundBy: {
    source: "crust_search",
    threadId: "22222222-2222-4222-8222-222222222222",
    threadNumber: 2,
    title: "SDRs from competitors",
  },
  fullName: "River Bista",
  headline: "Senior SDR",
  history: [
    {
      actorDisplayName: null,
      actorKind: "system",
      fromState: null,
      occurredAt: new Date("2026-09-01T10:00:00Z"),
      sequenceNumber: 1,
      toState: "surfaced",
    },
    {
      actorDisplayName: "Detail Member",
      actorKind: "member",
      fromState: "surfaced",
      occurredAt: new Date("2026-09-01T11:00:00Z"),
      sequenceNumber: 2,
      toState: "cpl_approved",
    },
  ],
  linkedinOnly: false,
  origin: "sourcing",
  profile: { profile, schemaVersion: 4, status: "loaded" },
  score: "87.5000",
  stateSince: new Date("2026-09-01T11:00:00Z"),
  tier: 1,
} as const;
const loaded = { detail, outcome: "loaded" } as const;
const query = `?candidacy=${candidacyId}`;

function get(search = query, params: { roleId: string } = { roleId }) {
  return GET(new Request(`http://localhost/detail${search}`), {
    params: Promise.resolve(params),
  });
}

describe("candidate detail route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    // The read goes through the real application function onto the database
    // handle, so the handle carries the port's method.
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadRoleCandidateDetail: mocks.loadRoleCandidateDetail,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadRoleCandidateDetail.mockResolvedValue(loaded);
  });

  it("runs on the Node.js runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("answers the candidate's detail as private JSON for the Member, Role and candidacy it names", async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    const body: unknown = await response.json();
    expect(candidateDetailResponseSchema.parse(body)).toEqual({
      ...detail,
      history: [
        {
          ...detail.history[0],
          occurredAt: "2026-09-01T10:00:00.000Z",
        },
        {
          ...detail.history[1],
          occurredAt: "2026-09-01T11:00:00.000Z",
        },
      ],
      stateSince: "2026-09-01T11:00:00.000Z",
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.loadRoleCandidateDetail).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      candidacyId,
      roleId,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers a candidacy no chat found with a null found-by", async () => {
    mocks.loadRoleCandidateDetail.mockResolvedValue({
      detail: { ...detail, foundBy: null },
      outcome: "loaded",
    });

    const response = await get();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ foundBy: null });
  });

  it.each(["sourcing", "autonomous_sourcing"] as const)(
    "answers the %s origin of the candidacy",
    async (origin) => {
      mocks.loadRoleCandidateDetail.mockResolvedValue({
        detail: { ...detail, origin },
        outcome: "loaded",
      });

      const response = await get();

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ origin });
    },
  );

  it("answers 503 for an origin this build does not know", async () => {
    mocks.loadRoleCandidateDetail.mockResolvedValue({
      detail: { ...detail, origin: "other" },
      outcome: "loaded",
    });

    const response = await get();

    expect(response.status).toBe(503);
  });

  it("answers a candidacy with no saved profile", async () => {
    mocks.loadRoleCandidateDetail.mockResolvedValue({
      detail: { ...detail, profile: null },
      outcome: "loaded",
    });

    const response = await get();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ profile: null });
  });

  it("answers a profile this build cannot read as such", async () => {
    mocks.loadRoleCandidateDetail.mockResolvedValue({
      detail: { ...detail, profile: { status: "unsupported_profile" } },
      outcome: "loaded",
    });

    const response = await get();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      profile: { status: "unsupported_profile" },
    });
  });

  it("never carries a state-change reason", async () => {
    const response = await get();

    expect(JSON.stringify(await response.json())).not.toContain("reason");
  });

  it("lets the guard's rejection stop everything before params, query and database", async () => {
    mocks.requireActiveMember.mockRejectedValue(
      new Error("synthetic auth redirect"),
    );

    await expect(get("?candidacy=bad", { roleId: "bad" })).rejects.toThrow(
      "synthetic auth redirect",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.loadRoleCandidateDetail).not.toHaveBeenCalled();
  });

  it("answers 404 for a Role that is not a UUID, without opening the database", async () => {
    const response = await get(query, { roleId: "nope" });

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["no query", ""],
    ["a candidacy that is not a UUID", "?candidacy=nope"],
    ["an empty candidacy", "?candidacy="],
    ["an unknown key", `${query}&run=${candidacyId}`],
    ["the wrong key", `?result=${candidacyId}`],
    ["a repeated candidacy", `${query}&candidacy=${roleId}`],
  ])(
    "answers 400 for %s, without opening the database",
    async (_name, search) => {
      const response = await get(search);

      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("answers 403 when the Member is not allowed", async () => {
    mocks.loadRoleCandidateDetail.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    const response = await get();

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers 400 when the door refuses the request as malformed", async () => {
    mocks.loadRoleCandidateDetail.mockResolvedValue({
      outcome: "invalid_request",
    });

    const response = await get();

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each(["role_not_found", "not_found"])(
    "answers 404 for %s, with no body",
    async (outcome) => {
      mocks.loadRoleCandidateDetail.mockResolvedValue({ outcome });

      const response = await get();

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.text()).toBe("");
    },
  );

  it("answers 503 when the read throws, and still closes the database", async () => {
    mocks.loadRoleCandidateDetail.mockRejectedValue(
      new Error("connection reset"),
    );

    const response = await get();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers 503 when the database cannot be opened", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("missing url");
    });

    const response = await get();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each([
    [
      "a photo that is not https",
      {
        profile: {
          profile: { ...profile, photoUrl: "http://images.example.test/a" },
          schemaVersion: 4,
          status: "loaded",
        },
      },
    ],
    ["a score that is not four decimals", { score: "87.5" }],
    ["an unknown state", { currentState: "paused" }],
    ["no history", { history: [] }],
  ])("answers 503 for a detail with %s", async (_name, change) => {
    mocks.loadRoleCandidateDetail.mockResolvedValue({
      detail: { ...detail, ...change },
      outcome: "loaded",
    });

    const response = await get();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("does not fail the answer when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close failed"));

    expect((await get()).status).toBe(200);
  });

  it("accepts every kind of actor the event store records", async () => {
    for (const actorKind of roleCandidateHistoryActorKinds) {
      mocks.loadRoleCandidateDetail.mockResolvedValue({
        detail: {
          ...detail,
          history: [
            detail.history[0],
            {
              ...detail.history[1],
              actorDisplayName: actorKind === "member" ? "Detail Member" : null,
              actorKind,
            },
          ],
        },
        outcome: "loaded",
      });

      expect((await get()).status).toBe(200);
    }
  });
});
