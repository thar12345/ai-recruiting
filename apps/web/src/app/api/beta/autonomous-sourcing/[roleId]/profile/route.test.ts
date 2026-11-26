// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingResultProfile: vi.fn(),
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

import { sourcingProfileResponseSchema } from "@/features/roles/sourcing-profile-contract";

import { GET, runtime } from "./route";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { authUserId: id(2), id: id(1) };
const roleId = id(3);
const resultId = id(5);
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
const loaded = {
  outcome: "loaded",
  profile,
  profileSchemaVersion: 5,
} as const;
const query = `?result=${resultId}`;

function get(search = query, params: { roleId: string } = { roleId }) {
  return GET(new Request(`http://localhost/profile${search}`), {
    params: Promise.resolve(params),
  });
}

describe("autonomous sourcing result profile route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    // The read goes through the real application function onto the database
    // handle, so the handle carries the port's method.
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadAutonomousSourcingResultProfile:
        mocks.loadAutonomousSourcingResultProfile,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadAutonomousSourcingResultProfile.mockResolvedValue(loaded);
  });

  it("runs on the Node.js runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("answers the saved profile as private JSON for the Member, Role and result it names", async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    const body: unknown = await response.json();
    expect(sourcingProfileResponseSchema.parse(body)).toEqual({
      profile,
      schemaVersion: 5,
      status: "loaded",
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(
      mocks.loadAutonomousSourcingResultProfile,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
      resultId,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers an unsupported profile as such", async () => {
    mocks.loadAutonomousSourcingResultProfile.mockResolvedValue({
      outcome: "unsupported_profile",
    });

    const response = await get();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "unsupported_profile",
    });
  });

  it("lets the guard's rejection stop everything before params, query and database", async () => {
    mocks.requireActiveMember.mockRejectedValue(
      new Error("synthetic auth redirect"),
    );

    await expect(get("?result=bad", { roleId: "bad" })).rejects.toThrow(
      "synthetic auth redirect",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.loadAutonomousSourcingResultProfile).not.toHaveBeenCalled();
  });

  it("answers 404 for a Role that is not a UUID, without opening the database", async () => {
    const response = await get(query, { roleId: "nope" });

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["no query", ""],
    ["a result that is not a UUID", "?result=nope"],
    ["an empty result", "?result="],
    ["an unknown key", `${query}&run=${resultId}`],
    ["a repeated result", `${query}&result=${roleId}`],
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
    mocks.loadAutonomousSourcingResultProfile.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    const response = await get();

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["not_found", "suppressed", "profile_redacted"])(
    "answers 404 for %s, and nothing about why",
    async (outcome) => {
      mocks.loadAutonomousSourcingResultProfile.mockResolvedValue({ outcome });

      const response = await get();

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.text()).toBe("");
    },
  );

  it("answers 503 when the read throws, and still closes the database", async () => {
    mocks.loadAutonomousSourcingResultProfile.mockRejectedValue(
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
      throw new Error("no url");
    });

    const response = await get();

    expect(response.status).toBe(503);
  });

  it("answers 503 for a profile outside the contract", async () => {
    mocks.loadAutonomousSourcingResultProfile.mockResolvedValue({
      ...loaded,
      profile: { ...profile, photoUrl: "http://images.example.test/river.jpg" },
    });

    const response = await get();

    expect(response.status).toBe(503);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("does not fail the response when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close failed"));

    const response = await get();

    expect(response.status).toBe(200);
  });
});
