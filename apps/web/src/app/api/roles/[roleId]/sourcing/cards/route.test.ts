// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  readRunRequirementLabels: vi.fn(),
  readSourcingCardsPage: vi.fn(),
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
vi.mock("@/features/roles/sourcing-chat-cards-data", async (original) => ({
  ...(await original<
    typeof import("@/features/roles/sourcing-chat-cards-data")
  >()),
  readRunRequirementLabels: mocks.readRunRequirementLabels,
  readSourcingCardsPage: mocks.readSourcingCardsPage,
}));

import {
  loaded,
  reviewRow,
  row as fixtureRow,
  run as fixtureRun,
} from "@/features/roles/components/sourcing/results-test-fixtures";
import { sourcingCardsPageResponseSchema } from "@/features/roles/sourcing-cards-contract";

import { GET, runtime } from "./route";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { authUserId: id(2), id: id(1) };
const roleId = id(3);
const runId = id(4);
const threadId = id(5);
const query = `?run=${runId}&thread=${threadId}&band=match&page=2`;
const database = { close: mocks.close };

const read = {
  ok: true,
  pagination: {
    hasNext: true,
    hasPrevious: true,
    page: 2,
    pageSize: 25,
    rangeEnd: 50,
    rangeStart: 26,
    totalCount: 120,
    totalPages: 5,
  },
  review: {
    approvedCount: 0,
    readyCount: 0,
    rejectedCount: 0,
    rejectionReasons: {
      brain: [],
      brainVersionId: null,
      standardCatalogVersion: 1,
      standards: ["too_senior"],
    },
    roleActive: true,
    roleBrainApproved: true,
    runId,
    runSuperseded: false,
    undecidedCount: 120,
    unavailableCount: 0,
  },
  rows: [],
  run: { ...fixtureRun, kind: "checklist" },
} as const;

function get(search = query, params: { roleId: string } = { roleId }) {
  return GET(new Request(`http://localhost/cards${search}`), {
    params: Promise.resolve(params),
  });
}

