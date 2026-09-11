// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  confirm: vi.fn(),
  createDatabase: vi.fn(),
  redirect: vi.fn(),
  reject: vi.fn(),
  request: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleWake: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  confirmStrategyExpansion: mocks.confirm,
  rejectStrategyExpansion: mocks.reject,
  requestStrategyExpansion: mocks.request,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.scheduleWake,
}));

import {
  confirmStrategyExpansionAction,
  rejectStrategyExpansionAction,
  requestStrategyExpansionAction,
} from "./strategy-expansion-actions";
import { idleStrategyExpansionActionState } from "./strategy-expansion-state";

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;

const fields = {
  baseStrategyVersionId: id(1),
  completionRevisionId: id(2),
  countsChecksum: "a".repeat(64),
  idempotencyKey: id(3),
  proposalChecksum: "b".repeat(64),
  proposalId: id(4),
  roleId: id(5),
  sourcingRunId: id(6),
  strategyRootLockVersion: "7",
};

function form(values: Record<string, string>) {
  const result = new FormData();
  for (const [key, value] of Object.entries(values)) result.set(key, value);
  return result;
}

describe("Strategy expansion Server Actions", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.confirm.mockReset().mockResolvedValue({
      outcome: "confirmed",
      proposalId: fields.proposalId,
      strategyVersionId: id(9),
    });
    mocks.createDatabase.mockReset().mockReturnValue({ close: mocks.close });
    mocks.redirect.mockReset();
    mocks.reject.mockReset().mockResolvedValue({
      outcome: "rejected",
      proposalId: fields.proposalId,
    });
    mocks.request.mockReset().mockResolvedValue({
      outcome: "queued",
      outboxEventId: id(8),
      proposalId: fields.proposalId,
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue({
      authUserId: id(10),
      id: id(11),
    });
    mocks.revalidatePath.mockReset();
    mocks.scheduleWake.mockReset();
  });

  it("queues the exact completion/base request and wakes only after commit", async () => {
    await expect(
      requestStrategyExpansionAction(
        idleStrategyExpansionActionState,
        form(fields),
      ),
    ).resolves.toEqual({ code: "queued", status: "success" });
    expect(mocks.request).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        baseStrategyVersionId: fields.baseStrategyVersionId,
        completionRevisionId: fields.completionRevisionId,
        countsChecksum: fields.countsChecksum,
        sourcingRunId: fields.sourcingRunId,
        strategyRootLockVersion: 7,
      }),
    );
    expect(mocks.scheduleWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: id(8) }),
    );
  });

  it("passes the edited complete after-state and explicit warning acknowledgement", async () => {
    const afterState = {
      criteria: {
        items: [
          {
            description: "Has led developer platform work.",
            effect: "positive",
            hardConstraintFilterIds: [],
            id: "platform",
            label: "Platform leadership",
            magnitude: 3,
            ordinal: 0,
            weightLabel: "high",
          },
        ],
        schemaVersion: 1,
      },
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "current_title",
              id: "title",
              kind: "text",
              match: "phrase",
              polarity: "include",
              value: "Engineering leader",
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 2,
      },
    };
    await expect(
      confirmStrategyExpansionAction(
        idleStrategyExpansionActionState,
        form({
          ...fields,
          afterState: JSON.stringify(afterState),
          memberReason: "I reviewed this complete change.",
          warningAcknowledged: "on",
        }),
      ),
    ).resolves.toEqual({ code: "confirmed", status: "success" });
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        afterState,
        memberReason: "I reviewed this complete change.",
        warningAcknowledged: true,
      }),
    );
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("passes a complete Filters V3 after-state through unchanged", async () => {
    const afterState = {
      criteria: {
        items: [
          {
            description: "Has led developer platform work.",
            effect: "positive",
            hardConstraintFilterIds: [],
            id: "platform",
            label: "Platform leadership",
            magnitude: 3,
            ordinal: 0,
            weightLabel: "high",
          },
        ],
        schemaVersion: 1,
      },
      filters: {
        hardConstraints: [],
        root: {
          children: [
            {
              field: "current_title",
              id: "title",
              kind: "text",
              match: "phrase",
              polarity: "include",
              value: "Engineering leader",
            },
            {
              field: "open_to_work",
              id: "receptive",
              kind: "boolean",
              value: true,
            },
          ],
          id: "root",
          kind: "all",
        },
        schemaVersion: 3,
      },
    };
    await expect(
      confirmStrategyExpansionAction(
        idleStrategyExpansionActionState,
        form({
          ...fields,
          afterState: JSON.stringify(afterState),
          memberReason: "I reviewed this complete change.",
        }),
      ),
    ).resolves.toEqual({ code: "confirmed", status: "success" });
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ afterState }),
    );
  });

  it("surfaces an exact-base conflict without reporting a successful apply", async () => {
    mocks.confirm.mockResolvedValueOnce({ outcome: "conflict" });
    await expect(
      confirmStrategyExpansionAction(
        idleStrategyExpansionActionState,
        form({
          ...fields,
          afterState: JSON.stringify({
            criteria: {
              items: [
                {
                  description: "Has led developer platform work.",
                  effect: "positive",
                  hardConstraintFilterIds: [],
                  id: "platform",
                  label: "Platform leadership",
                  magnitude: 3,
                  ordinal: 0,
                  weightLabel: "high",
                },
              ],
              schemaVersion: 1,
            },
            filters: {
              hardConstraints: [],
              root: {
                children: [
                  {
                    field: "current_title",
                    id: "title",
                    kind: "text",
                    match: "phrase",
                    polarity: "include",
                    value: "Engineering leader",
                  },
                ],
                id: "root",
                kind: "all",
              },
              schemaVersion: 2,
            },
          }),
          memberReason: "I reviewed this complete change.",
        }),
      ),
    ).resolves.toEqual({ code: "conflict", status: "error" });
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });

  it("declines without dispatching or starting a new Run", async () => {
    await expect(
      rejectStrategyExpansionAction(
        idleStrategyExpansionActionState,
        form({ ...fields, memberReason: "Keep the reviewed Strategy." }),
      ),
    ).resolves.toEqual({ code: "rejected", status: "success" });
    expect(mocks.reject).toHaveBeenCalledOnce();
    expect(mocks.scheduleWake).not.toHaveBeenCalled();
  });
});
