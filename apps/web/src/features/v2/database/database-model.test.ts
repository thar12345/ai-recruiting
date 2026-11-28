import { describe, expect, it } from "vitest";

import {
  sampleDatabase,
  sampleEmptyDelta,
  sampleFirstManualDelta,
  type SampleDatabase,
  type SampleRefreshDelta,
} from "../sample-data/database";
import {
  applyRefresh,
  canRefresh,
  capLeftCents,
  deriveCompanies,
  sortRuns,
  sortSignals,
  summarizeChanges,
  todaySpendCents,
} from "./database-model";
import { parseDatabaseView, parseRefreshScenario } from "./database-state";

const dataset: SampleDatabase = sampleDatabase;

function company(name: string, data: SampleDatabase = dataset) {
  const found = deriveCompanies(data).find((item) => item.name === name);
  if (found === undefined) throw new Error(`No sample company ${name}`);

  return found;
}

describe("deriveCompanies", () => {
  it("adds live signal weights to openness and zeroes a dormant company", () => {
    expect(company("Quillpay").openness).toBe(60);
    expect(company("Corvid Labs").openness).toBe(50);
    expect(company("Juniper Health").openness).toBe(10);
    expect(company("Mosaic Data").openness).toBe(0);
    expect(company("Otterly").openness).toBe(0);
  });

  it("reads headcount from the latest point and the change from five months before", () => {
    expect(company("Quillpay").headcount).toBe(420);
    expect(company("Quillpay").sixMonthChange).toBeCloseTo(-66 / 486, 5);
    expect(company("Tessellate").sixMonthChange).toBeCloseTo(2 / 258, 5);
    expect(company("Otterly").sixMonthChange).toBe(0);
  });

  it("lists tracked companies first, then by openness and name, dormant last", () => {
    expect(deriveCompanies(dataset).map((item) => item.name)).toEqual([
      "Quillpay",
      "Corvid Labs",
      "Halcyon Pay",
      "Ledgerline",
      "Tessellate",
      "Juniper Health",
      "Brightforge",
      "Mosaic Data",
      "Otterly",
    ]);
  });

  it("breaks an openness tie by name", () => {
    const names = deriveCompanies(dataset)
      .filter((item) => item.openness === 20)
      .map((item) => item.name);

    expect(names).toEqual(["Halcyon Pay", "Ledgerline", "Tessellate"]);
  });
});

describe("the other tables", () => {
  it("sorts signals newest first, then by company name", () => {
    const signals = sortSignals(dataset).map(
      (signal) => `${signal.companyKey}:${signal.kind}`,
    );

    expect(signals.slice(0, 4)).toEqual([
      "corvid:leadershipExits",
      "halcyon:layoffs",
      "ledgerline:headcountShrinking",
      "quillpay:layoffs",
    ]);
    expect(signals.at(-1)).toBe("quillpay:headcountShrinking");
  });

  it("sorts runs newest first with a run just made on top", () => {
    const { dataset: refreshed, run } = applyRefresh(
      dataset,
      sampleFirstManualDelta,
    );

    expect(sortRuns(dataset.runs).map((item) => item.id)).toEqual([
      "run-scheduled-today",
      "run-scheduled-26",
      "run-scheduled-25",
      "run-manual-24",
      "run-scheduled-24",
    ]);
    expect(sortRuns(refreshed.runs)[0]).toBe(run);
  });
});

describe("summarizeChanges", () => {
  it("counts each change type in a fixed order and leaves out the zeros", () => {
    expect(summarizeChanges(dataset.changes)).toEqual([
      { type: "companyAdded", count: 2 },
      { type: "signalGained", count: 4 },
      { type: "signalLost", count: 2 },
      { type: "wentDormant", count: 1 },
      { type: "funding", count: 1 },
      { type: "headcount", count: 2 },
      { type: "openness", count: 1 },
    ]);
    expect(summarizeChanges(sampleFirstManualDelta.changes)).toEqual([
      { type: "signalGained", count: 1 },
      { type: "headcount", count: 1 },
      { type: "openness", count: 1 },
    ]);
    expect(summarizeChanges([])).toEqual([]);
  });
});

describe("the daily spend cap", () => {
  it("counts only today's runs against the cap", () => {
    expect(todaySpendCents(dataset)).toBe(3140);
    expect(capLeftCents(dataset)).toBe(1860);
    expect(canRefresh(dataset)).toBe(true);
  });

  it("runs out after the first and three more manual refreshes", () => {
    const left: number[] = [];
    let current = dataset;
    let delta: SampleRefreshDelta = sampleFirstManualDelta;

    while (canRefresh(current)) {
      current = applyRefresh(current, delta).dataset;
      delta = sampleEmptyDelta;
      left.push(capLeftCents(current));
    }

    expect(left).toEqual([1440, 1020, 600, 180]);
    expect(canRefresh(current)).toBe(false);
  });
});

describe("applyRefresh", () => {
  it("adds the new signal, the headcount and the history, and re-sorts Juniper", () => {
    const { dataset: refreshed } = applyRefresh(
      dataset,
      sampleFirstManualDelta,
    );

    expect(company("Juniper Health", refreshed).openness).toBe(20);
    expect(company("Juniper Health", refreshed).history[0]).toMatchObject({
      date: null,
      type: "signalGained",
    });
    expect(company("Ledgerline", refreshed).headcount).toBe(94);
    expect(refreshed.signals).toHaveLength(9);
    expect(refreshed.runs).toHaveLength(6);
    expect(refreshed.changes).toBe(sampleFirstManualDelta.changes);
    expect(refreshed.changesRunId).toBe("run-manual-visit-1");
  });

  it("never changes its input", () => {
    const before = JSON.stringify(dataset);

    applyRefresh(dataset, sampleFirstManualDelta);

    expect(JSON.stringify(dataset)).toBe(before);
  });

  it("leaves the companies alone for an empty refresh", () => {
    const { dataset: refreshed, run } = applyRefresh(dataset, sampleEmptyDelta);

    expect(refreshed.companies).toEqual(dataset.companies);
    expect(refreshed.changes).toEqual([]);
    expect(run).toMatchObject({ trigger: "manual", startedAt: null });
  });
});

describe("the address", () => {
  it("opens the named table and falls back to Companies", () => {
    expect(parseDatabaseView("people")).toBe("people");
    expect(parseDatabaseView("runs")).toBe("runs");
    expect(parseDatabaseView("history")).toBe("companies");
    expect(parseDatabaseView(undefined)).toBe("companies");
    expect(parseDatabaseView(["signals"])).toBe("companies");
  });

  it("maps the preview states to refresh scenarios", () => {
    expect(parseRefreshScenario("refresh-fails")).toBe("fails");
    expect(parseRefreshScenario("refresh-running")).toBe("scheduledRunning");
    expect(parseRefreshScenario("loading")).toBe("completes");
    expect(parseRefreshScenario(undefined)).toBe("completes");
  });
});
