import { describe, expect, it, vi } from "vitest";

import {
  importCompanyEventsCsv,
  parseCompanyEventsCsv,
  type CompanyEventsCommandStore,
} from "../src/index.ts";

const layoffsCsv = [
  "Company,Location_HQ,Industry,Laid_Off_Count,Date,Source,Funds_Raised,Stage,Date_Added,Country,Percentage",
  'Synthetic Layoff Co,"New York City",Software,"1,200",2026-08-01,https://example.test/news,100,Series C,2026-08-02,United States,0.15',
  "Synthetic Shutdown Co,,Retail,,7/15/2026,,,,,Canada,1",
].join("\r\n");

function options(
  source: "layoffs_fyi" | "warn" | "member_csv",
  invalidRows: "refuse" | "skip" = "refuse",
) {
  return {
    invalidRows,
    maximumBytes: 1024 * 1024,
    maximumRows: 500,
    source,
  } as const;
}

describe("company events CSV", () => {
  it("normalizes a layoffs.fyi export into company-level rows", () => {
    const parsed = parseCompanyEventsCsv(
      `﻿${layoffsCsv}`,
      options("layoffs_fyi"),
    );
    expect(parsed).toEqual({
      ok: true,
      rows: [
        {
          affectedCount: 1200,
          affectedPercentBp: 1500,
          companyDomain: null,
          companyName: "Synthetic Layoff Co",
          eventDate: "2026-08-01",
          kind: "layoff",
          location: "New York City",
          providerCompanyId: null,
          sourceUrl: "https://example.test/news",
        },
        {
          affectedCount: null,
          affectedPercentBp: 10_000,
          companyDomain: null,
          companyName: "Synthetic Shutdown Co",
          eventDate: "2026-07-15",
          kind: "layoff",
          location: "Canada",
          providerCompanyId: null,
          sourceUrl: null,
        },
      ],
      skippedRows: [],
    });
  });

  it("requires an explicit kind for a Member CSV and accepts its aliases", () => {
    expect(
      parseCompanyEventsCsv(
        "company,date\nAcme,2026-01-01",
        options("member_csv"),
      ),
    ).toEqual({ issue: "missing_kind_column", ok: false });
    const parsed = parseCompanyEventsCsv(
      [
        "company,domain,kind,event_date,affected_percent,provider_company_id",
        "Acme,https://www.Acme.example/about,Return to office,2026-02-03,12.5%,4242",
        "Beta,beta.example,acquired,2026-02-04,,",
      ].join("\n"),
      options("member_csv"),
    );
    expect(parsed.ok && parsed.rows).toEqual([
      expect.objectContaining({
        affectedPercentBp: 1250,
        companyDomain: "acme.example",
        kind: "rto",
        providerCompanyId: 4242,
      }),
      expect.objectContaining({
        companyDomain: "beta.example",
        kind: "acquisition",
      }),
    ]);
  });

  it("names every invalid row and refuses the whole Member file", () => {
    const parsed = parseCompanyEventsCsv(
      [
        "company,kind,date,source_url,laid_off",
        "Good Co,layoff,2026-01-01,https://example.test,10",
        "Bad Date Co,layoff,2026-02-30,,",
        "Bad Kind Co,strike,2026-01-01,,",
        "Insecure Co,layoff,2026-01-01,http://example.test,",
        "=HYPERLINK(1),layoff,2026-01-01,,",
        "Count Co,layoff,2026-01-01,,ten",
      ].join("\n"),
      options("member_csv"),
    );
    expect(parsed).toMatchObject({
      invalidRows: [
        { issue: "invalid_date", rowNumber: 2 },
        { issue: "invalid_kind", rowNumber: 3 },
        { issue: "invalid_url", rowNumber: 4 },
        { issue: "formula_like_value", rowNumber: 5 },
        { issue: "invalid_count", rowNumber: 6 },
      ],
      ok: true,
      rows: [],
    });
  });

  it("skips invalid rows for the unattended feed and keeps valid ones", () => {
    const parsed = parseCompanyEventsCsv(
      "company,date\nGood Co,2026-01-01\n,2026-01-01\nNo Date Co,\n",
      options("layoffs_fyi", "skip"),
    );
    expect(parsed).toMatchObject({
      ok: true,
      rows: [expect.objectContaining({ companyName: "Good Co" })],
      skippedRows: [
        { issue: "invalid_company", rowNumber: 2 },
        { issue: "invalid_date", rowNumber: 3 },
      ],
    });
  });

  it("refuses malformed files before any row is read", () => {
    expect(
      parseCompanyEventsCsv('company,date\n"open', options("warn")),
    ).toEqual({
      issue: "invalid_csv",
      ok: false,
    });
    expect(
      parseCompanyEventsCsv("name,when\nAcme,2026-01-01", options("warn")),
    ).toEqual({
      issue: "missing_company_column",
      ok: false,
    });
    expect(
      parseCompanyEventsCsv(
        "company,company_name,date\nA,B,2026-01-01",
        options("warn"),
      ),
    ).toEqual({ issue: "duplicate_header", ok: false });
    expect(parseCompanyEventsCsv("company,date\n", options("warn"))).toEqual({
      issue: "no_rows",
      ok: false,
    });
    expect(
      parseCompanyEventsCsv(`company,date\n${"Acme,2026-01-01\n".repeat(3)}`, {
        ...options("warn"),
        maximumRows: 2,
      }),
    ).toEqual({ issue: "row_limit_exceeded", ok: false });
  });
});

describe("company events import", () => {
  const actor = Object.freeze({
    actorAuthUserId: "78000000-0000-4000-8000-000000000001",
    actorMemberId: "78000000-0000-4000-8000-000000000010",
    correlationId: "78000000-0000-4000-8000-000000000070",
  });

  it("sends only validated rows to the protected command", async () => {
    const store: CompanyEventsCommandStore = {
      importCompanyEvents: vi.fn(async (input) => ({
        duplicateCount: 0,
        insertedCount: input.rows.length,
        outcome: "imported" as const,
        receivedCount: input.rows.length,
        schemaVersion: 1 as const,
      })),
    };
    await expect(
      importCompanyEventsCsv(store, {
        ...actor,
        csv: layoffsCsv,
        source: "layoffs_fyi",
      }),
    ).resolves.toMatchObject({ insertedCount: 2, outcome: "imported" });
    expect(store.importCompanyEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "layoffs_fyi",
        rows: expect.any(Array),
      }),
    );
  });

  it("writes nothing for an invalid file or a forged actor", async () => {
    const store: CompanyEventsCommandStore = { importCompanyEvents: vi.fn() };
    await expect(
      importCompanyEventsCsv(store, {
        ...actor,
        csv: "company,kind,date\nAcme,strike,2026-01-01",
        source: "member_csv",
      }),
    ).resolves.toEqual({
      outcome: "invalid_file_rows",
      rows: [{ issue: "invalid_kind", rowNumber: 1 }],
    });
    await expect(
      importCompanyEventsCsv(store, {
        ...actor,
        actorMemberId: "not-a-member",
        csv: layoffsCsv,
        source: "layoffs_fyi",
      }),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(store.importCompanyEvents).not.toHaveBeenCalled();
  });
});
