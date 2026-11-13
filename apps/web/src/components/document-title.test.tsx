import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { DocumentTitle } from "@/components/document-title";

describe("DocumentTitle", () => {
  beforeEach(() => {
    document.title = "Existing document title";
  });

  it("sets the fallback title and restores the previous title", () => {
    const view = render(<DocumentTitle>Fallback document title</DocumentTitle>);

    expect(document.title).toBe("Fallback document title");

    view.unmount();

    expect(document.title).toBe("Existing document title");
  });

  it("does not overwrite a title set by the next route", () => {
    const view = render(<DocumentTitle>Fallback document title</DocumentTitle>);

    document.title = "Next document title";
    view.unmount();

    expect(document.title).toBe("Next document title");
  });

  it("sets its title again when the previous title is written back once", async () => {
    render(<DocumentTitle>Fallback document title</DocumentTitle>);

    document.title = "Existing document title";
    await Promise.resolve();

    expect(document.title).toBe("Fallback document title");

    document.title = "Existing document title";
    await Promise.resolve();

    expect(document.title).toBe("Existing document title");
  });
});
