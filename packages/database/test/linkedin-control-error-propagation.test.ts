import { describe, expect, it, vi } from "vitest";
import { LinkedInControlInventoryIncompleteError } from "@provena/application";
import { normalizeSuppressionEmail } from "@provena/domain";
import { createRoleDashboardRepository } from "../src/role-dashboard-repository.ts";
import { createCompanySuppressionRepository } from "../src/company-suppression-repository.ts";
import { createSendingReplyRepository } from "../src/sending-reply-repository.ts";
import { createTriageDecisionRepository } from "../src/triage-decision-repository.ts";
import { createTriageUnmatchedRepository } from "../src/triage-unmatched-repository.ts";
import { createHistoricalReplyReviewRepository } from "../src/historical-reply-review-repository.ts";
import { isLinkedInControlInventoryIncomplete } from "../src/linkedin-control-errors.ts";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorMemberId: id(1), actorAuthUserId: id(2) };
const envelope = {
  actor,
  conversationId: id(3),
  correlationId: id(4),
  expectedLockVersion: 1,
  idempotencyKey: id(5),
};
const safe = () => new Error("opaque legacy unavailable");
type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const email = normalizeSuppressionEmail("synthetic@example.test");
if (!email.ok) throw new Error("Invalid synthetic fixture.");
const identifier = email.value;
const cases: readonly Readonly<{
  name: string;
  sql: string;
  invoke: (execute: Execute) => Promise<unknown>;
  fallback: "same" | "opaque legacy unavailable" | "sending_reply_query_failed";
}>[] = [
  {
    name: "Role archive",
    sql: "archive_role",
    fallback: "opaque legacy unavailable",
    invoke: (execute) =>
      createRoleDashboardRepository(execute, safe).archiveRole({
        ...actor,
        roleId: id(6),
        correlationId: id(4),
      }),
  },
  {
    name: "Company suppression",
    sql: "apply_company_suppression",
    fallback: "same",
    invoke: (execute) =>
      createCompanySuppressionRepository(execute, safe, {
        memberId: id(1),
        authUserId: id(2),
      }).applyCompanySuppression({
        actor: { kind: "member", memberId: id(1) },
        companyId: id(6),
        correlationId: id(4),
        displayName: null,
        identifiers: [identifier],
        occurredAt: null,
        personId: null,
        reason: "manual",
        reasonNote: null,
        sourceId: null,
        sourceType: "manual_add",
      }),
  },
  {
    name: "matched reply",
    sql: "record_reply",
    fallback: "sending_reply_query_failed",
    invoke: (execute) =>
      createSendingReplyRepository(execute).recordReply({
        addressDiffers: false,
        bodyText: "",
        contentUnavailable: true,
        correlationId: id(4),
        deliveryId: id(7),
        externalMessageId: null,
        externalThreadId: null,
        leadEmail: "synthetic@example.test",
        mailboxAddress: "sender@example.test",
        observationId: id(8),
        occurredAt: new Date("2026-11-22T12:00:00Z"),
        providerCampaignInternalId: id(9),
        providerConnectionId: id(10),
        provenaEnrollmentId: null,
        replySenderAddress: "synthetic@example.test",
        sequenceEnrollmentId: id(11),
        subject: null,
      }),
  },
  {
    name: "Triage not interested",
    sql: "close_triage_thread_not_interested",
    fallback: "opaque legacy unavailable",
    invoke: (execute) =>
      createTriageDecisionRepository(
        execute,
        safe,
      ).closeTriageThreadNotInterested({
        ...envelope,
        chips: ["not_looking"],
        text: null,
      }),
  },
  {
    name: "unmatched manual link",
    sql: "link_unmatched_reply",
    fallback: "opaque legacy unavailable",
    invoke: (execute) =>
      createTriageUnmatchedRepository(execute, safe).linkUnmatchedReply({
        actor,
        candidacyId: id(6),
        classifierEnabled: false,
        correlationId: id(4),
        expectedLockVersion: 1,
        idempotencyKey: id(5),
        replyMessageId: id(7),
      }),
  },
  {
    name: "historical manual link",
    sql: "review_historical_reply",
    fallback: "opaque legacy unavailable",
    invoke: (execute) =>
      createHistoricalReplyReviewRepository(
        execute,
        safe,
      ).reviewHistoricalReply({
        ...envelope,
        replyMessageId: id(7),
        classifierEnabled: false,
        decision: { kind: "link", enrollmentId: id(8) },
      }),
  },
];
const errors = [
  { code: "P0617", message: "private detail" },
  { code: "P2010", meta: { code: "P0617", message: "private detail" } },
  {
    code: "P2010",
    meta: {
      driverAdapterError: {
        cause: { originalCode: "P0617", message: "private detail" },
      },
    },
  },
];
describe("atomic LinkedIn control inventory refusal at existing mutation boundaries", () => {
  for (const error of errors)
    it.each(cases)(
      "$name never reports success after an incomplete SQL transaction",
      async ({ invoke, sql }) => {
        const execute = vi.fn<Execute>().mockRejectedValue(error);
        let caught: unknown;
        try {
          await invoke(execute);
        } catch (value) {
          caught = value;
        }
        expect(caught).toBeInstanceOf(LinkedInControlInventoryIncompleteError);
        if (caught instanceof LinkedInControlInventoryIncompleteError) {
          expect(caught.code).toBe("linkedin_control_inventory_incomplete");
          expect(caught.message).toBe(
            "LinkedIn control inventory is incomplete.",
          );
          expect(caught).not.toHaveProperty("cause");
          expect(JSON.stringify(caught)).not.toContain("P0617");
          expect(JSON.stringify(caught)).not.toContain("private detail");
        }
        expect(execute).toHaveBeenCalledTimes(1);
        expect(execute.mock.calls[0]?.[0].join(" ")).toContain(
          `private.${sql}(`,
        );
      },
    );
  it.each(cases)(
    "$name preserves its unrelated error behavior",
    async ({ invoke, fallback }) => {
      const error = new Error("synthetic legacy error");
      const execute = vi.fn<Execute>().mockRejectedValue(error);
      if (fallback === "same")
        await expect(invoke(execute)).rejects.toBe(error);
      else await expect(invoke(execute)).rejects.toThrow(fallback);
    },
  );
  it.each([
    null,
    "P0617",
    { message: "P0617" },
    { code: "23514", detail: "P0617" },
    { code: "P2010", meta: { code: "P0618" } },
    {
      code: "P2010",
      meta: { driverAdapterError: { cause: { code: "P0617" } } },
    },
  ])("does not infer SQL inventory state from unrelated errors", (value) => {
    expect(isLinkedInControlInventoryIncomplete(value)).toBe(false);
  });
  it("preserves an already-closed application inventory error", () => {
    expect(
      isLinkedInControlInventoryIncomplete(
        new LinkedInControlInventoryIncompleteError(),
      ),
    ).toBe(true);
  });
});
