// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it } from "vitest";

import { createInfrastructureCanary } from "./infrastructure-canary";

describe("workflow infrastructure canary", () => {
  it("completes without a product event or payload", async () => {
    const infrastructureCanary = createInfrastructureCanary(
      new Inngest({ id: "provena-workflows-test", isDev: true }),
    );
    const engine = new InngestTestEngine({
      function: infrastructureCanary,
    });

    const result = await engine.execute();

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({ status: "ok" });
    expect(result.ctx.event.name).toBe("inngest/function.invoked");
    expect(result.ctx.event.data).toEqual({});
  });
});
