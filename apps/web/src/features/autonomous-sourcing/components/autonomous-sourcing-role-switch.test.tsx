import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ action: vi.fn() }));
vi.mock("@/features/autonomous-sourcing/autonomous-sourcing-actions", () => ({
  setAutonomousSourcingAction: (state: unknown, formData: FormData) =>
    mocks.action(state, formData),
}));

import englishMessages from "../../../../messages/en.json";
import type { AutonomousSourcingActionErrorCode } from "@/features/autonomous-sourcing/autonomous-sourcing-action-state";
import type { AutonomousSourcingRowView } from "@/features/autonomous-sourcing/autonomous-sourcing-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingRoleSwitch } from "./autonomous-sourcing-role-switch";

const copy = englishMessages.Product.AutonomousSourcing;
const readyRow: AutonomousSourcingRowView = Object.freeze({
  companyName: "Alpha Co",
  enabled: false,
  lockVersion: "4",
  personaMode: "per_company",
  readiness: "ready",
  roleId: "00000000-0000-4000-8000-000000000201",
  roleTitle: "Staff Engineer",
});
const switchName = "Autonomous sourcing for Staff Engineer";

function postedFields(call: number): Record<string, string> {
  const formData = mocks.action.mock.calls[call]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}

describe("AutonomousSourcingRoleSwitch", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.action.mockResolvedValue({ enabled: true, status: "success" });
  });

  it("names the switch for its Role and shows an off Role as off", () => {
    renderWithIntl(<AutonomousSourcingRoleSwitch row={readyRow} />);

    const control = screen.getByRole("switch", { name: switchName });
    expect(control).not.toBeChecked();
    expect(control).toBeEnabled();
    expect(screen.getByText(copy.off)).toBeInTheDocument();
  });

  it("shows an on Role as on", () => {
    renderWithIntl(
      <AutonomousSourcingRoleSwitch row={{ ...readyRow, enabled: true }} />,
    );

    expect(screen.getByRole("switch", { name: switchName })).toBeChecked();
    expect(screen.getByText(copy.on)).toBeInTheDocument();
  });

  it.each([
    ["role_brain_not_approved", copy.readiness.role_brain_not_approved],
    ["company_brain_missing", copy.readiness.company_brain_missing],
    ["seniority_band_missing", copy.readiness.seniority_band_missing],
  ] as const)(
    "disables an off Role that is not ready (%s) and links the reason",
    (readiness, reason) => {
      renderWithIntl(
        <AutonomousSourcingRoleSwitch row={{ ...readyRow, readiness }} />,
      );

      const control = screen.getByRole("switch", { name: switchName });
      expect(control).toHaveAttribute("aria-disabled", "true");
      expect(control).toHaveAccessibleDescription(
        expect.stringContaining(reason),
      );
      fireEvent.click(control);
      expect(mocks.action).not.toHaveBeenCalled();
    },
  );

  it("lets an on Role be switched off even when it is no longer ready", async () => {
    mocks.action.mockResolvedValue({ enabled: false, status: "success" });
    renderWithIntl(
      <AutonomousSourcingRoleSwitch
        row={{
          ...readyRow,
          enabled: true,
          readiness: "role_brain_not_approved",
        }}
      />,
    );

    const control = screen.getByRole("switch", { name: switchName });
    expect(control).not.toHaveAttribute("aria-disabled", "true");
    await act(async () => {
      fireEvent.click(control);
    });

    expect(postedFields(0)).toMatchObject({ enabled: "false" });
    expect(
      await screen.findByText("Autonomous sourcing is off for Staff Engineer."),
    ).toBeInTheDocument();
  });

  it("posts exactly the Role, the wanted state, the lock version and a fresh key", async () => {
    renderWithIntl(<AutonomousSourcingRoleSwitch row={readyRow} />);

    await act(async () => {
      fireEvent.click(screen.getByRole("switch", { name: switchName }));
    });

    expect(mocks.action).toHaveBeenCalledTimes(1);
    expect(Object.keys(postedFields(0)).sort()).toEqual([
      "enabled",
      "expectedLockVersion",
      "idempotencyKey",
      "roleId",
    ]);
    expect(postedFields(0)).toMatchObject({
      enabled: "true",
      expectedLockVersion: "4",
      roleId: readyRow.roleId,
    });
    expect(postedFields(0).idempotencyKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    );
    expect(
      await screen.findByText("Autonomous sourcing is on for Staff Engineer."),
    ).toBeInTheDocument();
  });

  it("uses a new idempotency key for each intent", async () => {
    renderWithIntl(<AutonomousSourcingRoleSwitch row={readyRow} />);
    const control = screen.getByRole("switch", { name: switchName });

    await act(async () => {
      fireEvent.click(control);
    });
    await waitFor(() =>
      expect(control).not.toHaveAttribute("aria-readonly", "true"),
    );
    await act(async () => {
      fireEvent.click(control);
    });

    expect(mocks.action).toHaveBeenCalledTimes(2);
    expect(postedFields(1).idempotencyKey).not.toBe(
      postedFields(0).idempotencyKey,
    );
  });

  it.each([
    "role_inactive",
    "role_brain_not_approved",
    "company_brain_missing",
    "seniority_band_missing",
    "state_conflict",
    "not_found",
    "invalid",
    "unavailable",
  ] as const satisfies readonly AutonomousSourcingActionErrorCode[])(
    "tells the Member why a %s refusal changed nothing",
    async (code) => {
      mocks.action.mockResolvedValue({ code, status: "error" });
      renderWithIntl(<AutonomousSourcingRoleSwitch row={readyRow} />);

      await act(async () => {
        fireEvent.click(screen.getByRole("switch", { name: switchName }));
      });

      const message = await screen.findByText(copy.errors[code]);
      expect(message.closest("[aria-live='polite']")).not.toBeNull();
      expect(
        screen.getByRole("switch", { name: switchName }),
      ).not.toBeChecked();
      expect(
        screen.getByRole("switch", { name: switchName }),
      ).toHaveAccessibleDescription(copy.errors[code]);
    },
  );

  it("keeps the switch read-only and says it is saving while the change is pending", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.action.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    renderWithIntl(<AutonomousSourcingRoleSwitch row={readyRow} />);
    const control = screen.getByRole("switch", { name: switchName });

    await act(async () => {
      fireEvent.click(control);
    });

    expect(control).toHaveAttribute("aria-readonly", "true");
    expect(screen.getByText(copy.pending)).toBeInTheDocument();
    fireEvent.click(control);
    expect(mocks.action).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish({ enabled: true, status: "success" });
    });
    await waitFor(() =>
      expect(control).not.toHaveAttribute("aria-readonly", "true"),
    );
  });
});
