import type { ReactNode } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  error: Object.assign(new Error("private loader detail"), {
    digest: "369067325",
  }) as unknown,
  refresh: vi.fn(),
  reset: vi.fn(),
  retry: vi.fn(),
}));

vi.mock("next/error", () => ({
  catchError:
    (
      fallback: (
        props: Readonly<{
          kind: "agent" | "import" | "preview" | "run" | "strategy";
        }>,
        errorInfo: Readonly<{
          error: unknown;
          reset: () => void;
          retry: () => void;
        }>,
      ) => ReactNode,
    ) =>
    (
      props: Readonly<{
        children?: ReactNode;
        kind: "agent" | "import" | "preview" | "run" | "strategy";
      }>,
    ) =>
      fallback(props, {
        error: mocks.error,
        reset: mocks.reset,
        retry: mocks.retry,
      }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingBoundary, SourcingLoadFailure } from "./sourcing-boundaries";

describe("SourcingBoundary", () => {
  beforeEach(() => {
    mocks.error = Object.assign(new Error("private loader detail"), {
      digest: "369067325",
    });
    mocks.refresh.mockClear();
    mocks.retry.mockClear();
  });

  it.each([
    {
      description:
        "The Strategy workspace and other sourcing runs remain available.",
      kind: "import" as const,
      retry: "Try again",
      title: "Candidate imports couldn't be loaded",
    },
    {
      description:
        "The persisted Strategy workspace and sourcing preview remain available.",
      kind: "agent" as const,
      retry: "Try again",
      title: "Strategy conversation couldn't be loaded",
    },
    {
      description:
        "The Strategy workspace and future result preview are unaffected.",
      kind: "run" as const,
      retry: "Try again",
      title: "Sourcing runs couldn't be loaded",
    },
    {
      description: "The sourcing preview below is unaffected.",
      kind: "strategy" as const,
      retry: "Try again",
      title: "Strategy couldn't be loaded",
    },
    {
      description: "The persisted Strategy remains unaffected.",
      kind: "preview" as const,
      retry: "Try again",
      title: "Sourcing preview unavailable",
    },
  ])("contains a safe, independent $kind failure", (expected) => {
    renderWithIntl(
      <SourcingBoundary kind={expected.kind}>
        <p>hidden child</p>
      </SourcingBoundary>,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(expected.title);
    expect(alert).toHaveTextContent(expected.description);
    expect(alert).toHaveTextContent("Error reference: 369067325");
    expect(alert).not.toHaveTextContent("Correlation ID:");
    expect(alert).not.toHaveTextContent("private loader detail");
    expect(screen.queryByText("hidden child")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: expected.retry }));
    expect(mocks.retry).toHaveBeenCalledOnce();
  });

  it("does not invent an unmapped reference when Next provides no digest", () => {
    mocks.error = new Error("private loader detail");

    renderWithIntl(
      <SourcingBoundary kind="strategy">
        <p>hidden child</p>
      </SourcingBoundary>,
    );

    const alert = screen.getByRole("alert");
    expect(alert).not.toHaveTextContent("Correlation ID:");
    expect(alert).not.toHaveTextContent("Error reference:");
    expect(alert).not.toHaveTextContent("private loader detail");
  });

  it("does not expose an arbitrary digest attached by application code", () => {
    mocks.error = Object.assign(new Error("private loader detail"), {
      digest: "private-loader-detail",
    });

    renderWithIntl(
      <SourcingBoundary kind="strategy">
        <p>hidden child</p>
      </SourcingBoundary>,
    );

    const alert = screen.getByRole("alert");
    expect(alert).not.toHaveTextContent("Error reference:");
    expect(alert).not.toHaveTextContent("private-loader-detail");
  });

  it("labels the logged loader correlation separately from a framework reference", () => {
    renderWithIntl(
      <SourcingLoadFailure
        correlationId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        kind="strategy"
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Correlation ID: aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("Error reference:");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});
