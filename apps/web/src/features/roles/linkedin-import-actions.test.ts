// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

import { sourcingChecklistSpecV2Schema } from "@provena/contracts";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingWorkspace: vi.fn(),
  redirect: vi.fn(),
  refresh: vi.fn(),
  refusesOldSourcingWrite: vi.fn(),
  requestLinkedInImport: vi.fn(),
  requireActiveMember: vi.fn(),
  scheduleCommittedOutboxWake: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ refresh: mocks.refresh }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/features/roles/old-sourcing-write-guard", () => ({
  oldSourcingWriteRefusal: Object.freeze({
    code: "unavailable",
    status: "error",
  }),
  refusesOldSourcingWrite: mocks.refusesOldSourcingWrite,
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleCommittedOutboxWake,
}));

import { importLinkedInProfilesAction } from "./linkedin-import-actions";
import { idleLinkedInImportActionState } from "./linkedin-import-action-state";

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const roleId = "00000000-0000-4000-8000-000000000301";
const versionId = "00000000-0000-4000-8000-000000000401";
const strategyId = "00000000-0000-4000-8000-000000000501";
const idempotencyKey = "00000000-0000-4000-8000-000000000601";
const importId = "00000000-0000-4000-8000-000000000701";
const outboxEventId = "00000000-0000-4000-8000-000000000801";

const spec = sourcingChecklistSpecV2Schema.parse({
  definitions: [],
  kind: "checklist",
  notes: { answers: [], assumptions: [] },
  queryPlan: {
    schemaVersion: 1,
    variants: [{ numResults: 10, query: "founding account executives" }],
  },
  ranking: [],
  requirements: [],
  schemaVersion: 2,
});

/** What a chat made with the previous search holds: a Crust-era spec with no
 * checklist schema. */
const legacySpec = Object.freeze({
  filters: Object.freeze([]),
  ranking: Object.freeze([]),
  sort: "stable",
});

function thread(newestRunSource: string | null) {
  return Object.freeze({
    approved: true,
    archivedAt: null,
    hasActiveTurn: false,
    id: strategyId,
    lastActivityAt: new Date("2026-09-17T00:00:00.000Z"),
    lockVersion: BigInt(1),
    newestRunSource,
    threadNumber: 1,
    title: null,
  });
}

function loadedWorkspace(overrides: Readonly<Record<string, unknown>> = {}) {
  return Object.freeze({
    activeRun: null,
    approval: null,
    currentVersion: Object.freeze({
      changeReason: null,
      createdAt: new Date("2026-09-17T00:00:00.000Z"),
      createdByName: "Sourcing CPL",
      criteriaDisplayText: "No ranking criteria yet.",
      filtersDisplayText: "none",
      id: versionId,
      source: "human_edit",
      spec,
      versionNumber: 1,
    }),
    currentVersionId: versionId,
    latestApprovedVersionId: null,
    latestEstimate: null,
    latestRun: null,
    lockVersion: BigInt(7),
    outcome: "loaded",
    roleBrainApproved: true,
    runActive: false,
    strategyId,
    threads: Object.freeze([]),
    turns: Object.freeze([]),
    ...overrides,
  });
}

const created = Object.freeze({
  companyId: "00000000-0000-4000-8000-000000000901",
  importId,
  jobId: "00000000-0000-4000-8000-000000000902",
  outboxEventId,
  outcome: "created",
  roleId,
  runId: "00000000-0000-4000-8000-000000000903",
  runNumber: 3,
  wasReplayed: false,
});

function form(
  overrides: Readonly<Record<string, string>> = {},
  omit: readonly string[] = [],
) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({
    idempotencyKey,
    roleId,
    threadId: strategyId,
    urls: "https://www.linkedin.com/in/Jane-Doe/\nlinkedin.com/in/john-roe?trk=x",
    ...overrides,
  })) {
    if (!omit.includes(key)) submitted.set(key, value);
  }
  return submitted;
}

