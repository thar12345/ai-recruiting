import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { FakeExaCompanySearch, FakeExaPeopleSearch } from "@provena/testkit";

import {
  createExaSpendLedger,
  defaultExaSessionCapMicroUsd,
  exaBudgetExhaustedCode,
  exaCompanyLookupProjectedMicroUsd,
  exaPeopleSearchProjectedMicroUsd,
  extractExaCapUsdFlag,
  ledgerGatedCompanyLookup,
  ledgerGatedPeopleSearch,
} from "./exa-spend-ledger.js";

const context = Object.freeze({
  correlationId: "synthetic-correlation",
  deadline: new Date("2026-10-31T00:00:00.000Z"),
});

describe("the Exa spend ledger", () => {
  it("defaults to five dollars", () => {
    assert.equal(defaultExaSessionCapMicroUsd, 5_000_000);
    assert.equal(createExaSpendLedger().capMicroUsd, 5_000_000);
  });

  it("projects with the contract prices", () => {
    assert.equal(exaCompanyLookupProjectedMicroUsd, 7_000);
    assert.equal(exaPeopleSearchProjectedMicroUsd(10), 7_000);
    assert.equal(exaPeopleSearchProjectedMicroUsd(25), 22_000);
    assert.equal(exaPeopleSearchProjectedMicroUsd(0), 7_000);
  });

  it("charges the reported cost on settlement and the projection when none was reported", () => {
    const ledger = createExaSpendLedger(100_000);
    const first = ledger.reserve(7_000);
    assert.ok(first !== null);
    assert.equal(ledger.outstandingMicroUsd(), 7_000);
    assert.equal(ledger.settle(first, 6_500), 6_500);
    assert.equal(ledger.outstandingMicroUsd(), 0);
    const second = ledger.reserve(7_000);
    assert.ok(second !== null);
    assert.equal(ledger.settle(second, null), 7_000);
    assert.equal(ledger.spentMicroUsd(), 13_500);
    // A reservation settles once.
    assert.equal(ledger.settle(second, 1), 0);
    assert.equal(ledger.spentMicroUsd(), 13_500);
  });

  it("refuses a reservation that would pass the cap, counting spent and outstanding dollars", () => {
    const ledger = createExaSpendLedger(20_000);
    const first = ledger.reserve(7_000);
    const second = ledger.reserve(7_000);
    assert.ok(first !== null && second !== null);
    assert.equal(ledger.reserve(7_000), null);
    assert.equal(ledger.refusals(), 1);
    ledger.settle(first, 7_000);
    assert.equal(ledger.reserve(7_000), null);
    assert.equal(ledger.refusals(), 2);
    ledger.release(second);
    assert.ok(ledger.reserve(6_000) !== null);
  });

  it("refuses a negative or fractional projection", () => {
    const ledger = createExaSpendLedger(100_000);
    assert.equal(ledger.reserve(-1), null);
    assert.equal(ledger.reserve(1.5), null);
    assert.equal(ledger.spentMicroUsd(), 0);
  });

  it("refuses an unusable cap", () => {
    assert.throws(() => createExaSpendLedger(0));
    assert.throws(() => createExaSpendLedger(1.5));
  });
});

