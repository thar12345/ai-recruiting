// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import { createRefreshCompanyBrains } from "./refresh-company-brains.js";

const correlationId = "00000000-0000-4000-8000-000000000001";

describe("Company Brain refresh scheduler", () => {
  it("enqueues a bounded batch without invoking generation", async () => {
    const enqueueDueCompanyBrainRefreshes = vi.fn().mockResolvedValue([]);
    const function_ = createRefreshCompanyBrains(
      new Inngest({ id: "company-brain-refresh-test", isDev: true }),
      { enqueueDueCompanyBrainRefreshes },
      { correlationId: () => correlationId },
    );
    const result = await new InngestTestEngine({ function: function_ }).execute(
      {
        events: [
          { data: { cron: "17 2 * * *" }, name: "inngest/scheduled.timer" },
        ],
      },
    );
    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ enqueued_count: 0 });
    expect(enqueueDueCompanyBrainRefreshes).toHaveBeenCalledWith({
      batchSize: 25,
      correlationId,
    });
  });
});
