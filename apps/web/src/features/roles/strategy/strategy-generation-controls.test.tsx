import type { ComponentProps } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { StrategyGenerationActionState } from "@/features/roles/strategy/strategy-generation-action-state";

const mocks = vi.hoisted(
  (): {
    pending: boolean;
    requestAction: ReturnType<typeof vi.fn>;
    requestFormAction: ReturnType<typeof vi.fn>;
    retryAction: ReturnType<typeof vi.fn>;
    retryFormAction: ReturnType<typeof vi.fn>;
    router: { refresh: ReturnType<typeof vi.fn> };
    state: StrategyGenerationActionState;
    useActionState: ReturnType<typeof vi.fn>;
  } => ({
    pending: false,
    requestAction: vi.fn(),
    requestFormAction: vi.fn(),
    retryAction: vi.fn(),
    retryFormAction: vi.fn(),
    router: { refresh: vi.fn() },
    state: { status: "idle" },
    useActionState: vi.fn(),
  }),
);

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useActionState: mocks.useActionState,
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
}));

vi.mock("@/features/roles/strategy/strategy-generation-actions", () => ({
  requestStrategyGenerationAction: mocks.requestAction,
  retryStrategyGenerationAction: mocks.retryAction,
}));

import { renderWithIntl } from "@/test/render-with-intl";

import {
  StrategyGenerationControls,
  type StrategyGenerationIntent,
} from "./strategy-generation-controls";

const ids = Object.freeze({
  companyBrainVersion: "00000000-0000-4000-8000-000000000402",
  idempotency: "00000000-0000-4000-8000-000000000601",
  job: "00000000-0000-4000-8000-000000000801",
  role: "00000000-0000-4000-8000-000000000301",
  roleBrainVersion: "00000000-0000-4000-8000-000000000502",
  strategyVersion: "00000000-0000-4000-8000-000000000702",
});

const generateIntent = Object.freeze({
  expectedCompanyBrainVersionId: ids.companyBrainVersion,
  expectedRoleBrainVersionId: ids.roleBrainVersion,
  expectedStrategyLockVersion: 4,
  expectedStrategyVersionId: null,
  kind: "generate" as const,
  roleId: ids.role,
}) satisfies StrategyGenerationIntent;

const retryIntent = Object.freeze({
  expectedCompanyBrainVersionId: ids.companyBrainVersion,
  expectedRoleBrainVersionId: ids.roleBrainVersion,
  expectedStrategyLockVersion: 4,
  expectedStrategySnapshotChecksum: "a".repeat(64),
  expectedStrategyVersionId: ids.strategyVersion,
  kind: "retry" as const,
  roleId: ids.role,
  terminalJobId: ids.job,
}) satisfies StrategyGenerationIntent;

const latestPromptIntent = Object.freeze({
  expectedCompanyBrainVersionId: ids.companyBrainVersion,
  expectedRoleBrainVersionId: ids.roleBrainVersion,
  expectedStrategyLockVersion: 4,
  expectedStrategyVersionId: ids.strategyVersion,
  kind: "regenerate_latest_prompt" as const,
  roleId: ids.role,
}) satisfies StrategyGenerationIntent;

function controls(
  overrides: Partial<ComponentProps<typeof StrategyGenerationControls>> = {},
) {
  return (
    <StrategyGenerationControls
      currentVersionId={null}
      initialIdempotencyKey={ids.idempotency}
      intent={generateIntent}
      versionHeadingId="strategy-version-heading"
      {...overrides}
    />
  );
}

function hiddenValue(form: HTMLFormElement, name: string) {
  return (form.elements.namedItem(name) as HTMLInputElement | null)?.value;
}

