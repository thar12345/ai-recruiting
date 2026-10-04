import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type {
  SourcingFindCompaniesPort,
  SourcingPeoplePreviewPort,
} from "@provena/application";
import { sourcingChatEstimateSampleSize } from "@provena/contracts";

import { createSourcingCanaryCreditLedger } from "./sourcing-canary-core.js";
import {
  creditGatedFindCompanies,
  creditGatedPreview,
  newInstrumentation,
} from "./sourcing-turn-harness.js";

type PreviewArguments = Parameters<SourcingPeoplePreviewPort["previewPeople"]>;
type FindArguments = Parameters<SourcingFindCompaniesPort["findCompanies"]>;

const refusal = {
  creditsUsedMilli: null,
  dispatched: false,
  errorCode: "provider_rate_limited",
  outcome: "failed",
};

describe("the recorder's Crust credit ledger", () => {
  it("refuses an estimate sample it cannot cover, without calling the provider", async () => {
    let dispatched = 0;
    const inner = {
      previewPeople: async () => {
        dispatched += 1;
        throw new Error("unreachable");
      },
      provider: "crust",
    } as unknown as SourcingPeoplePreviewPort;
    const ledger = createSourcingCanaryCreditLedger(2.99);
    const instrumentation = newInstrumentation();
    const outcome = await creditGatedPreview(
      inner,
      ledger,
      instrumentation,
      () => undefined,
    ).previewPeople(
      { limit: sourcingChatEstimateSampleSize } as PreviewArguments[0],
      {} as PreviewArguments[1],
    );
    assert.deepEqual(outcome, refusal);
    assert.equal(dispatched, 0);
    assert.equal(ledger.remainingCredits(), 2.99);
    assert.deepEqual(instrumentation.toolCounts, {});
  });

  it("refuses a company search it cannot cover, without calling the provider", async () => {
    let dispatched = 0;
    const inner = {
      findCompanies: async () => {
        dispatched += 1;
        throw new Error("unreachable");
      },
      provider: "crust",
    } as unknown as SourcingFindCompaniesPort;
    const ledger = createSourcingCanaryCreditLedger(0.74);
    const instrumentation = newInstrumentation();
    const outcome = await creditGatedFindCompanies(
      inner,
      ledger,
      instrumentation,
      () => undefined,
    ).findCompanies({} as FindArguments[0], {} as FindArguments[1]);
    assert.deepEqual(outcome, refusal);
    assert.equal(dispatched, 0);
    assert.equal(ledger.remainingCredits(), 0.74);
    assert.deepEqual(instrumentation.toolCounts, {});
  });

  it("reserves three credits for a covered estimate sample and dispatches it", async () => {
    let dispatched = 0;
    const innerOutcome = {
      creditsUsedMilli: null,
      dispatched: true,
      errorCode: "provider_unavailable",
      outcome: "failed",
    };
    const inner = {
      previewPeople: async () => {
        dispatched += 1;
        return innerOutcome;
      },
      provider: "crust",
    } as unknown as SourcingPeoplePreviewPort;
    const ledger = createSourcingCanaryCreditLedger(3);
    const instrumentation = newInstrumentation();
    const outcome = await creditGatedPreview(
      inner,
      ledger,
      instrumentation,
      () => undefined,
    ).previewPeople(
      { limit: sourcingChatEstimateSampleSize } as PreviewArguments[0],
      {} as PreviewArguments[1],
    );
    assert.equal(outcome, innerOutcome);
    assert.equal(dispatched, 1);
    assert.equal(ledger.remainingCredits(), 0);
    assert.deepEqual(instrumentation.toolCounts, { estimate_checklist: 1 });
  });
});
