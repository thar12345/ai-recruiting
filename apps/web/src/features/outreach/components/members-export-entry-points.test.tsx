vi.mock("@/features/outreach/linkedin-control-actions", () => ({
  pauseLinkedInRoleAction: vi.fn(),
  stopLinkedInEnrollmentAction: vi.fn(),
}));
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({
  usePathname: () => "/roles/00000000-0000-4000-8000-000000000301/outreach",
  useRouter: () => ({ prefetch: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/features/outreach/members-actions", () => ({
  dismissMembersBatchAction: vi.fn(),
  publishCampaignMembersAction: vi.fn(),
}));
vi.mock("@/features/outreach/enrichment-actions", () => ({
  retryEnrichmentBatchAction: vi.fn(),
}));
vi.mock("@/features/outreach/publish-selection-actions", () => ({
  loadReadyPoolAction: vi.fn(),
}));
vi.mock("@/features/outreach/member-sending-control-actions", () => ({
  stopEnrollmentAction: vi.fn(),
  resumeEnrollmentAction: vi.fn(),
}));
import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  memberFixture,
  membersNow,
  membersSnapshot,
} from "@/test/members-fixture";
import { toMembersView } from "../members-view-model";
import { MembersCard } from "./members-card";
const copy = englishMessages.Product.Outreach.members;
describe("retired CSV controls", () => {
  it.each([false, true])(
    "has no CSV actions or export history for LinkedIn-only, bounced or historical members (archived=%s)",
    (archived) => {
      const rows = [
        memberFixture(1, { status: "linkedin_only" }),
        memberFixture(2, { status: "blocked", blockedReason: "email_bounced" }),
        memberFixture(3, {
          status: "linkedin_only",
        }),
      ];
      const view = {
        ...toMembersView(
          membersSnapshot(rows),
          { outcome: "unavailable" },
          membersNow,
          null,
        ),
        archived,
      };
      renderWithIntl(
        <MembersCard data={{ status: "ready", view }} gate="open" />,
      );
      expect(
        screen.queryByRole("button", { name: /export|download/iu }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: /export|download/iu }),
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: copy.batches }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("table")).toBeVisible();
      expect(
        screen.getByRole("row", { name: /Synthetic candidate 2/u }),
      ).toHaveTextContent(copy.status.bounced);
      expect(view.rows[2]).not.toHaveProperty("exportId");
      expect(view).not.toHaveProperty("exports");
    },
  );
});
