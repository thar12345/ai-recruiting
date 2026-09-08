import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ retryEnrichmentBatchAction: vi.fn() }));
vi.mock("@/features/outreach/enrichment-actions", () => ({
  retryEnrichmentBatchAction: mocks.retryEnrichmentBatchAction,
}));

import {
  enrichmentBatchFixture,
  enrichmentRetryableBatchFixture,
  membersBatchId,
  membersRoleId,
} from "@/test/members-fixture";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  projectEnrichmentBatch,
  type EnrichmentBatchView,
} from "../enrichment-facet";
import type { MembersBatchView } from "../members-view-model";
import { EnrichmentRetry } from "./enrichment-retry";

const confirmedAt = "2026-09-07T11:40:00.000Z";

function batch(enrichment: EnrichmentBatchView | null): MembersBatchView {
  return {
    id: membersBatchId,
    confirmedAt,
    publishedByName: "Synthetic Member",
    publishedCount: 3,
    dismissed: false,
    counts: [],
    exclusions: [],
    enrichment,
  };
}
const allowed = projectEnrichmentBatch(
  enrichmentRetryableBatchFixture({
    kind: "allowed",
    expectedGeneration: 4,
    reasonCode: null,
    retryAfter: null,
  }),
);

function renderRetry(
  view: MembersBatchView,
  enrichmentAvailable = true,
): HTMLElement {
  const { container } = renderWithIntl(
    <EnrichmentRetry
      batch={view}
      roleId={membersRoleId}
      enrichmentAvailable={enrichmentAvailable}
    />,
  );
  return container;
}

beforeEach(() => {
  mocks.retryEnrichmentBatchAction.mockReset();
});

describe("availability", () => {
  it("renders nothing when Enrichment is unavailable to Publish", () => {
    expect(renderRetry(batch(allowed), false)).toBeEmptyDOMElement();
  });

  it("says so when Enrichment is readable but names no state for this batch", () => {
    renderRetry(batch(null));
    expect(
      screen.getByText("Enrichment work state unavailable for this batch"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Retry enrichment/u }),
    ).not.toBeInTheDocument();
  });
});

