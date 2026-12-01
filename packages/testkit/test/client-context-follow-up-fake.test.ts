import { describe, expect, it } from "vitest";

import { FakeClientContextFollowUpStore } from "../src/index.js";

const companyId = "10000000-0000-4000-8000-0000000000a1";
const roleId = "10000000-0000-4000-8000-0000000000b1";
const actor = {
  actorMemberId: "10000000-0000-4000-8000-0000000000c1",
  actorAuthUserId: "10000000-0000-4000-8000-0000000000c2",
};
const correlationId = "10000000-0000-4000-8000-0000000000d1";

function setup() {
  const store = new FakeClientContextFollowUpStore();
  const build = store.addBuild({
    companyId,
    roleId: null,
    status: "published",
  });
  return { store, build };
}

function request(store: FakeClientContextFollowUpStore, buildId: string) {
  return store.requestContextFollowUp({
    buildId,
    askCodes: ["company_competitors", "company_overview_product"],
    correlationId,
  });
}

describe("the follow-up fake", () => {
  it("plans only a build that published or ended unchanged and has no later one", async () => {
    const { store, build } = setup();
    await expect(
      store.loadContextFollowUpPlan(build.buildId),
    ).resolves.toMatchObject({ outcome: "loaded", companyId, roleId: null });
    await expect(
      store.loadContextFollowUpPlan("10000000-0000-4000-8000-000000000999"),
    ).resolves.toEqual({ outcome: "not_found" });
    const failed = store.addBuild({
      companyId,
      roleId: null,
      status: "failed",
    });
    await expect(
      store.loadContextFollowUpPlan(failed.buildId),
    ).resolves.toEqual({ outcome: "not_eligible" });
    store.addBuild({
      companyId,
      roleId: null,
      status: "unchanged",
      settledAt: "2099-01-01T00:00:00.000Z",
    });
    await expect(store.loadContextFollowUpPlan(build.buildId)).resolves.toEqual(
      { outcome: "superseded" },
    );
  });

  it("queues one follow-up per build and one open per scope, in catalogue order", async () => {
    const { store, build } = setup();
    const queued = await request(store, build.buildId);
    expect(queued).toMatchObject({
      outcome: "queued",
      askCodes: ["company_overview_product", "company_competitors"],
    });
    await expect(request(store, build.buildId)).resolves.toMatchObject({
      outcome: "already_queued",
    });
    const next = store.addBuild({
      companyId,
      roleId: null,
      status: "published",
      settledAt: "2099-01-01T00:00:00.000Z",
    });
    await expect(request(store, next.buildId)).resolves.toMatchObject({
      outcome: "already_open",
      requestId: queued.outcome === "queued" ? queued.requestId : "",
    });
    expect(store.requests).toHaveLength(1);
  });

  it("queues nothing without a connection and drops asks already waiting", async () => {
    const { store, build } = setup();
    store.setScope({ companyId, roleId: null, hasActiveConnection: false });
    await expect(request(store, build.buildId)).resolves.toEqual({
      outcome: "no_active_connection",
    });
    store.setScope({
      companyId,
      roleId: null,
      asks: [
        {
          askCode: "company_overview_product",
          waitingSince: new Date("2026-11-30T00:00:00.000Z"),
          lastFoundAt: null,
          lastNothingFoundAt: null,
          lastSourceUnavailableAt: null,
          lastDeclinedAt: null,
        },
        {
          askCode: "company_competitors",
          waitingSince: new Date("2026-11-30T00:00:00.000Z"),
          lastFoundAt: null,
          lastNothingFoundAt: null,
          lastSourceUnavailableAt: null,
          lastDeclinedAt: null,
        },
      ],
    });
    await expect(request(store, build.buildId)).resolves.toEqual({
      outcome: "nothing_to_ask",
    });
  });

  it("refuses codes that are not the scope's", async () => {
    const { store, build } = setup();
    await expect(
      store.requestContextFollowUp({
        buildId: build.buildId,
        askCodes: ["role_job_description"],
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
  });

  it("keeps a Member's question in one place and allows one open per scope", async () => {
    const { store } = setup();
    const command = {
      companyId,
      roleId: null,
      questionText: "Why did the last two senior hires leave?",
      correlationId,
    };
    const first = await store.askClientAssistant(actor, command);
    expect(first.outcome).toBe("queued");
    expect(JSON.stringify(first)).not.toContain("senior");
    await expect(
      store.askClientAssistant(actor, command),
    ).resolves.toMatchObject({ outcome: "already_open" });
    await expect(
      store.askClientAssistant(actor, { ...command, roleId }),
    ).resolves.toMatchObject({ outcome: "queued" });
    expect(store.requests.map((entry) => entry.questionText)).toEqual([
      command.questionText,
      command.questionText,
    ]);
    expect(JSON.stringify(store.calls)).not.toContain("senior");
    const status = await store.loadContextFollowUpStatus(actor, {
      companyId,
      roleId: null,
    });
    expect(status).toMatchObject({ outcome: "loaded" });
    if (status.outcome === "loaded") {
      expect(status.memberQuestions).toHaveLength(1);
      expect(status.state.openMemberQuestionId).not.toBeNull();
    }
  });

  it("answers a question from a Company with no connection so the screen can offer the manual path", async () => {
    const { store } = setup();
    store.setScope({ companyId, roleId: null, hasActiveConnection: false });
    await expect(
      store.askClientAssistant(actor, {
        companyId,
        roleId: null,
        questionText: "A question",
        correlationId,
      }),
    ).resolves.toEqual({ outcome: "no_active_connection" });
  });

  it("throws once when told to, so a test can prove a failure is contained", async () => {
    const { store, build } = setup();
    store.failure = "plan";
    await expect(store.loadContextFollowUpPlan(build.buildId)).rejects.toThrow(
      "synthetic database failure",
    );
    await expect(
      store.loadContextFollowUpPlan(build.buildId),
    ).resolves.toMatchObject({ outcome: "loaded" });
  });
});
