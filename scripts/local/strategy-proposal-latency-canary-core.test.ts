import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  sourcingStrategyAiPolicyV2,
  strategyExpansionProposalRoutesAreGrounded,
  strategyFeedbackReviewProposalRoutesAreGrounded,
  strategyProposalInvocationFitsClaim,
} from "@provena/application";
import {
  validateStrategyExpansionProposal,
  validateStrategyFeedbackReviewProposal,
} from "@provena/domain";

import { parseStrategyProposalLatencyArguments } from "./strategy-proposal-latency-canary.ts";
import {
  buildStrategyExpansionLatencyInput,
  buildStrategyFeedbackReviewLatencyInput,
  distribution,
  nearestRankPercentile,
  reviewedStrategyProposalV6Template,
  runBounded,
  strategyProposalLatencyBaseContent,
  strategyProposalLatencyFeedbackCount,
  strategyProposalLatencyInvocation,
  strategyProposalV6CanaryCases,
} from "./strategy-proposal-latency-canary-core.ts";

const sha256 = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");

test("the latency canary rebuilds both seeded v6 templates from the migration", () => {
  for (const capability of ["expansion", "feedbackReview"] as const) {
    const template = reviewedStrategyProposalV6Template(capability);
    assert.equal(
      sha256(template),
      strategyProposalV6CanaryCases[capability].templateHash,
    );
    assert.ok(template.includes("Compact proposal amendment (v6)"));
  }
});

test("the String AI-sized base Strategy is valid, grounded and unchanged by a no-op", () => {
  const content = strategyProposalLatencyBaseContent();
  assert.deepEqual(
    content.filters.schemaVersion === 3
      ? content.filters.routes?.map((route) => route.kind)
      : null,
    ["ranked", "filtered", "filtered", "company_cohort"],
  );
  assert.equal(content.criteria.items.length, 15);
  const expansion = buildStrategyExpansionLatencyInput();
  assert.equal(
    strategyExpansionProposalRoutesAreGrounded(expansion, content),
    true,
  );
  assert.equal(
    validateStrategyExpansionProposal(expansion, {
      afterState: content,
      changedBlocks: [],
      reason: "Keep the current Strategy.",
      schemaVersion: 1,
      sourceReferences: [
        { sourceKey: "qualifiedCount", sourceKind: "aggregate" },
      ],
      warnings: [],
    }).kind,
    "no_change",
  );
  const review = buildStrategyFeedbackReviewLatencyInput();
  assert.equal(
    review.feedbackInputs.length,
    strategyProposalLatencyFeedbackCount,
  );
  assert.equal(
    new Set(review.feedbackInputs.map((input) => input.feedbackEventId)).size,
    strategyProposalLatencyFeedbackCount,
  );
  assert.equal(
    strategyFeedbackReviewProposalRoutesAreGrounded(review, content),
    true,
  );
  assert.equal(
    validateStrategyFeedbackReviewProposal(review, {
      afterState: content,
      changedBlocks: [],
      reason: "Keep the current Strategy.",
      schemaVersion: 1,
      sourceFeedbackEventIds: [review.feedbackInputs[0]!.feedbackEventId],
      warnings: [],
    }).kind,
    "no_change",
  );
});

test("v6 execution sends exactly the V2 policy limits, which fit the claim", () => {
  for (const capability of ["expansion", "feedbackReview"] as const) {
    const v6 = strategyProposalLatencyInvocation(capability, "v6");
    assert.deepEqual(
      [v6.maximumOutputTokens, v6.timeoutMilliseconds],
      [
        sourcingStrategyAiPolicyV2.outputTokenMaximum,
        sourcingStrategyAiPolicyV2.requestTimeoutMilliseconds,
      ],
    );
    assert.equal(
      strategyProposalInvocationFitsClaim(v6.timeoutMilliseconds),
      true,
    );
    const v5 = strategyProposalLatencyInvocation(capability, "v5");
    assert.deepEqual(
      [v5.maximumOutputTokens, v5.timeoutMilliseconds],
      [4_000, 30_000],
    );
  }
});

test("production execution refuses measurement overrides", () => {
  assert.equal(
    parseStrategyProposalLatencyArguments([
      "--execute",
      "--capability",
      "expansion",
      "--effort",
      "minimal",
    ]),
    null,
  );
  assert.equal(
    parseStrategyProposalLatencyArguments([
      "--execute",
      "--capability",
      "feedbackReview",
      "--max-output-tokens",
      "32000",
    ]),
    null,
  );
  assert.deepEqual(
    parseStrategyProposalLatencyArguments([
      "--execute",
      "--capability",
      "feedbackReview",
      "--samples",
      "3",
    ]),
    {
      capability: "feedbackReview",
      concurrency: 2,
      mode: "execute",
      overrides: { effort: null, maxOutputTokens: null },
      prompt: "v6",
      samples: 3,
    },
  );
  assert.equal(
    parseStrategyProposalLatencyArguments([
      "--diagnose",
      "--capability",
      "expansion",
      "--samples",
      "21",
    ]),
    null,
  );
});

test("distributions use nearest-rank percentiles and bounded runs keep order", async () => {
  assert.equal(nearestRankPercentile([], 95), null);
  assert.equal(nearestRankPercentile([40, 10, 30, 20], 50), 20);
  assert.equal(nearestRankPercentile([40, 10, 30, 20], 95), 40);
  assert.deepEqual(distribution([3, 1, 2]), {
    count: 3,
    max: 3,
    min: 1,
    p50: 2,
    p90: 3,
    p95: 3,
  });
  let active = 0;
  let peak = 0;
  const order = await runBounded(5, 2, async (index) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolveTask) => setImmediate(resolveTask));
    active -= 1;
    return index;
  });
  assert.deepEqual(order, [0, 1, 2, 3, 4]);
  assert.equal(peak, 2);
});
