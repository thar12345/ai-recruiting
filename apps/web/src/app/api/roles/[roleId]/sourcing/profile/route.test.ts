// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingCardProfiles: vi.fn(),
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
const runId = id(4);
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
  schools: [
    {
      degree: "BA",
      degreeTruncated: false,
      description: null,
      descriptionTruncated: false,
      endDate: { precision: "year" as const, value: "2021" },
      location: "New York",
      locationTruncated: false,
      name: "Baruch College",
      startDate: null,
    },
  ],
};
const loaded = {
  outcome: "loaded",
  rows: [
    {
      location: profile.location,
      photoUrl: profile.photoUrl,
      profile: { profile, schemaVersion: 4, status: "loaded" },
      resultId,
    },
  ],
} as const;
const query = `?run=${runId}&result=${resultId}`;

function get(search = query, params: { roleId: string } = { roleId }) {
  return GET(new Request(`http://localhost/profile${search}`), {
    params: Promise.resolve(params),
  });
}

describe("sourcing profile route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    // The read goes through the real application function onto the database
    // handle, so the handle carries the port's method.
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadSourcingCardProfiles: mocks.loadSourcingCardProfiles,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadSourcingCardProfiles.mockResolvedValue(loaded);
  });

  it("runs on the Node.js runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("answers the saved profile as private JSON for the Member, run and candidate it names", async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    const body: unknown = await response.json();
    expect(sourcingProfileResponseSchema.parse(body)).toEqual({
      profile,
      schemaVersion: 4,
      status: "loaded",
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.loadSourcingCardProfiles).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      includeProfile: true,
      resultIds: [resultId],
      roleId,
      runId,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers an unsupported profile as such", async () => {
    mocks.loadSourcingCardProfiles.mockResolvedValue({
      ...loaded,
      rows: [
        {
          location: null,
          photoUrl: null,
          profile: { status: "unsupported_profile" },
          resultId,
        },
      ],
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

    await expect(get("?run=bad", { roleId: "bad" })).rejects.toThrow(
      "synthetic auth redirect",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.loadSourcingCardProfiles).not.toHaveBeenCalled();
  });

  it("answers 404 for a Role that is not a UUID, without opening the database", async () => {
    const response = await get(query, { roleId: "nope" });

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["no query", ""],
    ["no candidate", `?run=${runId}`],
    ["no run", `?result=${resultId}`],
    ["a run that is not a UUID", `?run=nope&result=${resultId}`],
    ["a candidate that is not a UUID", `?run=${runId}&result=nope`],
    ["an empty candidate", `?run=${runId}&result=`],
    ["an unknown key", `${query}&thread=${runId}`],
    ["a repeated run", `${query}&run=${resultId}`],
    ["a repeated candidate", `${query}&result=${runId}`],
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
    mocks.loadSourcingCardProfiles.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    const response = await get();

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers 400 when the door refuses the request as malformed", async () => {
    mocks.loadSourcingCardProfiles.mockResolvedValue({
      outcome: "invalid_request",
    });

    const response = await get();

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it.each(["role_not_found", "run_not_found"])(
    "answers 404 for %s",
    async (outcome) => {
      mocks.loadSourcingCardProfiles.mockResolvedValue({ outcome });

      const response = await get();

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    },
  );

  it.each([
    ["no rows", { ...loaded, rows: [] }],
    [
      "only another candidate's row",
      { ...loaded, rows: [{ ...loaded.rows[0], resultId: id(9) }] },
    ],
    [
      "a row that carries no profile",
      {
        ...loaded,
        rows: [{ location: null, photoUrl: null, profile: null, resultId }],
      },
    ],
  ])("answers 404 for %s", async (_name, outcome) => {
    mocks.loadSourcingCardProfiles.mockResolvedValue(outcome);

    const response = await get();

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
  });

  it("answers 503 when the read throws, and still closes the database", async () => {
    mocks.loadSourcingCardProfiles.mockRejectedValue(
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
    ["a photo that is not https", { photoUrl: "http://images.example.test/a" }],
    [
      "an employer domain that is not a bare hostname",
      {
        currentEmployment: [
          {
            ...profile.currentEmployment[0],
            employerDomain: "http://ramp.com",
          },
        ],
      },
    ],
  ])("answers 503 for a profile with %s", async (_name, change) => {
    mocks.loadSourcingCardProfiles.mockResolvedValue({
      ...loaded,
      rows: [
        {
          location: null,
          photoUrl: null,
          profile: {
            profile: { ...profile, ...change },
            schemaVersion: 4,
            status: "loaded",
          },
          resultId,
        },
      ],
    });

    const response = await get();

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("does not fail the answer when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close failed"));

    expect((await get()).status).toBe(200);
  });
});