describe("StrategyGenerationControls", () => {
  beforeEach(() => {
    mocks.pending = false;
    mocks.state = { status: "idle" };
    mocks.useActionState.mockImplementation((action: unknown) => [
      mocks.state,
      action === mocks.retryAction
        ? mocks.retryFormAction
        : mocks.requestFormAction,
      mocks.pending,
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("submits an exact, prompt-free generation command with the server key", () => {
    const randomUUID = vi.spyOn(crypto, "randomUUID");
    const { container } = renderWithIntl(controls());
    const form = screen
      .getByRole("button", { name: "Generate from Brain" })
      .closest("form");

    expect(form).not.toBeNull();
    expect(hiddenValue(form!, "roleId")).toBe(ids.role);
    expect(hiddenValue(form!, "expectedRoleBrainVersionId")).toBe(
      ids.roleBrainVersion,
    );
    expect(hiddenValue(form!, "expectedCompanyBrainVersionId")).toBe(
      ids.companyBrainVersion,
    );
    expect(hiddenValue(form!, "expectedStrategyVersionId")).toBe("");
    expect(hiddenValue(form!, "expectedStrategyLockVersion")).toBe("4");
    expect(hiddenValue(form!, "idempotencyKey")).toBe(ids.idempotency);
    expect(randomUUID).not.toHaveBeenCalled();
    expect(container.querySelector("textarea")).not.toBeInTheDocument();
    expect(
      container.querySelector('input:not([type="hidden"])'),
    ).not.toBeInTheDocument();
    expect(mocks.useActionState).toHaveBeenCalledWith(mocks.requestAction, {
      status: "idle",
    });
  });

  it("submits the exact terminal job and matching Strategy snapshot on retry", () => {
    renderWithIntl(controls({ intent: retryIntent }));
    const form = screen
      .getByRole("button", { name: "Retry generation" })
      .closest("form");

    expect(form).not.toBeNull();
    expect(hiddenValue(form!, "terminalJobId")).toBe(ids.job);
    expect(hiddenValue(form!, "expectedStrategyVersionId")).toBe(
      ids.strategyVersion,
    );
    expect(hiddenValue(form!, "expectedStrategySnapshotChecksum")).toBe(
      "a".repeat(64),
    );
    expect(mocks.useActionState).toHaveBeenCalledWith(mocks.retryAction, {
      status: "idle",
    });
  });

  it("confirms the exact current base before requesting latest-prompt regeneration", async () => {
    renderWithIntl(
      controls({
        contextDescriptionId: "strategy-latest-prompt-notice",
        currentVersionId: ids.strategyVersion,
        intent: latestPromptIntent,
      }),
    );
    expect(mocks.useActionState).toHaveBeenCalledWith(mocks.requestAction, {
      status: "idle",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const launcher = screen.getByRole("button", {
      name: "Regenerate with the latest Strategy prompt",
    });
    expect(launcher).toHaveAttribute(
      "aria-describedby",
      "strategy-latest-prompt-notice",
    );

    fireEvent.click(launcher);
    const dialog = screen.getByRole("dialog", {
      name: "Regenerate with the latest Strategy prompt?",
    });
    expect(dialog).toHaveTextContent(
      "The result is saved as a new, unapproved Strategy version.",
    );
    expect(dialog).toHaveTextContent(
      "the Strategy approval gate locks again until that version is reviewed and approved.",
    );
    expect(dialog).toHaveTextContent(
      "Earlier versions, including human edits, stay in version history.",
    );
    const form = dialog.querySelector("form");
    expect(form).not.toBeNull();
    expect(hiddenValue(form!, "roleId")).toBe(ids.role);
    expect(hiddenValue(form!, "expectedStrategyVersionId")).toBe(
      ids.strategyVersion,
    );
    expect(hiddenValue(form!, "expectedStrategyLockVersion")).toBe("4");
    expect(hiddenValue(form!, "idempotencyKey")).toBe(ids.idempotency);
    expect(form!.elements.namedItem("terminalJobId")).toBeNull();
    expect(dialog.querySelector('input:not([type="hidden"])')).toBeNull();
    expect(
      screen.getByRole("button", { name: "Regenerate Strategy" }),
    ).toHaveAttribute("type", "submit");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(mocks.requestFormAction).not.toHaveBeenCalled();
  });

  it("keeps a refused latest-prompt request inside its confirmation with a reload path", async () => {
    const view = renderWithIntl(
      <>
        <h2 id="strategy-version-heading" tabIndex={-1}>
          Strategy version
        </h2>
        {controls({ intent: latestPromptIntent })}
      </>,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Regenerate with the latest Strategy prompt",
      }),
    );
    mocks.state = {
      code: "strategy_current",
      correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      status: "error",
    };
    view.rerender(
      <>
        <h2 id="strategy-version-heading" tabIndex={-1}>
          Strategy version
        </h2>
        {controls({ intent: latestPromptIntent })}
      </>,
    );

    const alert = screen.getByRole("alert");
    await waitFor(() => expect(alert).toHaveFocus());
    expect(alert).toHaveTextContent(
      "The current Strategy already comes from the latest Strategy prompt",
    );
    expect(
      screen.getByRole("button", { name: "Regenerate Strategy" }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Reload Strategy" }));
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
  });

  it("focuses safe action feedback and refreshes with a new idempotency key", async () => {
    const rotatedIdempotencyKey =
      "00000000-0000-4000-8000-000000000602" as const;
    const randomUUID = vi
      .spyOn(crypto, "randomUUID")
      .mockReturnValue(rotatedIdempotencyKey);
    mocks.state = {
      code: "stale",
      correlationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      status: "error",
    };
    renderWithIntl(
      <>
        <h2 id="strategy-version-heading" tabIndex={-1}>
          Strategy version
        </h2>
        {controls()}
      </>,
    );
    const alert = screen.getByRole("alert");
    expect(hiddenValue(alert.closest("form")!, "idempotencyKey")).toBe(
      ids.idempotency,
    );
    expect(randomUUID).not.toHaveBeenCalled();

    await waitFor(() => expect(alert).toHaveFocus());
    expect(alert).toHaveTextContent(
      "The Strategy or one of its Brain inputs changed.",
    );
    expect(alert).toHaveTextContent(
      "Correlation ID: cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    );

    fireEvent.click(screen.getByRole("button", { name: "Reload Strategy" }));

    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    expect(randomUUID).toHaveBeenCalledOnce();
    expect(
      screen.getByRole("heading", { name: "Strategy version" }),
    ).toHaveFocus();
    expect(
      hiddenValue(screen.getByRole("alert").closest("form")!, "idempotencyKey"),
    ).toBe(rotatedIdempotencyKey);
  });

  it.each([
    ["generation", generateIntent],
    ["retry", retryIntent],
    ["latest-prompt regeneration", latestPromptIntent],
  ] as const)(
    "commits a queued %s from its revalidating response without a second route refresh",
    (_kind, intent) => {
      mocks.state = { jobId: ids.job, status: "success" };
      renderWithIntl(controls({ intent }));

      expect(screen.getByRole("status")).toHaveTextContent(
        "Strategy generation was queued.",
      );
      expect(
        screen.getByRole("button", { name: "Generation queued" }),
      ).toBeDisabled();
      expect(mocks.router.refresh).not.toHaveBeenCalled();
    },
  );

  it("refreshes active work at most 60 visible times and cleans up on unmount", () => {
    vi.useFakeTimers();
    const view = renderWithIntl(
      controls({ intent: { jobId: ids.job, kind: "processing" } }),
    );

    act(() => vi.advanceTimersByTime(200_000));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(60);
    expect(
      screen.getByRole("button", { name: "Refresh Strategy" }),
    ).toBeEnabled();
    expect(screen.getByText(/Automatic updates paused/u)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Refresh Strategy" }));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(61);

    view.unmount();
    act(() => vi.advanceTimersByTime(10_000));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(61);
  });

  it("pauses polling while hidden and refreshes immediately when visible", () => {
    vi.useFakeTimers();
    let visibility: DocumentVisibilityState = "hidden";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibility,
    );
    renderWithIntl(controls({ intent: { jobId: ids.job, kind: "queued" } }));

    act(() => vi.advanceTimersByTime(10_000));
    expect(mocks.router.refresh).not.toHaveBeenCalled();

    visibility = "visible";
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.router.refresh).toHaveBeenCalledOnce();

    act(() => vi.advanceTimersByTime(2_000));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
  });

  it("serializes slow polling refreshes before counting another attempt", async () => {
    vi.useFakeTimers();
    let complete: (() => void) | undefined;
    mocks.router.refresh.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
    );
    renderWithIntl(
      controls({ intent: { jobId: ids.job, kind: "processing" } }),
    );

    act(() => vi.advanceTimersByTime(2_000));
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(10_000));
    expect(mocks.router.refresh).toHaveBeenCalledOnce();

    await act(async () => {
      complete?.();
    });
    act(() => vi.advanceTimersByTime(2_000));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
  });

  it("focuses the version heading only when a new persisted version appears", () => {
    function View({
      currentVersionId,
    }: Readonly<{ currentVersionId: string | null }>) {
      return (
        <>
          <h2 id="strategy-version-heading" tabIndex={-1}>
            Strategy version
          </h2>
          {controls({ currentVersionId, intent: { kind: "none" } })}
        </>
      );
    }

    const view = renderWithIntl(<View currentVersionId={null} />);
    const heading = screen.getByRole("heading", { name: "Strategy version" });
    expect(heading).not.toHaveFocus();

    view.rerender(<View currentVersionId={ids.strategyVersion} />);
    expect(heading).toHaveFocus();

    const unrelated = document.createElement("button");
    document.body.append(unrelated);
    unrelated.focus();
    view.rerender(<View currentVersionId={ids.strategyVersion} />);
    expect(unrelated).toHaveFocus();
    unrelated.remove();
  });
});
