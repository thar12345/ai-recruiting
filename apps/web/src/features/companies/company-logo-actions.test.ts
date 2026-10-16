// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  uploadCompanyLogo: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  uploadCompanyLogo: mocks.uploadCompanyLogo,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { companyLogoMaximumBytes } from "@provena/domain";

import { idleCompanyLogoActionState } from "./company-logo-action-state";
import { uploadCompanyLogoAction } from "./company-logo-actions";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const fields = {
  companyId: "00000000-0000-4000-8000-000000000201",
  companySlug: "acme-labs",
  expectedLockVersion: "",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
};
const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
]);
const idle = idleCompanyLogoActionState;
const database = Object.freeze({ close: mocks.close });

function logoFile(bytes: Uint8Array = png): File {
  return new File([Uint8Array.from(bytes)], "logo.png", { type: "image/png" });
}

function form(
  overrides: Readonly<Record<string, string>> = {},
  file: File | string = logoFile(),
): FormData {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({ ...fields, ...overrides }))
    submitted.set(key, value);
  submitted.set("logoFile", file);
  return submitted;
}

describe("uploadCompanyLogoAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue(database);
    mocks.close.mockResolvedValue(undefined);
    mocks.uploadCompanyLogo.mockResolvedValue({
      lockVersion: "0",
      outcome: "uploaded",
      wasReplayed: false,
    });
  });

  it("sends the file bytes with the authenticated Member pair and no expected version", async () => {
    await uploadCompanyLogoAction(idle, form());

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.uploadCompanyLogo).toHaveBeenCalledExactlyOnceWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      bytes: png,
      companyId: fields.companyId,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      expectedLockVersion: null,
      idempotencyKey: fields.idempotencyKey,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("passes the expected version for a replacement", async () => {
    await uploadCompanyLogoAction(idle, form({ expectedLockVersion: "4" }));
    expect(mocks.uploadCompanyLogo.mock.calls[0]?.[1]).toMatchObject({
      expectedLockVersion: "4",
    });
  });

  it("returns the new version and revalidates the Company page and list", async () => {
    await expect(uploadCompanyLogoAction(idle, form())).resolves.toEqual({
      lockVersion: "0",
      status: "success",
    });
    expect(mocks.revalidatePath.mock.calls).toEqual([
      ["/companies/acme-labs"],
      ["/companies"],
    ]);
  });

  it("keeps success when revalidation throws after the write", async () => {
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("cache unavailable");
    });
    await expect(uploadCompanyLogoAction(idle, form())).resolves.toEqual({
      lockVersion: "0",
      status: "success",
    });
  });

  it.each([
    [
      "a missing key",
      () => {
        const submitted = form();
        submitted.delete("companySlug");
        return submitted;
      },
    ],
    [
      "an extra key",
      () => {
        const submitted = form();
        submitted.set("actorMemberId", actor.id);
        return submitted;
      },
    ],
    [
      "a repeated key",
      () => {
        const submitted = form();
        submitted.append("companyId", fields.companyId);
        return submitted;
      },
    ],
    ["a malformed company id", () => form({ companyId: "acme" })],
    ["a malformed expected version", () => form({ expectedLockVersion: "-1" })],
    ["a text value in place of the file", () => form({}, "not a file")],
    ["an empty file", () => form({}, logoFile(new Uint8Array()))],
  ])("refuses %s before any database or session use", async (_label, build) => {
    await expect(uploadCompanyLogoAction(idle, build())).resolves.toEqual({
      code: "invalid",
      status: "error",
    });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a file over the cap before reading it", async () => {
    const file = logoFile(new Uint8Array(companyLogoMaximumBytes + 1));
    const arrayBuffer = vi.spyOn(file, "arrayBuffer");
    await expect(
      uploadCompanyLogoAction(idle, form({}, file)),
    ).resolves.toEqual({ code: "too-large", status: "error" });
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("propagates the Member guard redirect", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValueOnce(redirect);
    await expect(uploadCompanyLogoAction(idle, form())).rejects.toBe(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    [{ code: "unsupported", outcome: "invalid_input" }, "unsupported"],
    [{ code: "too_large", outcome: "invalid_input" }, "too-large"],
    [{ code: "empty", outcome: "invalid_input" }, "invalid"],
    [{ outcome: "invalid_request" }, "invalid"],
    [{ outcome: "actor_forbidden" }, "forbidden"],
    [{ outcome: "not_found" }, "not-found"],
    [{ outcome: "company_inactive" }, "company-inactive"],
    [{ outcome: "lock_conflict" }, "conflict"],
    [{ outcome: "idempotency_conflict" }, "conflict"],
    [{ outcome: "something_new" }, "unavailable"],
  ])("maps %j to %s", async (result, code) => {
    mocks.uploadCompanyLogo.mockResolvedValueOnce(result);
    await expect(uploadCompanyLogoAction(idle, form())).resolves.toEqual({
      code,
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports unavailable when the command throws, and still closes", async () => {
    mocks.uploadCompanyLogo.mockRejectedValueOnce(new Error("driver detail"));
    await expect(uploadCompanyLogoAction(idle, form())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports unavailable when configuration fails", async () => {
    mocks.loadWebServerConfig.mockImplementationOnce(() => {
      throw new Error("missing config");
    });
    await expect(uploadCompanyLogoAction(idle, form())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
  });

  it("keeps success when closing the database fails", async () => {
    mocks.close.mockRejectedValueOnce(new Error("close failed"));
    await expect(uploadCompanyLogoAction(idle, form())).resolves.toEqual({
      lockVersion: "0",
      status: "success",
    });
  });
});