describe("eligibility", () => {
  it("offers Retry with a batch-specific accessible name", () => {
    renderRetry(batch(allowed));
    expect(
      screen.getByRole("button", {
        name: "Retry enrichment for the Sep 7, 2026, 11:40 AM UTC batch",
      }),
    ).toHaveTextContent("Retry batch");
  });

  it("posts the exact expected generation the facet supplied", () => {
    const container = renderRetry(batch(allowed));
    expect(
      container.querySelector('input[name="expectedGeneration"]'),
    ).toHaveValue("4");
    expect(container.querySelector('input[name="batchId"]')).toHaveValue(
      membersBatchId,
    );
    expect(container.querySelector('input[name="roleId"]')).toHaveValue(
      membersRoleId,
    );
  });

  it("shows a deferred batch's server-supplied time and no button", () => {
    renderRetry(
      batch(
        projectEnrichmentBatch(
          enrichmentRetryableBatchFixture({
            kind: "after",
            expectedGeneration: 2,
            reasonCode: "retry_budget",
            retryAfter: "2026-09-07T13:00:00.000Z",
          }),
        ),
      ),
    );
    expect(
      screen.getByText("Retry available after Sep 7, 2026, 1:00 PM UTC."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("states what a blocked batch is doing without inventing a time", () => {
    renderRetry(
      batch(
        projectEnrichmentBatch(
          enrichmentBatchFixture({
            retryEligibility: {
              kind: "unavailable",
              expectedGeneration: 2,
              reasonCode: "batch_in_progress",
              retryAfter: null,
            },
          }),
        ),
      ),
    );
    expect(screen.getByText("Finishing this batch.")).toBeInTheDocument();
    expect(screen.queryByText(/after/u)).not.toBeInTheDocument();
  });

  it("renders a halt with its stored reason and time", () => {
    renderRetry(
      batch(
        projectEnrichmentBatch(
          enrichmentBatchFixture({
            halt: {
              reasonCode: "provider_credits_exhausted",
              haltedAt: "2026-09-07T11:55:00.000Z",
            },
          }),
        ),
      ),
    );
    expect(
      screen.getByText(
        "Enrichment stopped Sep 7, 2026, 11:55 AM UTC · The Crust Data account has no credits left",
      ),
    ).toBeInTheDocument();
  });
});

describe("outcomes", () => {
  function submit(container: HTMLElement) {
    fireEvent.click(screen.getByRole("button", { name: /Retry enrichment/u }));
    return container;
  }

  it("announces a queued retry politely", async () => {
    mocks.retryEnrichmentBatchAction.mockResolvedValue({
      status: "success",
      request: {
        roleId: membersRoleId,
        batchId: membersBatchId,
        expectedGeneration: 4,
        idempotencyKey: "key",
      },
      generation: 5,
      requestOutboxId: "00000000-0000-4000-8000-000000000601",
      retriedCount: 3,
      replayed: false,
    });
    submit(renderRetry(batch(allowed)));
    const status = await screen.findByRole("status", { name: "Retry status" });
    await waitFor(() =>
      expect(status).toHaveTextContent("Retry queued for 3 candidates."),
    );
  });

  it("says a replayed retry was already queued", async () => {
    mocks.retryEnrichmentBatchAction.mockResolvedValue({
      status: "success",
      request: {
        roleId: membersRoleId,
        batchId: membersBatchId,
        expectedGeneration: 4,
        idempotencyKey: "key",
      },
      generation: 5,
      requestOutboxId: "00000000-0000-4000-8000-000000000601",
      retriedCount: 1,
      replayed: true,
    });
    submit(renderRetry(batch(allowed)));
    await waitFor(() =>
      expect(
        screen.getByText("This retry was already queued for 1 candidate."),
      ).toBeInTheDocument(),
    );
  });

  it("sends a reader to the current state rather than inviting a futile resubmit", async () => {
    mocks.retryEnrichmentBatchAction.mockResolvedValue({
      status: "unconfirmed",
      request: {
        roleId: membersRoleId,
        batchId: membersBatchId,
        expectedGeneration: 4,
        idempotencyKey: "00000000-0000-4000-8000-0000000009ff",
      },
    });
    submit(renderRetry(batch(allowed)));
    await waitFor(() =>
      expect(
        screen.getByText(
          "We could not confirm whether the retry was queued. Refresh members to see this batch's current state before trying again.",
        ),
      ).toBeInTheDocument(),
    );
  });

  it("keeps the exact submitted key after an unconfirmed answer", async () => {
    mocks.retryEnrichmentBatchAction.mockResolvedValue({
      status: "unconfirmed",
      request: {
        roleId: membersRoleId,
        batchId: membersBatchId,
        expectedGeneration: 4,
        idempotencyKey: "00000000-0000-4000-8000-0000000009ff",
      },
    });
    const container = submit(renderRetry(batch(allowed)));
    await waitFor(() =>
      expect(
        container.querySelector('input[name="idempotencyKey"]'),
      ).toHaveValue("00000000-0000-4000-8000-0000000009ff"),
    );
  });

  it("mints a new identity only after a confirmed retry", async () => {
    const container = renderRetry(batch(allowed));
    const first = container
      .querySelector('input[name="idempotencyKey"]')
      ?.getAttribute("value");
    mocks.retryEnrichmentBatchAction.mockResolvedValue({
      status: "success",
      request: {
        roleId: membersRoleId,
        batchId: membersBatchId,
        expectedGeneration: 4,
        idempotencyKey: first ?? "",
      },
      generation: 5,
      requestOutboxId: "00000000-0000-4000-8000-000000000601",
      retriedCount: 1,
      replayed: false,
    });
    submit(container);
    await waitFor(() =>
      expect(
        container.querySelector('input[name="idempotencyKey"]'),
      ).not.toHaveValue(first ?? ""),
    );
  });

  it("reports a stale generation as a refresh, not a failure to retry", async () => {
    mocks.retryEnrichmentBatchAction.mockResolvedValue({
      status: "error",
      code: "stale_generation",
      request: {
        roleId: membersRoleId,
        batchId: membersBatchId,
        expectedGeneration: 4,
        idempotencyKey: "key",
      },
    });
    submit(renderRetry(batch(allowed)));
    await waitFor(() =>
      expect(
        screen.getByText(
          "This batch has changed. Refresh members before retrying.",
        ),
      ).toBeInTheDocument(),
    );
  });

  it("shows a rolling-budget boundary the command supplied", async () => {
    mocks.retryEnrichmentBatchAction.mockResolvedValue({
      status: "waiting",
      code: "retry_after",
      nextEligibleAt: "2026-09-07T13:30:00.000Z",
      request: {
        roleId: membersRoleId,
        batchId: membersBatchId,
        expectedGeneration: 4,
        idempotencyKey: "key",
      },
    });
    submit(renderRetry(batch(allowed)));
    await waitFor(() =>
      expect(
        screen.getByText(
          "This batch can be retried after Sep 7, 2026, 1:30 PM UTC.",
        ),
      ).toBeInTheDocument(),
    );
  });

  it("invents no time for a recovering batch", async () => {
    mocks.retryEnrichmentBatchAction.mockResolvedValue({
      status: "waiting",
      code: "recovering",
      nextEligibleAt: null,
      request: {
        roleId: membersRoleId,
        batchId: membersBatchId,
        expectedGeneration: 4,
        idempotencyKey: "key",
      },
    });
    submit(renderRetry(batch(allowed)));
    await waitFor(() =>
      expect(
        screen.getByText(
          "This batch is recovering. Refresh members to check its progress.",
        ),
      ).toBeInTheDocument(),
    );
  });
});
