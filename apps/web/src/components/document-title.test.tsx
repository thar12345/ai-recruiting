import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { DocumentTitle } from "@/components/document-title";

describe("DocumentTitle", () => {
  beforeEach(() => {
    document.title = "Provena OS";
  });

  it("sets the fallback title and restores the previous title", () => {
    const view = render(
      <DocumentTitle>Something went wrong – Provena OS</DocumentTitle>,
    );

    expect(document.title).toBe("Something went wrong – Provena OS");

    view.unmount();

    expect(document.title).toBe("Provena OS");
  });

  it("does not overwrite a title set by the next route", () => {
    const view = render(
      <DocumentTitle>Something went wrong – Provena OS</DocumentTitle>,
    );

    document.title = "Next route – Provena OS";
    view.unmount();

    expect(document.title).toBe("Next route – Provena OS");
  });
});
