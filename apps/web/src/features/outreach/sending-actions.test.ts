// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addRoleSendingMailbox: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  campaignReleaseRuntimeAvailable: vi.fn(() => false),
  loadCampaignSendingState: vi.fn(),
  launchCampaign: vi.fn(),
  redirect: vi.fn(),
  requestSendingOrderCheck: vi.fn(),
  requireActiveMember: vi.fn(),
  retireRoleSending: vi.fn(),
  revalidatePath: vi.fn(),
  setupRoleSending: vi.fn(),
  updateSendingInboxIdentity: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/features/outreach/campaign-runtime-availability.server", () => ({
  campaignReleaseRuntimeAvailable: mocks.campaignReleaseRuntimeAvailable,
}));

vi.mock("@provena/application", () => ({
  addRoleSendingMailbox: mocks.addRoleSendingMailbox,
  launchCampaign: mocks.launchCampaign,
  retireRoleSending: mocks.retireRoleSending,
  setupRoleSending: mocks.setupRoleSending,
  updateSendingInboxIdentity: mocks.updateSendingInboxIdentity,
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
  addRoleSendingMailboxAction,
  checkSendingDomainAction,
  launchCampaignAction,
  retireRoleSendingAction,
  setupRoleSendingAction,
  updateSendingInboxIdentityAction,
} from "./sending-actions";

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000301";
const idempotencyKey = "00000000-0000-4000-8000-000000000401";
const database = Object.freeze({
  close: mocks.close,
  loadCampaignSendingState: mocks.loadCampaignSendingState,
});
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

describe("the campaign launch action", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.createDatabase.mockReset();
    mocks.launchCampaign.mockReset();
    mocks.loadCampaignSendingState.mockReset();
    mocks.campaignReleaseRuntimeAvailable.mockReturnValue(false);
  });

  it("fails closed before opening the database while the release runtime is unavailable", async () => {
    const form = new FormData();
    form.append("campaignId", "00000000-0000-4000-8000-000000000501");
    form.append("lockVersion", "0");
    form.append("roleId", roleId);

    await expect(
      launchCampaignAction(idleSendingMutationState, form),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.launchCampaign).not.toHaveBeenCalled();
  });

  it.each([
    [
      {
        kind: "available",
        value: {
          campaignId: "00000000-0000-4000-8000-000000000501",
          sendingApprovalRecorded: false,
        },
      },
      "sending-approval-required",
    ],
    [
      {
        kind: "available",
        value: { campaignId: roleId, sendingApprovalRecorded: true },
      },
      "not-found",
    ],
    [{ kind: "unavailable" }, "unavailable"],
  ])(
    "refuses a direct launch without matching readable approval",
    async (readiness, code) => {
      mocks.campaignReleaseRuntimeAvailable.mockReturnValue(true);
      mocks.createDatabase.mockReturnValue(database);
      mocks.loadCampaignSendingState.mockResolvedValue(readiness);
      const form = new FormData();
      form.set("campaignId", "00000000-0000-4000-8000-000000000501");
      form.set("lockVersion", "0");
      form.set("roleId", roleId);
      await expect(
        launchCampaignAction(idleSendingMutationState, form),
      ).resolves.toEqual({ status: "error", code });
      expect(mocks.loadCampaignSendingState).toHaveBeenCalledWith({
        actorMemberId,
        actorAuthUserId,
        roleId,
      });
      expect(mocks.launchCampaign).not.toHaveBeenCalled();
    },
  );

  it("passes a matching approved campaign to the existing launch command", async () => {
    mocks.campaignReleaseRuntimeAvailable.mockReturnValue(true);
    mocks.createDatabase.mockReturnValue(database);
    const campaignId = "00000000-0000-4000-8000-000000000501";
    mocks.loadCampaignSendingState.mockResolvedValue({
      kind: "available",
      value: { campaignId, sendingApprovalRecorded: true },
    });
    mocks.launchCampaign.mockResolvedValue({
      ok: false,
      error: { code: "not_found" },
    });
    const form = new FormData();
    form.set("campaignId", campaignId);
    form.set("lockVersion", "0");
    form.set("roleId", roleId);
    await launchCampaignAction(idleSendingMutationState, form);
    expect(mocks.launchCampaign).toHaveBeenCalledWith(
      database,
      expect.objectContaining({ actorMemberId, actorAuthUserId, campaignId }),
    );
  });
});

function inbox(overrides: Record<string, unknown> = {}) {
  return {
    firstName: "Sarah",
    lastName: "Chen",
    localPart: "sarah",
    title: "Head of Talent",
    ...overrides,
  };
}

