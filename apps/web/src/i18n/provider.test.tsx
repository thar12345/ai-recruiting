import { screen } from "@testing-library/react";
import { useTranslations } from "next-intl";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

type LocalizedStatusProps = {
  message: "status" | "description";
};

function LocalizedStatus({ message }: LocalizedStatusProps) {
  const t = useTranslations("HomePage");

  return <p>{t(message)}</p>;
}

describe("localization test provider", () => {
  it("preserves the default locale provider across rerenders", () => {
    const view = renderWithIntl(<LocalizedStatus message="status" />);

    expect(screen.getByText("Foundation ready")).toBeInTheDocument();

    view.rerender(<LocalizedStatus message="description" />);

    expect(
      screen.getByText("Application foundation is ready."),
    ).toBeInTheDocument();
  });
});
