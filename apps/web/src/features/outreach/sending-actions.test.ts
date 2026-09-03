// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  redirect: vi.fn(),
  requestSendingOrderCheck: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  setupRoleSending: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/application", () => ({
  launchCampaign: vi.fn(),
  setupRoleSending: mocks.setupRoleSending,
}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));

vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

vi.mock("@/lib/workflows/sending-orders-client", () => ({
  requestSendingOrderCheck: mocks.requestSendingOrderCheck,
}));

import { idleSendingMutationState } from "./sending-action-state";
import {
  checkSendingDomainAction,
  setupRoleSendingAction,
} from "./sending-actions";

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000301";
const idempotencyKey = "00000000-0000-4000-8000-000000000401";
const database = Object.freeze({ close: mocks.close });
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function inbox(overrides: Record<string, unknown> = {}) {
  return {
    firstName: "Sarah",
    lastName: "Chen",
    localPart: "sarah",
    signatureText: "Sarah Chen, Head of Talent",
    ...overrides,
  };
}

function setupForm(inboxes: readonly Record<string, unknown>[]): FormData {
  const form = new FormData();
  form.append("domainName", "warpcareers.com");
  form.append("idempotencyKey", idempotencyKey);
  form.append("inboxes", JSON.stringify(inboxes));
  form.append("roleId", roleId);
  return form;
}

describe("the setup sending action", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
    mocks.setupRoleSending.mockReset();
    mocks.setupRoleSending.mockResolvedValue({ ok: true, outcome: "set_up" });
    mocks.requestSendingOrderCheck.mockReset();
    mocks.requestSendingOrderCheck.mockResolvedValue({ outcome: "valid" });
  });

  it("passes both names through to the command trimmed", async () => {
    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox({ firstName: " Sarah ", lastName: "Chen " })]),
    );

    expect(result).toEqual({
      code: "domain-ordered",
      note: null,
      status: "success",
    });
    expect(mocks.setupRoleSending).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        inboxes: [
          {
            firstName: "Sarah",
            lastName: "Chen",
            localPart: "sarah",
            signatureText: "Sarah Chen, Head of Talent",
          },
        ],
      }),
    );
  });

  // The simulation is the only provider contact, and it happens before the
  // command opens a database connection rather than inside it.
  it("simulates the whole order before the database command", async () => {
    const order: string[] = [];
    mocks.requestSendingOrderCheck.mockImplementation(async () => {
      order.push("simulate");
      return { outcome: "valid" };
    });
    mocks.createDatabase.mockImplementation(() => {
      order.push("database");
      return database;
    });

    await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox(), inbox({ localPart: "priya" })]),
    );

    expect(order).toEqual(["simulate", "database"]);
    const [request, correlationId] =
      mocks.requestSendingOrderCheck.mock.calls[0]!;
    expect(request).toEqual({
      domainName: "warpcareers.com",
      mailboxes: [
        { firstName: "Sarah", lastName: "Chen", localPart: "sarah" },
        { firstName: "Sarah", lastName: "Chen", localPart: "priya" },
      ],
      mode: "simulate",
      product: "google",
    });
    expect(correlationId).toMatch(uuidPattern);
    // The same id ties the provider answer to the row it led to.
    expect(mocks.setupRoleSending).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ correlationId }),
    );
    expect(JSON.stringify(request)).not.toContain("Head of Talent");
  });

  it("maps a refused mailbox onto its row and writes nothing", async () => {
    mocks.requestSendingOrderCheck.mockResolvedValue({
      mailboxReasons: [
        { localPart: "priya", reason: "last_name_required" },
        { localPart: "nobody", reason: "other" },
      ],
      outcome: "invalid",
      reason: "mailbox_invalid",
    });

    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox(), inbox({ localPart: "priya" })]),
    );

    expect(result).toEqual({
      code: "order-refused",
      mailboxes: [{ position: 2, reason: "last_name_required" }],
      reason: "mailbox_invalid",
      status: "error",
    });
    expect(mocks.setupRoleSending).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("reports a taken domain from the simulation and writes nothing", async () => {
    mocks.requestSendingOrderCheck.mockResolvedValue({
      mailboxReasons: [],
      outcome: "invalid",
      reason: "domain_unavailable",
    });

    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox()]),
    );

    expect(result).toEqual({
      code: "order-refused",
      mailboxes: [],
      reason: "domain_unavailable",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  // The worker checks again when it places the order, so an outage costs the
  // CPL a note rather than the setup.
  it("records the order with a note when the simulation is unverified", async () => {
    mocks.requestSendingOrderCheck.mockResolvedValue({
      outcome: "unverified",
      reason: "provider_unavailable",
    });

    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox()]),
    );

    expect(result).toEqual({
      code: "domain-ordered",
      note: "confirmed_at_order",
      status: "success",
    });
    expect(mocks.setupRoleSending).toHaveBeenCalledTimes(1);
  });

  it("refuses a mailbox address the provider request cannot carry", async () => {
    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox(), inbox({ localPart: "pri ya" })]),
    );

    expect(result).toEqual({
      code: "invalid-inbox-fields",
      inboxFields: [{ field: "localPart", position: 2 }],
      status: "error",
    });
    expect(mocks.requestSendingOrderCheck).not.toHaveBeenCalled();
    expect(mocks.setupRoleSending).not.toHaveBeenCalled();
  });

  // The sending provider refuses the whole order on a blank last name, so the
  // refusal names the row and the field rather than reading as a server fault.
  it("refuses a blank last name as a field error naming the row", async () => {
    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox(), inbox({ lastName: "   ", localPart: "priya" })]),
    );

    expect(result).toEqual({
      code: "invalid-inbox-fields",
      inboxFields: [{ field: "lastName", position: 2 }],
      status: "error",
    });
    expect(mocks.requestSendingOrderCheck).not.toHaveBeenCalled();
    expect(mocks.setupRoleSending).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a first name the mailbox could not store", async () => {
    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([inbox({ firstName: "S".repeat(61) })]),
    );

    expect(result).toEqual({
      code: "invalid-inbox-fields",
      inboxFields: [{ field: "firstName", position: 1 }],
      status: "error",
    });
    expect(mocks.setupRoleSending).not.toHaveBeenCalled();
  });

  // A row that still carries the old single display name is a stale client,
  // not a mailbox; it is refused as a whole rather than mapped onto a field.
  it("refuses a mailbox row shaped for the old display name", async () => {
    const result = await setupRoleSendingAction(
      idleSendingMutationState,
      setupForm([
        {
          localPart: "sarah",
          senderDisplayName: "Sarah Chen",
          signatureText: "Sarah",
        },
      ]),
    );

    expect(result).toMatchObject({ status: "error" });
    expect(mocks.setupRoleSending).not.toHaveBeenCalled();
  });
});

