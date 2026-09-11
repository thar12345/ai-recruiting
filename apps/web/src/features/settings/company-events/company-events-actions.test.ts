// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  importCompanyEventsCsv: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  importCompanyEventsCsv: mocks.importCompanyEventsCsv,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { initialCompanyEventsImportState } from "./company-events-action-state";
import { importCompanyEventsAction } from "./company-events-actions";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000201",
  id: "00000000-0000-4000-8000-000000000101",
});

function form(
  source: string | null,
  file: File | null,
  extra: readonly (readonly [string, string])[] = [],
): FormData {
  const data = new FormData();
  if (source !== null) data.append("source", source);
  if (file !== null) data.append("eventsFile", file);
  for (const [key, value] of extra) data.append(key, value);
  return data;
}

const csv = new File(
  ["Company,Date\nSynthetic Layoff Co,2026-08-01\n"],
  "layoffs.csv",
  { type: "text/csv" },
);

describe("company events import action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
  });

  it("authorizes, imports the decoded file and revalidates the page", async () => {
    mocks.importCompanyEventsCsv.mockResolvedValue({
      duplicateCount: 0,
      insertedCount: 1,
      outcome: "imported",
      receivedCount: 1,
      schemaVersion: 1,
    });
    await expect(
      importCompanyEventsAction(
        initialCompanyEventsImportState,
        form("layoffs_fyi", csv),
      ),
    ).resolves.toEqual({
      duplicateCount: 0,
      insertedCount: 1,
      status: "success",
    });
    expect(mocks.importCompanyEventsCsv).toHaveBeenCalledWith(
      { close: mocks.close },
      expect.objectContaining({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        csv: "Company,Date\nSynthetic Layoff Co,2026-08-01\n",
        source: "layoffs_fyi",
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      "/settings/company-events",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    [form("layoffs_fyi", csv, [["extra", "1"]]), "unavailable"],
    [form("scraped", csv), "invalid_source"],
    [form("warn", new File([], "empty.csv")), "file_missing"],
    [
      form("warn", new File([new Uint8Array(1024 * 1024 + 1)], "big.csv")),
      "file_too_large",
    ],
    [
      form("warn", new File([new Uint8Array([0xff, 0xfe])], "bad.csv")),
      "invalid_utf8",
    ],
  ] as const)(
    "refuses malformed input without database access",
    async (input, code) => {
      await expect(
        importCompanyEventsAction(initialCompanyEventsImportState, input),
      ).resolves.toEqual({ code, status: "error" });
      expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("returns the rows to fix and writes nothing for an invalid file", async () => {
    mocks.importCompanyEventsCsv.mockResolvedValue({
      outcome: "invalid_file_rows",
      rows: [{ issue: "invalid_date", rowNumber: 2 }],
    });
    await expect(
      importCompanyEventsAction(
        initialCompanyEventsImportState,
        form("member_csv", csv),
      ),
    ).resolves.toEqual({
      code: "invalid_rows",
      rows: [{ issue: "invalid_date", rowNumber: 2 }],
      status: "error",
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("redirects a Member the database no longer admits", async () => {
    mocks.importCompanyEventsCsv.mockResolvedValue({
      outcome: "forbidden",
      schemaVersion: 1,
    });
    await expect(
      importCompanyEventsAction(
        initialCompanyEventsImportState,
        form("warn", csv),
      ),
    ).rejects.toThrow("redirect:/not-authorized");
  });

  it("reports an unavailable database as a controlled state", async () => {
    mocks.importCompanyEventsCsv.mockRejectedValue(new Error("offline"));
    await expect(
      importCompanyEventsAction(
        initialCompanyEventsImportState,
        form("warn", csv),
      ),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
