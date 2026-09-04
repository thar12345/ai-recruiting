import { describe, expect, it } from "vitest";

import { campaignVariableNames } from "@provena/domain";

import { normalizeCampaignBody } from "./normalise";

/**
 * The editor's content is a live DOM subtree, so these build one. The trees are
 * assembled node by node rather than from a markup string because this
 * deployable may not parse markup at runtime — see the module's own note — and
 * because a paste puts markup into the editor's DOM without anything here
 * parsing it.
 *
 * What the policy itself does with a tree is covered once, in
 * `packages/domain/test/campaign-copy/body.test.ts`; what is covered here is
 * the reading: node kinds, the case of a tag name, attributes, and the parts of
 * a DOM that have no counterpart in the neutral tree.
 */
function editorContent(markup: (parent: ParentNode) => void): ParentNode {
  const root = document.createElement("div");
  markup(root);
  return root;
}

function element(
  tagName: string,
  build: (parent: ParentNode) => void = () => undefined,
  attributes: Readonly<Record<string, string>> = {},
): HTMLElement {
  const node = document.createElement(tagName);
  for (const [name, value] of Object.entries(attributes)) {
    node.setAttribute(name, value);
  }
  build(node);
  return node;
}

function text(value: string): Text {
  return document.createTextNode(value);
}

describe("normalizeCampaignBody", () => {
  it("reads a paragraph the editor holds", () => {
    const result = normalizeCampaignBody(
      editorContent((root) => {
        root.append(element("p", (p) => p.append(text("Hi Ada,"))));
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.html).toBe("<p>Hi Ada,</p>");
  });

  it("reads a tag name in the case the neutral tree expects", () => {
    // `document.createElement` gives an HTML element whose `tagName` is
    // upper-case; reading `localName` is what keeps the policy's tag sets from
    // silently matching nothing.
    const paragraph = element("p", (p) => p.append(text("Hi")));
    expect(paragraph.tagName).toBe("P");
    const result = normalizeCampaignBody(
      editorContent((root) => root.append(paragraph)),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.html).toBe("<p>Hi</p>");
  });

  it("strips a disallowed tag and keeps the words the editor showed", () => {
    const result = normalizeCampaignBody(
      editorContent((root) => {
        root.append(
          element("div", (div) => {
            div.append(text("We are "));
            div.append(element("b", (b) => b.append(text("hiring"))));
          }),
        );
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.html).toBe("<p>We are hiring</p>");
  });

  it("reads an anchor's href and reports the link", () => {
    const result = normalizeCampaignBody(
      editorContent((root) => {
        root.append(
          element("p", (p) => {
            p.append(text("See "));
            p.append(
              element("a", (a) => a.append(text("Warp")), {
                href: "https://warp.com",
              }),
            );
          }),
        );
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.html).toBe('<p>See <a href="https://warp.com">Warp</a></p>');
    expect(result.links).toStrictEqual(["https://warp.com"]);
  });

  it("refuses a link the editor let the CPL type, naming it", () => {
    const result = normalizeCampaignBody(
      editorContent((root) => {
        root.append(
          element("p", (p) =>
            p.append(
              element("a", (a) => a.append(text("click")), {
                href: "javascript:alert(1)",
              }),
            ),
          ),
        );
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusals).toStrictEqual([
        { code: "link_scheme_refused", href: "javascript:alert(1)" },
      ]);
    }
  });

  it("refuses an unregistered token by name", () => {
    const result = normalizeCampaignBody(
      editorContent((root) => {
        root.append(element("p", (p) => p.append(text("Hi {company}"))));
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusals).toStrictEqual([
        {
          code: "variable_unregistered",
          registeredVariables: campaignVariableNames,
          token: "{company}",
        },
      ]);
    }
  });

  it("flattens a list a paste nested inside another list", () => {
    const result = normalizeCampaignBody(
      editorContent((root) => {
        root.append(
          element("ul", (list) => {
            list.append(
              element("li", (item) => {
                item.append(text("Outer"));
                item.append(
                  element("ul", (nested) =>
                    nested.append(
                      element("li", (inner) => inner.append(text("Inner"))),
                    ),
                  ),
                );
              }),
            );
            list.append(element("li", (item) => item.append(text("Last"))));
          }),
        );
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.html).toBe(
        "<ul><li>Outer</li><li>Inner</li><li>Last</li></ul>",
      );
    }
  });

  it("drops a comment and joins the text it had split", () => {
    const result = normalizeCampaignBody(
      editorContent((root) => {
        root.append(
          element("p", (p) => {
            p.append(text("Hi "));
            p.append(document.createComment(" a note "));
            p.append(text(" there"));
          }),
        );
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.html).toBe("<p>Hi there</p>");
  });

  it("removes a script element the editor was handed, contents and all", () => {
    const result = normalizeCampaignBody(
      editorContent((root) => {
        root.append(element("p", (p) => p.append(text("Hi"))));
        root.append(
          element("script", (script) => script.append(text("alert(1)"))),
        );
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.html).toBe("<p>Hi</p>");
  });

  it("is idempotent over the editor's own document", () => {
    const content = editorContent((root) => {
      root.append(
        element("div", (div) => {
          div.append(text("  Hi {first_name},  "));
          div.append(element("br"));
        }),
      );
    });
    const once = normalizeCampaignBody(content);
    expect(once.ok).toBe(true);
    if (!once.ok) return;
    expect(once.html).toBe("<p>Hi {first_name},</p>");
    expect(normalizeCampaignBody(content)).toStrictEqual(once);
  });
});
