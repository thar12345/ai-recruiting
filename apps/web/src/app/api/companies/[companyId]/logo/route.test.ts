// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCompanyLogo: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadCompanyLogo: mocks.loadCompanyLogo,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { GET, runtime } from "./route";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000002",
  id: "00000000-0000-4000-8000-000000000001",
};
const companyId = "00000000-0000-4000-8000-000000000003";
const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x07,
]);
const sha256 = "b".repeat(64);
const database = Object.freeze({ close: mocks.close });

function request(query = "?v=2") {
  return GET(
    new Request(
      `https://app.example.test/api/companies/${companyId}/logo${query}`,
    ),
    { params: Promise.resolve({ companyId }) },
  );
}

describe("GET /api/companies/[companyId]/logo", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue(database);
    mocks.close.mockResolvedValue(undefined);
    mocks.loadCompanyLogo.mockResolvedValue({
      logo: { bytes: png, lockVersion: "2", mediaType: "image/png", sha256 },
      outcome: "loaded",
    });
  });

  it("runs on Node", () => {
    expect(runtime).toBe("nodejs");
  });

  it("serves the stored bytes as an inert image for the Member pair", async () => {
    const response = await request();

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(png);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "cache-control": "private, max-age=31536000, immutable",
      "content-disposition": "inline",
      "content-length": String(png.byteLength),
      "content-security-policy": "default-src 'none'; sandbox",
      "content-type": "image/png",
      "cross-origin-resource-policy": "same-origin",
      etag: `"${sha256}"`,
      "x-content-type-options": "nosniff",
    });
    expect(mocks.loadCompanyLogo).toHaveBeenCalledExactlyOnceWith(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      companyId,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([[""], ["?v=1"], ["?v=2&v=2"], ["?v=x"]])(
    "revalidates instead of caching for good when the query is %j",
    async (query) => {
      const response = await request(query);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-cache");
    },
  );

  it("refuses a malformed company id before opening the database", async () => {
    const response = await GET(
      new Request("https://app.example.test/api/companies/acme/logo"),
      { params: Promise.resolve({ companyId: "acme" }) },
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("propagates the Member guard redirect before reading params", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValueOnce(redirect);
    const params = vi.fn(async () => ({ companyId }));
    await expect(
      GET(new Request("https://app.example.test/x"), {
        get params() {
          return params();
        },
      }),
    ).rejects.toBe(redirect);
    expect(params).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    [{ outcome: "actor_forbidden" }, 403],
    [{ outcome: "not_found" }, 404],
  ])("maps %j to %i without caching", async (result, status) => {
    mocks.loadCompanyLogo.mockResolvedValueOnce(result);
    const response = await request();
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toBeNull();
  });

  it("answers 503 when the read throws, and still closes", async () => {
    mocks.loadCompanyLogo.mockRejectedValueOnce(new Error("driver detail"));
    const response = await request();
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
