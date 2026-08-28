import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../messages/en.json";
import ErrorState from "@/app/error";
import Loading from "@/app/loading";
import type { AppMessages } from "@/i18n/messages";
import { renderWithIntl } from "@/test/render-with-intl";

const captureException = vi.hoisted(() => vi.fn());

vi.mock("@sentry/nextjs", () => ({ captureException }));

const markers = {
  loading: "[loading-marker]",
  code: "[error-code-marker]",
  title: "[error-title-marker]",
  documentTitle: "[error-document-title-marker]",
  description: "[error-description-marker]",
  retry: "[error-retry-marker]",
};

const markerMessages = {
  ...englishMessages,
  AppState: {
    ...englishMessages.AppState,
    loading: markers.loading,
    error: {
      code: markers.code,
      title: markers.title,
      documentTitle: markers.documentTitle,
      description: markers.description,
      retry: markers.retry,
    },
  },
} satisfies AppMessages;

describe("localized application states", () => {
  beforeEach(() => {
    document.title = "[existing-title-marker]";
  });

  it("renders the loading announcement from the active catalog", () => {
    renderWithIntl(<Loading />, {
      locale: "es",
      messages: markerMessages,
    });

    expect(screen.getByRole("status")).toHaveTextContent(markers.loading);
  });

  it("renders and operates the error state from the active catalog", () => {
    const retry = vi.fn();
    const error = new Error("fixture");

    renderWithIntl(<ErrorState error={error} retry={retry} />, {
      locale: "es",
      messages: markerMessages,
    });

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(markers.code);
    expect(alert).toHaveTextContent(markers.title);
    expect(alert).toHaveTextContent(markers.description);
    expect(document.title).toBe(markers.documentTitle);
    expect(captureException).toHaveBeenCalledWith(error);

    fireEvent.click(screen.getByRole("button", { name: markers.retry }));

    expect(retry).toHaveBeenCalledOnce();
  });
});
