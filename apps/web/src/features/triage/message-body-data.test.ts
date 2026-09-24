// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { triageInboxSnippet } from "./message-body-data";

describe("Triage inbox sequence previews", () => {
  it("turns a truncated provider HTML preview into readable text", () => {
    expect(
      triageInboxSnippet(
        "<p>Hi there,</p><p>Following up on the Senior Sale",
        "outbound",
      ),
    ).toBe("Hi there, Following up on the Senior Sale");
  });
  it("decodes entities and separates paragraphs, breaks and list items", () => {
    expect(
      triageInboxSnippet(
        "<p>R&amp;D<br>role</p><ul><li>One</li><li>Two</li></ul>",
        "outbound",
      ),
    ).toBe("R&D role One Two");
  });
  it("preserves inbound literal text and plain-text member replies", () => {
    expect(triageInboxSnippet("<p>I wrote these tags</p>", "inbound")).toBe(
      "<p>I wrote these tags</p>",
    );
    expect(triageInboxSnippet("Pay < 100 & flexible", "outbound")).toBe(
      "Pay < 100 & flexible",
    );
    expect(triageInboxSnippet(null, "outbound")).toBeNull();
  });
  it("does not surface executable or refused markup in a preview", () => {
    expect(
      triageInboxSnippet("<script>alert(1)</script>", "outbound"),
    ).toBeNull();
  });
});