function setupForm(inboxes: readonly Record<string, unknown>[]): FormData {
  const form = new FormData();
  form.append("domainName", "warpcareers.com");
  form.append("forwardingDomain", "warp.example.test");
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
            title: "Head of Talent",
          },
        ],
      }),
    );
  });

  it.each([
    [
      "https://Jobs.Example.test/Careers?Team=Product#Openings",
      "https://jobs.example.test/Careers?Team=Product#Openings",
    ],
    ["jobs.example.test/careers", "https://jobs.example.test/careers"],
    [
      "http://Jobs.Example.test:8080/careers",
      "http://jobs.example.test:8080/careers",
    ],
    ["talent.example.test", "talent.example.test"],
  ])(
    "preserves forwarding %s in simulation and durable intent",
    async (input, normalized) => {
      const form = setupForm([inbox()]);
      form.set("forwardingDomain", input);
      await setupRoleSendingAction(idleSendingMutationState, form);
      expect(mocks.requestSendingOrderCheck).toHaveBeenCalledWith(
        expect.objectContaining({ forwardingDomain: normalized }),
        expect.any(String),
      );
      expect(mocks.setupRoleSending).toHaveBeenCalledWith(
        database,
        expect.objectContaining({ forwardingDomain: normalized }),
      );
    },
  );

  it.each([
    "",
    "ftp://client.example.test/careers",
    "https://user:password@client.example.test",
    "localhost",
    "warpcareers.com",
    "https://warpcareers.com/careers?source=outreach#jobs",
  ])(
    "refuses unusable forwarding %s before simulation or a write",
    async (forwardingDomain) => {
      mocks.createDatabase.mockClear();
      const form = setupForm([inbox()]);
      form.set("forwardingDomain", forwardingDomain);
      await expect(
        setupRoleSendingAction(idleSendingMutationState, form),
      ).resolves.toEqual({
        code: "invalid-forwarding-domain",
        status: "error",
      });
      expect(mocks.requestSendingOrderCheck).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.setupRoleSending).not.toHaveBeenCalled();
    },
  );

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
      forwardingDomain: "warp.example.test",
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
          title: "Head of Talent",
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
    [
      { outcome: "suggestions", suggestions: ["warphiring.com"] },
      { outcome: "unverified" },
    ],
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