describe("the domain check action", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.requestSendingOrderCheck.mockReset();
  });

  it("asks the workflows app about the normalized domain", async () => {
    mocks.requestSendingOrderCheck.mockResolvedValue({
      outcome: "taken",
      suggestions: ["warphiring.com", "warptalent.org"],
    });

    const result = await checkSendingDomainAction(" WarpCareers.com ");

    expect(result).toEqual({
      outcome: "taken",
      suggestions: ["warphiring.com", "warptalent.org"],
    });
    expect(mocks.requireActiveMember).toHaveBeenCalledTimes(1);
    const [request, correlationId] =
      mocks.requestSendingOrderCheck.mock.calls[0]!;
    expect(request).toEqual({ domainName: "warpcareers.com", mode: "domain" });
    expect(correlationId).toMatch(uuidPattern);
  });

  it.each([
    [{ outcome: "available" }, { outcome: "available" }],
    [{ outcome: "restricted" }, { outcome: "restricted" }],
    [
      { outcome: "unverified", reason: "not_configured" },
      { outcome: "unverified" },
    ],
    // A simulation verdict answers a question this action did not ask.
    [{ outcome: "valid" }, { outcome: "unverified" }],
  ])("maps %o to %o", async (response, expected) => {
    mocks.requestSendingOrderCheck.mockResolvedValue(response);

    expect(await checkSendingDomainAction("warpcareers.com")).toEqual(expected);
  });

  it("refuses a malformed domain without asking anyone", async () => {
    expect(await checkSendingDomainAction("https://warp")).toEqual({
      outcome: "invalid",
    });
    expect(await checkSendingDomainAction(42)).toEqual({ outcome: "invalid" });
    expect(mocks.requestSendingOrderCheck).not.toHaveBeenCalled();
  });

  it("requires an active Member before asking anything", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(checkSendingDomainAction("warpcareers.com")).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    expect(mocks.requestSendingOrderCheck).not.toHaveBeenCalled();
  });
});
