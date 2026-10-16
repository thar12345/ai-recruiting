import { describe, expect, it, vi } from "vitest";

import { createCompanyLogoRepository } from "../src/company-logo-repository.js";

const ids = Object.freeze({
  auth: "00000000-0000-4000-8000-000000000001",
  company: "00000000-0000-4000-8000-000000000002",
  correlation: "00000000-0000-4000-8000-000000000003",
  idempotency: "00000000-0000-4000-8000-000000000004",
  member: "00000000-0000-4000-8000-000000000005",
});
const actor = {
  actorAuthUserId: ids.auth,
  actorMemberId: ids.member,
} as const;
const safeError = "Safe company logo failure.";
const png = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02,
]);
const pngBase64 = Buffer.from(png).toString("base64");
const sha256 = "a".repeat(64);
const loadedRow = {
  byteSize: png.byteLength,
  contentBase64: pngBase64,
  lockVersion: "2",
  mediaType: "image/png",
  outcome: "loaded",
  sha256,
};
const uploadCommand = {
  ...actor,
  bytes: png,
  companyId: ids.company,
  correlationId: ids.correlation,
  expectedLockVersion: null,
  idempotencyKey: ids.idempotency,
  mediaType: "image/png",
} as const;

function repository(rows: unknown) {
  const execute = vi.fn(async () => rows);
  return {
    execute,
    repository: createCompanyLogoRepository(
      execute,
      () => new Error(safeError),
    ),
  };
}

describe("createCompanyLogoRepository", () => {
  it("decodes a stored logo and checks it against its size and signature", async () => {
    const { execute, repository: logos } = repository([loadedRow]);

    await expect(logos.loadCompanyLogo(actor, ids.company)).resolves.toEqual({
      logo: { bytes: png, lockVersion: "2", mediaType: "image/png", sha256 },
      outcome: "loaded",
    });
    const call = execute.mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(call[0].join("?")).toContain("private.load_company_logo(");
    expect(call[0].join("?")).toContain("pg_catalog.encode(content, 'base64')");
    expect(call.slice(1)).toEqual([ids.member, ids.auth, ids.company]);
  });

  it("reads base64 that the database wrapped into lines", async () => {
    const large = new Uint8Array(200);
    large.set(png);
    const wrapped = (
      Buffer.from(large)
        .toString("base64")
        .match(/.{1,76}/gu) ?? []
    ).join("\n");
    const { repository: logos } = repository([
      { ...loadedRow, byteSize: large.byteLength, contentBase64: wrapped },
    ]);

    await expect(logos.loadCompanyLogo(actor, ids.company)).resolves.toEqual({
      logo: { bytes: large, lockVersion: "2", mediaType: "image/png", sha256 },
      outcome: "loaded",
    });
  });

  it.each(["actor_forbidden", "not_found"] as const)(
    "maps the %s refusal",
    async (outcome) => {
      const { repository: logos } = repository([
        {
          byteSize: null,
          contentBase64: null,
          lockVersion: null,
          mediaType: null,
          outcome,
          sha256: null,
        },
      ]);
      await expect(logos.loadCompanyLogo(actor, ids.company)).resolves.toEqual({
        outcome,
      });
    },
  );

  it.each([
    ["an extra key", { ...loadedRow, extra: true }],
    ["a size that does not match the bytes", { ...loadedRow, byteSize: 3 }],
    ["an SVG media type", { ...loadedRow, mediaType: "image/svg+xml" }],
    [
      "bytes that do not match the media type",
      { ...loadedRow, mediaType: "image/jpeg" },
    ],
    ["a malformed hash", { ...loadedRow, sha256: "xyz" }],
    ["malformed base64", { ...loadedRow, contentBase64: "**" }],
    ["a refusal carrying bytes", { ...loadedRow, outcome: "not_found" }],
  ])("refuses a load result with %s", async (_label, row) => {
    const { repository: logos } = repository([row]);
    await expect(logos.loadCompanyLogo(actor, ids.company)).rejects.toThrow(
      safeError,
    );
  });

  it("sends the bytes as base64 with the expected version", async () => {
    const { execute, repository: logos } = repository([
      { lockVersion: "0", outcome: "uploaded", wasReplayed: false },
    ]);

    await expect(logos.uploadCompanyLogo(uploadCommand)).resolves.toEqual({
      lockVersion: "0",
      outcome: "uploaded",
      wasReplayed: false,
    });
    const call = execute.mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    expect(call[0].join("?")).toContain("private.upload_company_logo(");
    expect(call[0].join("?")).toContain(
      "pg_catalog.decode(?::pg_catalog.text, 'base64')",
    );
    expect(call.slice(1)).toEqual([
      ids.member,
      ids.auth,
      ids.company,
      null,
      "image/png",
      pngBase64,
      ids.idempotency,
      ids.correlation,
    ]);
  });

  it.each([
    "actor_forbidden",
    "company_inactive",
    "idempotency_conflict",
    "invalid_request",
    "lock_conflict",
    "not_found",
  ] as const)("maps the %s upload refusal", async (outcome) => {
    const { repository: logos } = repository([
      {
        lockVersion: outcome === "lock_conflict" ? "3" : null,
        outcome,
        wasReplayed: false,
      },
    ]);
    await expect(logos.uploadCompanyLogo(uploadCommand)).resolves.toEqual({
      outcome,
    });
  });

  it.each([
    [
      "an unknown outcome",
      { lockVersion: null, outcome: "stored", wasReplayed: false },
    ],
    ["a missing key", { outcome: "uploaded", wasReplayed: false }],
    [
      "a malformed version",
      { lockVersion: "-1", outcome: "uploaded", wasReplayed: false },
    ],
    [
      "a replayed refusal",
      { lockVersion: null, outcome: "not_found", wasReplayed: true },
    ],
  ])("refuses an upload result with %s", async (_label, row) => {
    const { repository: logos } = repository([row]);
    await expect(logos.uploadCompanyLogo(uploadCommand)).rejects.toThrow(
      safeError,
    );
  });

  it("sanitizes driver failures", async () => {
    const execute = vi.fn(async () => {
      throw new Error("driver leaked operator@example.com");
    });
    const logos = createCompanyLogoRepository(
      execute,
      () => new Error(safeError),
    );
    await expect(logos.uploadCompanyLogo(uploadCommand)).rejects.toThrow(
      safeError,
    );
    await expect(logos.loadCompanyLogo(actor, ids.company)).rejects.toThrow(
      safeError,
    );
  });
});
