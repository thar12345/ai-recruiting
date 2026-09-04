import { describe, expect, it } from "vitest";

import {
  campaignVariableNames,
  sanitizeCampaignBody,
  type CampaignSourceNode,
} from "../../src/index.js";

/**
 * This package has no HTML parser and cannot have one, so the trees here are
 * written by hand. That is the point of the test: it exercises the policy, the
 * walk and the serialiser without either engine, which is where the two
 * conformance suites in `packages/integrations` and `apps/web` add the parsers.
 */
function element(
  tagName: string,
  children: readonly CampaignSourceNode[] = [],
  attributes: readonly Readonly<{ name: string; value: string }>[] = [],
): CampaignSourceNode {
  return Object.freeze({
    attributes: Object.freeze(attributes),
    children: Object.freeze(children),
    kind: "element" as const,
    tagName,
  });
}

function text(value: string): CampaignSourceNode {
  return Object.freeze({ kind: "text" as const, text: value });
}

function sanitize(...roots: readonly CampaignSourceNode[]) {
  return sanitizeCampaignBody("", () => Object.freeze(roots));
}

function html(...roots: readonly CampaignSourceNode[]): string {
  const result = sanitize(...roots);
  return result.ok
    ? result.html
    : `refused: ${JSON.stringify(result.refusals)}`;
}

describe("sanitizeCampaignBody", () => {
  it("keeps the five tags and strips the rest, word for word", () => {
    expect(
      html(
        element("p", [
          text("We are "),
          element("strong", [text("hiring")]),
          text(" now"),
        ]),
      ),
    ).toBe("<p>We are hiring now</p>");
  });

  it("removes a raw-text element with everything inside it", () => {
    expect(
      html(
        element("script", [text("window.alert(1)")]),
        element("p", [text("Hi")]),
      ),
    ).toBe("<p>Hi</p>");
  });

  it("turns a stripped block element into a line of its own", () => {
    expect(
      html(element("div", [text("First")]), element("div", [text("Second")])),
    ).toBe("<p>First</p><p>Second</p>");
  });

  it("flattens a list inside a list and keeps every line", () => {
    expect(
      html(
        element("ul", [
          element("li", [
            text("Outer"),
            element("ul", [element("li", [text("Inner")])]),
          ]),
          element("li", [text("Last")]),
        ]),
      ),
    ).toBe("<ul><li>Outer</li><li>Inner</li><li>Last</li></ul>");
  });

  it("joins text a stripped tag had separated before collapsing it", () => {
    expect(
      html(element("p", [text("Hi "), element("span", []), text(" there")])),
    ).toBe("<p>Hi there</p>");
  });

  it("drops whitespace between blocks and trims each line's edges", () => {
    expect(
      html(
        element("p", [text("  Hi  ")]),
        text("\n  "),
        element("p", [text("There")]),
      ),
    ).toBe("<p>Hi</p><p>There</p>");
  });

  it("drops breaks at a line's edges but keeps them inside it", () => {
    expect(
      html(
        element("p", [
          element("br"),
          text("One"),
          element("br"),
          text("Two"),
          element("br"),
        ]),
      ),
    ).toBe("<p>One<br />Two</p>");
  });

  it("escapes text and attribute values on the way out", () => {
    expect(html(element("p", [text("Tools & <process>")]))).toBe(
      "<p>Tools &amp; &lt;process&gt;</p>",
    );
    expect(
      html(
        element("p", [
          element(
            "a",
            [text("q")],
            [{ name: "href", value: 'https://warp.com/?q="x"&y' }],
          ),
        ]),
      ),
    ).toBe('<p><a href="https://warp.com/?q=&quot;x&quot;&amp;y">q</a></p>');
  });

  it("removes control characters rather than storing them", () => {
    expect(html(element("p", [text("A\u001fB\u0000C")]))).toBe("<p>ABC</p>");
  });

  it("reports the links and registered variables a kept body carries", () => {
    const result = sanitize(
      element("p", [
        text("Hi {first_name}, see "),
        element(
          "a",
          [text("Warp")],
          [{ name: "href", value: "https://warp.com" }],
        ),
        text(" — {company_name}"),
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.links).toStrictEqual(["https://warp.com"]);
    expect(result.variables).toStrictEqual(["{first_name}", "{company_name}"]);
  });

  it("keeps an anchor's words when the anchor has no destination", () => {
    expect(html(element("p", [element("a", [text("Warp")])]))).toBe(
      "<p>Warp</p>",
    );
  });

  it("collects every refusal rather than stopping at the first", () => {
    const result = sanitize(
      element("p", [
        element("a", [text("one")], [{ name: "href", value: "http://a.test" }]),
        element("a", [text("two")], [{ name: "href", value: "/careers" }]),
        text(" {company}"),
      ]),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusals).toStrictEqual([
      { code: "link_scheme_refused", href: "http://a.test" },
      { code: "link_malformed", href: "/careers" },
      {
        code: "variable_unregistered",
        registeredVariables: campaignVariableNames,
        token: "{company}",
      },
    ]);
  });

  it("refuses a body that sanitises to nothing", () => {
    const result = sanitize(element("div", [element("br")]));
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.refusals).toStrictEqual([{ code: "body_empty" }]);
  });

  it("refuses more markup than is worth parsing without parsing it", () => {
    let parsed = false;
    const result = sanitizeCampaignBody("<p>x</p>".repeat(2_000), () => {
      parsed = true;
      return [];
    });
    expect(parsed).toBe(false);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusals).toStrictEqual([{ code: "body_too_complex" }]);
    }
  });

  it("produces a model whose serialisation is the stored html", () => {
    const result = sanitize(
      element("ul", [
        element("li", [text("One")]),
        element("li", [text("Two")]),
      ]),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.model).toStrictEqual([
      {
        items: [
          { children: [{ kind: "text", text: "One" }] },
          { children: [{ kind: "text", text: "Two" }] },
        ],
        kind: "list",
      },
    ]);
    expect(result.html).toBe("<ul><li>One</li><li>Two</li></ul>");
  });
});