describe("the add mailbox action", () => {
  function addForm(overrides: Record<string, string> = {}): FormData {
    const fields: Record<string, string> = {
      firstName: "Ana",
      idempotencyKey,
      lastName: "Diaz",
      localPart: "ana",
      roleId,
      title: "Recruiting Lead",
      ...overrides,
    };
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) {
      form.append(name, value);
    }
    return form;
  }

  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
    mocks.redirect.mockReset();
    mocks.revalidatePath.mockReset();
    mocks.addRoleSendingMailbox.mockReset();
    mocks.addRoleSendingMailbox.mockResolvedValue({
      ok: true,
      outcome: "added",
    });
  });

  it("carries the mailbox to the command and revalidates the tab", async () => {
    const result = await addRoleSendingMailboxAction(
      idleSendingMutationState,
      addForm({ firstName: " Ana ", lastName: "Diaz " }),
    );

    expect(result).toEqual({ code: "mailbox-added", status: "success" });
    expect(mocks.addRoleSendingMailbox).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        actorAuthUserId,
        actorMemberId,
        firstName: "Ana",
        idempotencyKey,
        lastName: "Diaz",
        localPart: "ana",
        roleId,
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/outreach`,
    );
  });

  it("sends a refused Member to the not-authorized route", async () => {
    mocks.addRoleSendingMailbox.mockResolvedValue({
      error: { code: "outreach_forbidden", kind: "forbidden" },
      ok: false,
    });

    await addRoleSendingMailboxAction(idleSendingMutationState, addForm());

    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it.each([
    ["a blank last name", { lastName: "   " }, "lastName"],
    ["a blank first name", { firstName: "" }, "firstName"],
    ["a blank title", { title: "" }, "title"],
    ["a blank address", { localPart: "" }, "localPart"],
  ])(
    "refuses %s as a field error before reaching the database",
    async (_label, overrides, field) => {
      const result = await addRoleSendingMailboxAction(
        idleSendingMutationState,
        addForm(overrides),
      );

      expect(result).toEqual({
        code: "invalid-inbox-fields",
        inboxFields: [{ field, position: 1 }],
        status: "error",
      });
      expect(mocks.addRoleSendingMailbox).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  // A form carrying a field the action does not read is a stale or handcrafted
  // client, and it is refused as a whole rather than mapped onto a field.
  it("refuses a form carrying a field it does not read", async () => {
    const form = addForm();
    form.append("domainName", "warprecruiting.com");

    const result = await addRoleSendingMailboxAction(
      idleSendingMutationState,
      form,
    );

    expect(result).toEqual({ code: "invalid-order", status: "error" });
    expect(mocks.addRoleSendingMailbox).not.toHaveBeenCalled();
  });

  it.each([
    ["outreach_role_not_found", "not-found"],
    ["domain_not_ready", "domain-not-ready"],
    ["local_part_taken", "local-part-taken"],
    ["too_many_inboxes", "too-many-inboxes"],
    ["inbox_local_part_invalid", "inbox-local-part-invalid"],
    ["invalid_order_request", "invalid-order"],
  ] as const)("maps the %s refusal to %s", async (code, expected) => {
    mocks.addRoleSendingMailbox.mockResolvedValue({
      error: { code, kind: "conflict" },
      ok: false,
    });

    const result = await addRoleSendingMailboxAction(
      idleSendingMutationState,
      addForm(),
    );

    expect(result).toEqual({ code: expected, status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("reports an unreachable database as unavailable", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no database");
    });

    const result = await addRoleSendingMailboxAction(
      idleSendingMutationState,
      addForm(),
    );

    expect(result).toEqual({ code: "unavailable", status: "error" });
  });
});

const sendingInboxId = "00000000-0000-4000-8000-000000000501";

function editForm(overrides: Record<string, string> = {}): FormData {
  const form = new FormData();
  const fields: Record<string, string> = {
    expectedFirstName: "Sarah",
    expectedLastName: "Chen",
    expectedTitle: "Head of Talent",
    firstName: "Sarah",
    lastName: "Chen",
    roleId,
    sendingInboxId,
    title: "Head of Talent",
    ...overrides,
  };
  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  return form;
}

describe("the edit mailbox identity action", () => {
  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReset();
    mocks.createDatabase.mockReturnValue(database);
    mocks.redirect.mockReset();
    mocks.revalidatePath.mockReset();
    mocks.updateSendingInboxIdentity.mockReset();
    mocks.updateSendingInboxIdentity.mockResolvedValue({ ok: true });
  });

  it("carries the person to the command and revalidates the tab", async () => {
    const result = await updateSendingInboxIdentityAction(
      idleSendingMutationState,
      editForm({ firstName: " Sarah ", lastName: "Chen-Okafor " }),
    );

    expect(result).toEqual({ code: "identity-updated", status: "success" });
    expect(mocks.updateSendingInboxIdentity).toHaveBeenCalledWith(database, {
      actorAuthUserId,
      actorMemberId,
      correlationId: expect.stringMatching(uuidPattern) as unknown,
      expectedFirstName: "Sarah",
      expectedLastName: "Chen",
      expectedTitle: "Head of Talent",
      firstName: "Sarah",
      lastName: "Chen-Okafor",
      sendingInboxId,
      title: "Head of Talent",
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/outreach`,
    );
  });

  it("sends a refused Member to the not-authorized route", async () => {
    mocks.updateSendingInboxIdentity.mockResolvedValue({
      error: { code: "outreach_forbidden", kind: "forbidden" },
      ok: false,
    });

    await updateSendingInboxIdentityAction(
      idleSendingMutationState,
      editForm(),
    );

    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it.each([
    ["a blank first name", { firstName: "  " }, "firstName"],
    ["a blank last name", { lastName: "" }, "lastName"],
    ["a blank title", { title: "" }, "title"],
  ])(
    "refuses %s as a field error before reaching the database",
    async (_label, overrides, field) => {
      const result = await updateSendingInboxIdentityAction(
        idleSendingMutationState,
        editForm(overrides),
      );

      expect(result).toEqual({
        code: "invalid-inbox-fields",
        inboxFields: [{ field, position: 1 }],
        status: "error",
      });
      expect(mocks.updateSendingInboxIdentity).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  // The address is not a field this action reads. A handcrafted form carrying
  // one is refused as a whole rather than silently ignored.
  it("refuses a form that tries to change the address", async () => {
    const form = editForm();
    form.append("localPart", "someone-else");

    const result = await updateSendingInboxIdentityAction(
      idleSendingMutationState,
      form,
    );

    expect(result).toEqual({ code: "invalid-order", status: "error" });
    expect(mocks.updateSendingInboxIdentity).not.toHaveBeenCalled();
  });

  // The card hides the control once a mailbox has sent, so this refusal means
  // the first send landed while the dialog was open; revalidating is what
  // replaces the control with the explanation.
  it("revalidates the tab when the mailbox has since sent", async () => {
    mocks.updateSendingInboxIdentity.mockResolvedValue({
      error: { code: "sending_inbox_has_sent", kind: "conflict" },
      ok: false,
    });

    const result = await updateSendingInboxIdentityAction(
      idleSendingMutationState,
      editForm(),
    );

    expect(result).toEqual({ code: "mailbox-has-sent", status: "error" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/outreach`,
    );
  });

  it("revalidates and reports a competing identity edit", async () => {
    mocks.updateSendingInboxIdentity.mockResolvedValue({
      error: { code: "sending_inbox_identity_conflict", kind: "conflict" },
      ok: false,
    });

    const result = await updateSendingInboxIdentityAction(
      idleSendingMutationState,
      editForm(),
    );

    expect(result).toEqual({ code: "mailbox-conflict", status: "error" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/outreach`,
    );
  });

  it.each([
    ["sending_inbox_not_found", "mailbox-not-found"],
    ["invalid_order_request", "invalid-order"],
  ] as const)("maps the %s refusal to %s", async (code, expected) => {
    mocks.updateSendingInboxIdentity.mockResolvedValue({
      error: { code, kind: "not_found" },
      ok: false,
    });

    const result = await updateSendingInboxIdentityAction(
      idleSendingMutationState,
      editForm(),
    );

    expect(result).toEqual({ code: expected, status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("reports an unreachable database as unavailable", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no database");
    });

    const result = await updateSendingInboxIdentityAction(
      idleSendingMutationState,
      editForm(),
    );

    expect(result).toEqual({ code: "unavailable", status: "error" });
  });
});

describe("the retire sending action", () => {
  function retireForm(): FormData {
    const form = new FormData();
    form.append("roleId", roleId);
    return form;
  }

  beforeEach(() => {
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReset();
    mocks.createDatabase.mockReturnValue(database);
    mocks.redirect.mockReset();
    mocks.revalidatePath.mockReset();
    mocks.retireRoleSending.mockReset();
    mocks.retireRoleSending.mockResolvedValue({
      mailboxes: [
        {
          firstName: "Sarah",
          lastName: "Chen",
          localPart: "sarah",
          title: "Head of Talent",
        },
      ],
      ok: true,
    });
  });

  it("returns the retired mailboxes so the dialog can reopen with them", async () => {
    const result = await retireRoleSendingAction(
      idleSendingMutationState,
      retireForm(),
    );

    expect(result).toEqual({
      code: "sending-retired",
      mailboxes: [
        {
          firstName: "Sarah",
          lastName: "Chen",
          localPart: "sarah",
          title: "Head of Talent",
        },
      ],
      status: "success",
    });
    expect(mocks.retireRoleSending).toHaveBeenCalledWith(database, {
      actorAuthUserId,
      actorMemberId,
      correlationId: expect.stringMatching(uuidPattern) as unknown,
      roleId,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/outreach`,
    );
  });

  it("sends a refused Member to the not-authorized route", async () => {
    mocks.retireRoleSending.mockResolvedValue({
      error: { code: "outreach_forbidden", kind: "forbidden" },
      ok: false,
    });

    await retireRoleSendingAction(idleSendingMutationState, retireForm());

    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });

  it("refuses a form carrying a field it does not read", async () => {
    const form = retireForm();
    form.append("domainName", "warpcareers.com");

    const result = await retireRoleSendingAction(
      idleSendingMutationState,
      form,
    );

    expect(result).toEqual({ code: "invalid-order", status: "error" });
    expect(mocks.retireRoleSending).not.toHaveBeenCalled();
  });

  // Both refusals describe a world that has moved on, so the tab is reloaded
  // in each case: the CPL is looking at a card that no longer matches the rows.
  it.each([
    ["nothing_to_retire", "nothing-to-retire"],
    ["role_sending_has_sent", "sending-has-sent"],
  ] as const)("maps the %s refusal to %s", async (code, expected) => {
    mocks.retireRoleSending.mockResolvedValue({
      error: { code, kind: "conflict" },
      ok: false,
    });

    const result = await retireRoleSendingAction(
      idleSendingMutationState,
      retireForm(),
    );

    expect(result).toEqual({ code: expected, status: "error" });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}/outreach`,
    );
  });

  it("maps an absent Role without reloading the tab", async () => {
    mocks.retireRoleSending.mockResolvedValue({
      error: { code: "outreach_role_not_found", kind: "not_found" },
      ok: false,
    });

    const result = await retireRoleSendingAction(
      idleSendingMutationState,
      retireForm(),
    );

    expect(result).toEqual({ code: "not-found", status: "error" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("reports an unreachable database as unavailable", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("no database");
    });

    const result = await retireRoleSendingAction(
      idleSendingMutationState,
      retireForm(),
    );

    expect(result).toEqual({ code: "unavailable", status: "error" });
  });
});
