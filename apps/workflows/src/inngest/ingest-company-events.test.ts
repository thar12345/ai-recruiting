// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import type {
  CompanyEventsFeedPort,
  CompanyEventsIngestStore,
} from "@provena/application";
import { testUuid } from "@provena/testkit";

import { createIngestCompanyEvents } from "./ingest-company-events";

const dependencies = Object.freeze({
  correlationId: () => testUuid(9),
  now: () => new Date("2026-09-14T06:41:00.000Z"),
});

function store(): CompanyEventsIngestStore {
  return {
    ingestCompanyEvents: vi.fn(async (input) => ({
      duplicateCount: 1,
      insertedCount: input.rows.length - 1,
      outcome: "imported" as const,
      receivedCount: input.rows.length,
      schemaVersion: 1 as const,
    })),
  };
}

function engine(
  database: CompanyEventsIngestStore,
  feed: CompanyEventsFeedPort | null,
) {
  const client = new Inngest({ id: "company-events-ingest-test", isDev: true });
  const testEngine = new InngestTestEngine({
    function: createIngestCompanyEvents(client, database, feed, dependencies),
  });
  return {
    execute: () =>
      testEngine.execute({
        events: [
          { data: { cron: "41 6 * * 1" }, name: "inngest/scheduled.timer" },
        ],
      }),
  };
}

describe("ingest-company-events-v1", () => {
  it("is inert without a configured feed", async () => {
    const database = store();
    const { result } = await engine(database, null).execute();
    expect(result).toEqual({ outcome: "feed_unavailable" });
    expect(database.ingestCompanyEvents).not.toHaveBeenCalled();
  });

  it("ingests attributed rows and returns counts only", async () => {
    const database = store();
    const feed: CompanyEventsFeedPort = {
      fetchCsv: vi.fn(async () => ({
        outcome: "fetched" as const,
        text: [
          "Company,Location_HQ,Laid_Off_Count,Date,Source,Percentage",
          "Synthetic Layoff Co,New York City,40,2026-08-01,https://example.test/news,0.1",
          "Synthetic Shutdown Co,Remote,,2026-07-15,,1",
          ",Broken Row,1,2026-07-15,,",
        ].join("\n"),
      })),
      source: "layoffs_fyi",
    };
    const { result } = await engine(database, feed).execute();
    expect(result).toEqual({
      duplicateCount: 1,
      insertedCount: 1,
      outcome: "ingested",
      receivedCount: 2,
      skippedRowCount: 1,
    });
    expect(database.ingestCompanyEvents).toHaveBeenCalledExactlyOnceWith({
      correlationId: testUuid(9),
      rows: [
        expect.objectContaining({
          affectedCount: 40,
          affectedPercentBp: 1000,
          companyName: "Synthetic Layoff Co",
          kind: "layoff",
        }),
        expect.objectContaining({
          affectedPercentBp: 10_000,
          companyName: "Synthetic Shutdown Co",
        }),
      ],
      source: "layoffs_fyi",
    });
  });

  it("reports a failed feed without writing", async () => {
    const database = store();
    const feed: CompanyEventsFeedPort = {
      fetchCsv: vi.fn(async () => ({
        errorCode: "feed_response_oversized" as const,
        outcome: "failed" as const,
      })),
      source: "layoffs_fyi",
    };
    const { result } = await engine(database, feed).execute();
    expect(result).toEqual({
      errorCode: "feed_response_oversized",
      outcome: "feed_failed",
    });
    expect(database.ingestCompanyEvents).not.toHaveBeenCalled();
  });
});
