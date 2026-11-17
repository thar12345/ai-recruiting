import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  load: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/features/outreach/client-mailbox-data", () => ({
  loadClientMailboxesData: vi.fn(async () => ({
    status: "ready",
    view: {
      companyId: "00000000-0000-4000-8000-000000000301",
      roleId: null,
      mailboxes: [],
      invitations: [],
    },
  })),
}));
vi.mock("@/features/company-brain/company-brain-data", () => ({
  loadCompanyRolesPanelData: vi.fn(async () => ({
    status: "ready",
    roles: [],
  })),
}));
vi.mock("@/features/companies/company-page-data", () => ({
  loadCompanyOperationsData: mocks.load,
}));
vi.mock("@/features/companies/suppression-actions", () => ({
  addCompanySuppressionAction: mocks.action,
}));
vi.mock("@/features/companies/components/company-operations-panel", () => ({
  CompanyOperationsPanel: ({
    persist,
  }: {
    persist: (value: Record<string, string>) => void;
  }) => (
    <button
      type="button"
      onClick={() =>
        persist({
          displayName: "Ada Lovelace",
          email: "ada@example.com",
          linkedInUrl: "",
          reasonNote: "Client request",
        })
      }
    >
      test-persist
    </button>
  ),
}));

import { CompanyOperationsIsland } from "./company-operations-island";
import { CompanyOperationsSlot } from "./company-operations-slot";

const companyId = "00000000-0000-4000-8000-000000000301";

describe("the Company operations seam", () => {
  beforeEach(() => {
    mocks.action.mockReset().mockResolvedValue({ status: "idle" });
    mocks.load.mockReset();
  });

  it("fails closed locally when the B projection returns another Company", async () => {
    mocks.load.mockResolvedValue({
      status: "ready",
      view: {
        companyId: "00000000-0000-4000-8000-000000000999",
        domains: [],
        name: "Other",
        slug: "acme",
        suppressions: [],
      },
    });
    const node = (await CompanyOperationsSlot({
      companyId,
      slug: "acme",
    })) as ReactNode;
    renderWithIntl(node);

    expect(screen.getByText("Company operations unavailable")).toBeVisible();
    expect(screen.queryByText("Other")).not.toBeInTheDocument();
  });

  it("preserves the existing suppression FormData action adapter", async () => {
    renderWithIntl(
      <CompanyOperationsIsland
        companyId={companyId}
        companyName="Acme"
        companySlug="acme"
        domains={[]}
        suppressions={[]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "test-persist" }));

    await waitFor(() => expect(mocks.action).toHaveBeenCalledOnce());
    const data = mocks.action.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(data.entries())).toEqual({
      companyId,
      companySlug: "acme",
      displayName: "Ada Lovelace",
      email: "ada@example.com",
      linkedInUrl: "",
      reasonNote: "Client request",
    });
  });
});