describe("the ledger-gated company lookup", () => {
  it("charges the fake's reported cost and tells the observer", async () => {
    const ledger = createExaSpendLedger(100_000);
    const fake = new FakeExaCompanySearch("ok");
    const charged: number[] = [];
    const gated = ledgerGatedCompanyLookup(fake, ledger, (cost) =>
      charged.push(cost),
    );
    const outcome = await gated.lookup({ numResults: 5, query: "q" }, context);
    assert.equal(outcome.outcome, "accepted");
    assert.equal(fake.requests.length, 1);
    assert.deepEqual(charged, [7_000]);
    assert.equal(ledger.spentMicroUsd(), 7_000);
  });

  it("refuses at the cap with no provider call", async () => {
    const ledger = createExaSpendLedger(10_000);
    const fake = new FakeExaCompanySearch("ok");
    const gated = ledgerGatedCompanyLookup(fake, ledger);
    assert.equal(
      (await gated.lookup({ numResults: 5, query: "a" }, context)).outcome,
      "accepted",
    );
    const refused = await gated.lookup({ numResults: 5, query: "b" }, context);
    assert.equal(refused.outcome, "failed");
    if (refused.outcome !== "failed") throw new Error("unreachable");
    assert.equal(refused.errorCode, "provider_credits_exhausted");
    assert.equal(refused.dispatched, false);
    assert.equal(fake.requests.length, 1);
    assert.equal(ledger.refusals(), 1);
    assert.equal(exaBudgetExhaustedCode, "exa_budget_exhausted");
  });

  it("charges the projection for an unreported cost and for a thrown call", async () => {
    const ledger = createExaSpendLedger(100_000);
    const unreported = ledgerGatedCompanyLookup(
      {
        lookup: async () => ({
          dispatched: true as const,
          errorCode: "provider_unavailable" as const,
          metadata: { costMicroUsd: null, requestId: null, retryAfterMs: null },
          outcome: "failed" as const,
          retryable: false,
        }),
        provider: "exa",
      },
      ledger,
    );
    await unreported.lookup({ numResults: 1, query: "q" }, context);
    assert.equal(ledger.spentMicroUsd(), 7_000);
    const throwing = ledgerGatedCompanyLookup(
      {
        lookup: async () => {
          throw new Error("synthetic transport failure");
        },
        provider: "exa",
      },
      ledger,
    );
    await assert.rejects(
      throwing.lookup({ numResults: 1, query: "q" }, context),
    );
    assert.equal(ledger.spentMicroUsd(), 14_000);
    assert.equal(ledger.outstandingMicroUsd(), 0);
  });

  it("charges nothing for a call the inner port refused before dispatch", async () => {
    const ledger = createExaSpendLedger(100_000);
    const gated = ledgerGatedCompanyLookup(
      new FakeExaCompanySearch("unavailable"),
      ledger,
    );
    const outcome = await gated.lookup({ numResults: 1, query: "q" }, context);
    assert.equal(outcome.outcome, "failed");
    assert.equal(ledger.spentMicroUsd(), 0);
    assert.equal(ledger.outstandingMicroUsd(), 0);
  });
});

describe("the ledger-gated people search", () => {
  it("projects a larger page at the extra-result price", async () => {
    const ledger = createExaSpendLedger(15_000);
    const fake = new FakeExaPeopleSearch("ok");
    const gated = ledgerGatedPeopleSearch(fake, ledger);
    const refused = await gated.search({ numResults: 30, query: "q" }, context);
    assert.equal(refused.outcome, "failed");
    assert.equal(fake.requests.length, 0);
    const accepted = await gated.search(
      { numResults: 10, query: "q" },
      context,
    );
    assert.equal(accepted.outcome, "accepted");
    assert.equal(fake.requests.length, 1);
    assert.equal(ledger.spentMicroUsd(), 7_000);
  });
});

describe("the cap flag", () => {
  it("leaves the arguments and the default cap alone without the flag", () => {
    const result = extractExaCapUsdFlag(["execute", "x"]);
    assert.deepEqual(result, {
      args: ["execute", "x"],
      capMicroUsd: null,
      ok: true,
    });
  });

  it("takes the flag and its value out wherever they sit", () => {
    const result = extractExaCapUsdFlag(["a", "--exa-cap-usd", "7.5", "b"]);
    assert.ok(result.ok);
    assert.deepEqual(result.args, ["a", "b"]);
    assert.equal(result.capMicroUsd, 7_500_000);
  });

  it("refuses a missing, zero, negative, repeated or malformed value", () => {
    for (const bad of [
      ["--exa-cap-usd"],
      ["--exa-cap-usd", "0"],
      ["--exa-cap-usd", "0.0"],
      ["--exa-cap-usd", "-1"],
      ["--exa-cap-usd", "abc"],
      ["--exa-cap-usd", "1e3"],
      ["--exa-cap-usd", "--other"],
      ["--exa-cap-usd", "1", "--exa-cap-usd", "2"],
    ]) {
      assert.equal(extractExaCapUsdFlag(bad).ok, false, bad.join(" "));
    }
  });
});