describe("importLinkedInProfilesAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.refusesOldSourcingWrite.mockResolvedValue(false);
    mocks.requireActiveMember.mockResolvedValue(
      Object.freeze({ authUserId: actorAuthUserId, id: actorMemberId }),
    );
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(
      Object.freeze({
        close: mocks.close,
        loadSourcingWorkspace: mocks.loadSourcingWorkspace,
        requestLinkedInImport: mocks.requestLinkedInImport,
      }),
    );
    mocks.loadSourcingWorkspace.mockResolvedValue(loadedWorkspace());
    mocks.requestLinkedInImport.mockResolvedValue(created);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    });
  });

  it("refuses a Member who is in the chat, or whose state is unreadable, and reads and writes nothing", async () => {
    mocks.refusesOldSourcingWrite.mockResolvedValue(true);
    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.refusesOldSourcingWrite).toHaveBeenCalledExactlyOnceWith({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.requestLinkedInImport).not.toHaveBeenCalled();
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("requests the canonical URLs against the approved version it re-read, then wakes the outbox", async () => {
    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toEqual({
      duplicateCount: 0,
      importId,
      status: "queued",
      urlCount: 2,
    });

    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.loadSourcingWorkspace).toHaveBeenCalledWith(
      expect.anything(),
      roleId,
      strategyId,
    );
    expect(mocks.requestLinkedInImport).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId,
      actorMemberId,
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      idempotencyKey,
      roleId,
      strategyId,
      urls: [
        "https://www.linkedin.com/in/jane-doe",
        "https://www.linkedin.com/in/john-roe",
      ],
      versionId,
      versionLockVersion: BigInt(7),
    });
    expect(mocks.scheduleCommittedOutboxWake).toHaveBeenCalledExactlyOnceWith({
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      outboxEventId,
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("counts a repeated URL once and reports the repeat", async () => {
    await expect(
      importLinkedInProfilesAction(
        idleLinkedInImportActionState,
        form({
          urls: "https://www.linkedin.com/in/jane-doe\nhttps://linkedin.com/in/Jane-Doe/",
        }),
      ),
    ).resolves.toMatchObject({
      duplicateCount: 1,
      status: "queued",
      urlCount: 1,
    });
  });

  it("wakes nothing for a replayed request", async () => {
    mocks.requestLinkedInImport.mockResolvedValue({
      ...created,
      outboxEventId: null,
      outcome: "replayed",
      wasReplayed: true,
    });

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toMatchObject({ status: "queued" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("still answers queued when the route refresh throws", async () => {
    mocks.refresh.mockImplementation(() => {
      throw new Error("outside a render");
    });

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toMatchObject({ status: "queued" });
  });

  it("returns every refused line and stores nothing when any line is refused", async () => {
    const result = await importLinkedInProfilesAction(
      idleLinkedInImportActionState,
      form({
        urls: "https://www.linkedin.com/in/jane-doe\nhttps://example.com/in/x",
      }),
    );

    expect(result).toMatchObject({
      empty: false,
      rejections: [{ line: 2 }],
      status: "rejected",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.requestLinkedInImport).not.toHaveBeenCalled();
  });

  it("names an empty paste as empty", async () => {
    await expect(
      importLinkedInProfilesAction(
        idleLinkedInImportActionState,
        form({ urls: "  \n \n" }),
      ),
    ).resolves.toEqual({ empty: true, rejections: [], status: "rejected" });
    expect(mocks.requestLinkedInImport).not.toHaveBeenCalled();
  });

  it("refuses more than the cap of URLs before storing anything", async () => {
    const urls = Array.from(
      { length: 51 },
      (_, index) => `https://www.linkedin.com/in/person-${index}`,
    ).join("\n");

    const result = await importLinkedInProfilesAction(
      idleLinkedInImportActionState,
      form({ urls }),
    );

    expect(result.status).toBe("rejected");
    expect(mocks.requestLinkedInImport).not.toHaveBeenCalled();
  });

  it.each([
    ["an extra field", form({ extra: "x" })],
    ["a missing key", form({}, ["idempotencyKey"])],
    ["a missing chat", form({}, ["threadId"])],
    ["a Role that is not a UUID", form({ roleId: "role" })],
    ["a chat that is not a UUID", form({ threadId: "chat" })],
    ["a key that is not a UUID", form({ idempotencyKey: "key" })],
    ["a paste past the size bound", form({ urls: "x".repeat(20_001) })],
  ])("answers invalid for %s, without a database", async (_name, submitted) => {
    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, submitted),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a repeated field", async () => {
    const submitted = form();
    submitted.append("roleId", roleId);

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, submitted),
    ).resolves.toEqual({ code: "invalid", status: "error" });
  });

  it("lets the member guard's redirect propagate before anything else", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("answers not-approved without requesting when the chat has no approved version", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      loadedWorkspace({ currentVersion: null, currentVersionId: null }),
    );

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toEqual({ code: "not-approved", status: "error" });
    expect(mocks.requestLinkedInImport).not.toHaveBeenCalled();
  });

  it.each([
    [
      "its current strategy is a Crust-era spec",
      loadedWorkspace({
        currentVersion: Object.freeze({
          ...loadedWorkspace().currentVersion,
          spec: legacySpec,
        }),
      }),
    ],
    [
      "its newest search ran on the previous provider",
      loadedWorkspace({ threads: Object.freeze([thread("crust_search")]) }),
    ],
  ])(
    "refuses a locked chat before the door when %s",
    async (_name, workspace) => {
      mocks.loadSourcingWorkspace.mockResolvedValue(workspace);

      await expect(
        importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
      ).resolves.toEqual({ code: "locked", status: "error" });
      expect(mocks.requestLinkedInImport).not.toHaveBeenCalled();
      expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("does not lock a chat whose newest search ran on Exa", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue(
      loadedWorkspace({ threads: Object.freeze([thread("exa_search")]) }),
    );

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toMatchObject({ status: "queued" });
  });

  it("answers not-found when the chat or Role is unknown", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      outcome: "thread_not_found",
    });

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toEqual({ code: "not-found", status: "error" });
  });

  it("redirects a Member the workspace read refuses", async () => {
    mocks.loadSourcingWorkspace.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).rejects.toThrow("NEXT_REDIRECT:/not-authorized");
    expect(mocks.requestLinkedInImport).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("redirects a Member the import door refuses", async () => {
    mocks.requestLinkedInImport.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).rejects.toThrow("NEXT_REDIRECT:/not-authorized");
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it.each([
    ["import_active", "import-active"],
    ["checklist_required", "checklist-required"],
    ["not_approved", "not-approved"],
    ["role_brain_not_approved", "role-brain-not-approved"],
    ["role_inactive", "role-inactive"],
    ["role_locked", "role-locked"],
    ["role_not_found", "not-found"],
    ["thread_not_found", "not-found"],
    ["thread_archived", "conflict"],
    ["conflict", "conflict"],
    ["idempotency_conflict", "conflict"],
    ["invalid_request", "invalid"],
  ])("maps the door's %s to %s and wakes nothing", async (outcome, code) => {
    mocks.requestLinkedInImport.mockResolvedValue({ outcome });

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toEqual({ code, status: "error" });
    expect(mocks.scheduleCommittedOutboxWake).not.toHaveBeenCalled();
  });

  it("refreshes the route when the door reports a stale lock", async () => {
    mocks.requestLinkedInImport.mockResolvedValue({ outcome: "conflict" });

    await importLinkedInProfilesAction(idleLinkedInImportActionState, form());

    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it("answers unavailable and still closes the database when the door throws", async () => {
    mocks.requestLinkedInImport.mockRejectedValue(
      new Error("connection reset"),
    );

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers unavailable when the database cannot be opened", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("missing url");
    });

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
  });

  it("does not fail the answer when closing the database fails", async () => {
    mocks.close.mockRejectedValue(new Error("close failed"));

    await expect(
      importLinkedInProfilesAction(idleLinkedInImportActionState, form()),
    ).resolves.toMatchObject({ status: "queued" });
  });
});
