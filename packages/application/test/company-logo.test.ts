import { describe, expect, it, vi } from "vitest";

import {
  loadCompanyLogo,
  uploadCompanyLogo,
  type CompanyLogoPort,
  type UploadCompanyLogoCommand,
} from "../src/index.js";

const actor = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000102",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
} as const;
const companyId = "00000000-0000-4000-8000-000000000201";
const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
]);
const command: UploadCompanyLogoCommand = {
  ...actor,
  bytes: png,
  companyId,
  correlationId: "00000000-0000-4000-8000-000000000301",
  expectedLockVersion: null,
  idempotencyKey: "00000000-0000-4000-8000-000000000302",
};

function port(): CompanyLogoPort & {
  load: ReturnType<typeof vi.fn>;
  upload: ReturnType<typeof vi.fn>;
} {
  const load = vi.fn();
  const upload = vi.fn();
  return { load, loadCompanyLogo: load, upload, uploadCompanyLogo: upload };
}

describe("uploadCompanyLogo", () => {
  it("sends the sniffed media type with the actor and expected version", async () => {
    const database = port();
    database.upload.mockResolvedValue({
      lockVersion: "0",
      outcome: "uploaded",
      wasReplayed: false,
    });

    await expect(uploadCompanyLogo(database, command)).resolves.toEqual({
      lockVersion: "0",
      outcome: "uploaded",
      wasReplayed: false,
    });
    expect(database.upload).toHaveBeenCalledWith({
      ...actor,
      bytes: png,
      companyId,
      correlationId: command.correlationId,
      expectedLockVersion: null,
      idempotencyKey: command.idempotencyKey,
      mediaType: "image/png",
    });
  });

  it("passes an expected version for a replacement", async () => {
    const database = port();
    database.upload.mockResolvedValue({ outcome: "lock_conflict" });

    await expect(
      uploadCompanyLogo(database, { ...command, expectedLockVersion: "7" }),
    ).resolves.toEqual({ outcome: "lock_conflict" });
    expect(database.upload.mock.calls[0]?.[0]).toMatchObject({
      expectedLockVersion: "7",
    });
  });

  it.each([
    ["company id", { companyId: "not-a-uuid" }],
    ["idempotency key", { idempotencyKey: "" }],
    ["correlation id", { correlationId: "x" }],
    ["expected version", { expectedLockVersion: "-1" }],
    ["expected version with a leading zero", { expectedLockVersion: "01" }],
  ])(
    "refuses a malformed %s without calling the database",
    async (_l, patch) => {
      const database = port();
      await expect(
        uploadCompanyLogo(database, { ...command, ...patch }),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(database.upload).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["empty", new Uint8Array()],
    ["unsupported", new TextEncoder().encode("<svg/>")],
  ] as const)(
    "refuses an %s file without calling the database",
    async (code, bytes) => {
      const database = port();
      await expect(
        uploadCompanyLogo(database, { ...command, bytes }),
      ).resolves.toEqual({ code, outcome: "invalid_input" });
      expect(database.upload).not.toHaveBeenCalled();
    },
  );
});

describe("loadCompanyLogo", () => {
  it("returns not_found for a malformed id without calling the database", async () => {
    const database = port();
    await expect(loadCompanyLogo(database, actor, "slug")).resolves.toEqual({
      outcome: "not_found",
    });
    expect(database.load).not.toHaveBeenCalled();
  });

  it("passes the port result through", async () => {
    const database = port();
    const result = {
      logo: {
        bytes: png,
        lockVersion: "2",
        mediaType: "image/png",
        sha256: "a".repeat(64),
      },
      outcome: "loaded",
    } as const;
    database.load.mockResolvedValue(result);
    await expect(loadCompanyLogo(database, actor, companyId)).resolves.toBe(
      result,
    );
    expect(database.load).toHaveBeenCalledWith(actor, companyId);
  });
});