describe("sourcing cards route", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue(database);
    mocks.close.mockResolvedValue(undefined);
    mocks.readSourcingCardsPage.mockResolvedValue(read);
    mocks.readRunRequirementLabels.mockResolvedValue({
      "req-1": "5+ years",
    });
  });

  it("runs on the Node.js runtime", () => {
    expect(runtime).toBe("nodejs");
  });

  it("answers the named page as private JSON for the Member, run and chat it names", async () => {
    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    const body: unknown = await response.json();
    expect(sourcingCardsPageResponseSchema.parse(body)).toEqual({
      band: "match",
      pagination: read.pagination,
      requirementLabels: null,
      review: read.review,
      rows: [],
      run: JSON.parse(JSON.stringify(read.run)),
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.readSourcingCardsPage).toHaveBeenCalledExactlyOnceWith(
      database,
      actor,
      { band: "match", page: 2, roleId, runId, strategyId: threadId },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers each row's photo and location, which the page reads without the saved profile", async () => {
    mocks.readSourcingCardsPage.mockResolvedValue({
      ...read,
      rows: [
        {
          ...fixtureRow,
          band: "match",
          location: "Lisbon, Portugal",
          photoUrl: "https://images.example.test/face.jpg",
          review: reviewRow(fixtureRow.resultId, { profile: null }),
        },
      ],
    });

    const body = sourcingCardsPageResponseSchema.parse(
      await (await get()).json(),
    );

    expect(body.rows[0]).toMatchObject({
      location: "Lisbon, Portugal",
      photoUrl: "https://images.example.test/face.jpg",
      review: { profile: null },
    });
  });

  describe("the requirement labels of the run's own version", () => {
    const withRows = {
      ...read,
      rows: [
        {
          ...fixtureRow,
          band: "match",
          review: reviewRow(fixtureRow.resultId, { profile: loaded() }),
        },
      ],
    };
    const labelled = `${query}&labels=1`;
    const answer = async () =>
      sourcingCardsPageResponseSchema.parse(await (await get(labelled)).json());

    it("reads none for a page of Show more, which asks for none", async () => {
      mocks.readSourcingCardsPage.mockResolvedValue(withRows);

      const body = sourcingCardsPageResponseSchema.parse(
        await (await get()).json(),
      );

      expect(body.requirementLabels).toBeNull();
      expect(mocks.readRunRequirementLabels).not.toHaveBeenCalled();
    });

    it("reads them from the version of the rows when the first read asks", async () => {
      mocks.readSourcingCardsPage.mockResolvedValue(withRows);

      expect((await answer()).requirementLabels).toEqual({
        "req-1": "5+ years",
      });
      expect(mocks.readRunRequirementLabels).toHaveBeenCalledExactlyOnceWith(
        database,
        actor,
        {
          roleId,
          rows: withRows.rows,
          run: withRows.run,
          runVersionId: null,
        },
      );
    });

    it("answers 503 rather than a page whose cards would have no words", async () => {
      mocks.readSourcingCardsPage.mockResolvedValue(withRows);
      mocks.readRunRequirementLabels.mockResolvedValue(null);

      const response = await get(labelled);

      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(mocks.close).toHaveBeenCalledOnce();
    });

    it("refuses a labels flag that is not 1", async () => {
      expect((await get(`${query}&labels=2`)).status).toBe(400);
      expect((await get(`${query}&labels=1&labels=1`)).status).toBe(400);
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
    expect(mocks.readSourcingCardsPage).not.toHaveBeenCalled();
  });

  it("answers 404 for a Role that is not a UUID, without opening the database", async () => {
    const response = await get(query, { roleId: "nope" });

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["no query", ""],
    ["no run", `?thread=${threadId}&band=match&page=1`],
    ["no chat", `?run=${runId}&band=match&page=1`],
    ["no band", `?run=${runId}&thread=${threadId}&page=1`],
    ["no page", `?run=${runId}&thread=${threadId}&band=match`],
    [
      "a run that is not a UUID",
      `?run=nope&thread=${threadId}&band=match&page=1`,
    ],
    [
      "a chat that is not a UUID",
      `?run=${runId}&thread=nope&band=match&page=1`,
    ],
    [
      "a band that does not exist",
      `?run=${runId}&thread=${threadId}&band=hidden&page=1`,
    ],
    ["page zero", `?run=${runId}&thread=${threadId}&band=match&page=0`],
    ["a negative page", `?run=${runId}&thread=${threadId}&band=match&page=-1`],
    [
      "a page that is not a number",
      `?run=${runId}&thread=${threadId}&band=match&page=1e3`,
    ],
    [
      "a page with leading zeros",
      `?run=${runId}&thread=${threadId}&band=match&page=01`,
    ],
    [
      "an enormous page",
      `?run=${runId}&thread=${threadId}&band=match&page=1000000`,
    ],
    ["an unknown key", `${query}&pageSize=25`],
    ["a repeated run", `${query}&run=${threadId}`],
    ["a repeated page", `${query}&page=3`],
  ])(
    "answers 400 for %s, without opening the database",
    async (_name, search) => {
      const response = await get(search);

      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["match", "near_miss", "all"])("reads the %s band", async (band) => {
    await get(`?run=${runId}&thread=${threadId}&band=${band}&page=1`);

    expect(mocks.readSourcingCardsPage).toHaveBeenCalledWith(
      database,
      actor,
      expect.objectContaining({ band, page: 1 }),
    );
  });

  it.each([
    ["forbidden", 403],
    ["not_found", 404],
    ["failed", 503],
  ])("answers %s as %i with no body", async (refusal, status) => {
    mocks.readSourcingCardsPage.mockResolvedValue({ ok: false, refusal });

    const response = await get();

    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toBe("");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers 503 when the read throws, and still closes the database", async () => {
    mocks.readSourcingCardsPage.mockRejectedValue(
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
      throw new Error("no database");
    });

    const response = await get();

    expect(response.status).toBe(503);
    expect(mocks.readSourcingCardsPage).not.toHaveBeenCalled();
  });

  it("answers 503 rather than a body that is not the contract", async () => {
    mocks.readSourcingCardsPage.mockResolvedValue({
      ...read,
      pagination: { ...read.pagination, pageSize: 30 },
    });

    const response = await get();

    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
  });
});
