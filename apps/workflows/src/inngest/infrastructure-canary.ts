import type { Inngest } from "inngest";

export function createInfrastructureCanary(inngest: Inngest) {
  return inngest.createFunction(
    {
      id: "infrastructure-canary",
      name: "Infrastructure canary",
    },
    async ({ step }) =>
      step.run("confirm-runtime", () => ({ status: "ok" as const })),
  );
}
