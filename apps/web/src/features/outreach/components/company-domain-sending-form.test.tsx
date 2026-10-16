import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { renderWithIntl } from "@/test/render-with-intl";
import englishMessages from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({ load: vi.fn(), reuse: vi.fn() }));
vi.mock("../company-sending-actions", () => ({
  loadCompanySendingDomainsAction: mocks.load,
  reuseCompanySendingDomainAction: mocks.reuse,
}));
import { CompanyDomainSendingForm } from "./company-domain-sending-form";

const copy = englishMessages.Product.Outreach.sending;
const id = "00000000-0000-4000-8000-000000000001";
function renderForm() {
  return renderWithIntl(
    <Dialog open>
      <DialogContent closeLabel={copy.actions.closeDialog}>
        <DialogTitle>{copy.order.title}</DialogTitle>
        <CompanyDomainSendingForm
          roleId={id}
          onOrdered={vi.fn()}
          onPendingChange={vi.fn()}
        />
      </DialogContent>
    </Dialog>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.load.mockResolvedValue({
    status: "ready",
    roleLockVersion: "0",
    domains: [
      {
        id,
        domainName: "shared.example.test",
        unavailableLocalParts: ["alex"],
      },
    ],
  });
  mocks.reuse.mockResolvedValue({ status: "success" });
});

describe("company domain sending form", () => {
  it("blocks an existing role's address and orders only a new inbox on the selected domain", async () => {
    renderForm();
    await screen.findByLabelText(copy.order.fields.localPartLabel);
    for (const [label, value] of [
      [copy.order.fields.localPartLabel, "alex"],
      [copy.order.fields.firstName, "Jamie"],
      [copy.order.fields.lastName, "Example"],
      [copy.order.fields.titleLabel, "Founder"],
    ])
      fireEvent.change(screen.getByLabelText(label!), { target: { value } });
    expect(screen.getByText(copy.reuse.addressTaken)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: copy.reuse.confirm }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText(copy.order.fields.localPartLabel), {
      target: { value: "jamie" },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.reuse.confirm }));
    await waitFor(() => expect(mocks.reuse).toHaveBeenCalledOnce());
    const submitted = mocks.reuse.mock.calls[0]?.[1];
    expect(submitted).toBeInstanceOf(FormData);
    expect(submitted.get("companySendingDomainId")).toBe(id);
    expect(submitted.get("domainName")).toBeNull();
    expect(JSON.parse(submitted.get("inboxes"))).toEqual([
      {
        localPart: "jamie",
        firstName: "Jamie",
        lastName: "Example",
        title: "Founder",
      },
    ]);
  });
  it("shows an empty company without offering an order", async () => {
    mocks.load.mockResolvedValue({
      status: "ready",
      roleLockVersion: "0",
      domains: [],
    });
    renderForm();
    await screen.findByText(copy.reuse.empty);
    expect(
      screen.queryByRole("button", { name: copy.reuse.confirm }),
    ).not.toBeInTheDocument();
  });
  it("offers retry after an unavailable list instead of showing no domains", async () => {
    mocks.load.mockResolvedValueOnce({ status: "error", code: "unavailable" });
    renderForm();
    await screen.findByText(copy.reuse.loadFailed);
    fireEvent.click(screen.getByRole("button", { name: copy.reuse.refresh }));
    await screen.findByLabelText(copy.reuse.domainLabel);
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });
});
