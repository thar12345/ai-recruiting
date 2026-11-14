import type { AgentToolFakeJobDescriptionPage } from "@provena/testkit";

/**
 * The job description links the chat browser tests use. The worker that runs a
 * scripted turn answers exactly these, and any other link fails as unreadable,
 * so no browser test reaches the network.
 */
export const readableJobDescriptionUrl =
  "https://jobs.example.test/payments-engineer";
export const unreadableJobDescriptionUrl =
  "https://jobs.example.test/members-only";

export const syntheticJobDescriptionPages: Readonly<
  Record<string, AgentToolFakeJobDescriptionPage>
> = {
  [readableJobDescriptionUrl]: {
    text: "Payments Engineer. Build and run a payments platform. Five years of backend experience.",
  },
  [unreadableJobDescriptionUrl]: { error: "login_required" },
};
