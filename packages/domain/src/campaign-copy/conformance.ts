/**
 * The conformance table: every way markup can arrive, and what is stored for it.
 *
 * One HTML parser exists in the product — parse5, behind
 * `@provena/integrations/campaign-copy/ingress` — because
 * `apps/web/src/test/policies/colour-policy.ts` forbids a runtime HTML parse in
 * the web deployable, so the browser normalises the editor's own document
 * rather than a string. This table is executed against that one sanitiser in
 * `packages/integrations/test/campaign-copy`, and it is what a change to the
 * policy or the walk has to answer to.
 *
 * It lives in this package rather than in `@provena/testkit` because
 * `integrations-package-boundary` keeps testkit out of the adapter that runs
 * it. It is data with no runner in it, so a second executor — a real browser,
 * were the parse ever allowed there — costs a file rather than a rewrite.
 *
 * Every case is a whole body, and every expectation records what the sanitiser
 * produced rather than what would have been convenient.
 */

import {
  campaignBodyMaximumCharacters,
  campaignBodyMaximumMarkupTokens,
  campaignVariableNames,
  type CampaignVariableName,
} from "./policy.ts";
import type { CampaignCopyRefusal } from "./refusals.ts";

export type CampaignCopyConformanceExpectation =
  | Readonly<{
      html: string;
      links: readonly string[];
      ok: true;
      variables: readonly CampaignVariableName[];
    }>
  | Readonly<{ ok: false; refusals: readonly CampaignCopyRefusal[] }>;

export type CampaignCopyConformanceCase = Readonly<{
  expected: CampaignCopyConformanceExpectation;
  name: string;
  source: string;
}>;

function kept(
  html: string,
  links: readonly string[] = [],
  variables: readonly CampaignVariableName[] = [],
): CampaignCopyConformanceExpectation {
  return Object.freeze({
    html,
    links: Object.freeze(links),
    ok: true as const,
    variables: Object.freeze(variables),
  });
}

function refused(
  ...refusals: readonly CampaignCopyRefusal[]
): CampaignCopyConformanceExpectation {
  return Object.freeze({
    ok: false as const,
    refusals: Object.freeze(refusals),
  });
}

/** `<p>` + n × `a` + `</p>`, so the canonical form is exactly `total` long. */
function paragraphOfLength(total: number): string {
  return `<p>${"a".repeat(total - "<p></p>".length)}</p>`;
}

const atLimit = paragraphOfLength(campaignBodyMaximumCharacters);
const overLimit = paragraphOfLength(campaignBodyMaximumCharacters + 1);

export const campaignCopyConformanceCases: readonly CampaignCopyConformanceCase[] =
  Object.freeze([
    Object.freeze({
      expected: kept("<p>Hi Ada,</p><p>Are you open to a short chat?</p>"),
      name: "paragraphs survive, and the whitespace between them does not",
      source: "<p>Hi Ada,</p>\n  <p>Are you open to a short chat?</p>\n",
    }),
    Object.freeze({
      expected: kept("<p>We are hiring two engineers.</p>"),
      name: "a disallowed inline tag is stripped and its words are kept",
      source: "<p>We are <strong>hiring</strong> <em>two</em> engineers.</p>",
    }),
    Object.freeze({
      expected: kept("<p>First line</p><p>Second line</p>"),
      name: "a div-per-line paste becomes paragraphs",
      source: "<div>First line</div><div>Second line</div>",
    }),
    Object.freeze({
      expected: kept("<p>Line one<br />Line two</p>"),
      name: "a line break is kept",
      source: "<p>Line one<br>Line two</p>",
    }),
    Object.freeze({
      expected: kept("<p>Hi</p>"),
      name: "breaks at the edge of a line are trimmed away",
      source: "<p><br>Hi<br><br></p>",
    }),
    Object.freeze({
      expected: kept("<p>Hi Ada,</p>"),
      name: "a script element is removed with its contents",
      source: '<p>Hi Ada,</p><script>window.alert("hello")</script>',
    }),
    Object.freeze({
      expected: kept("<p>Hi Ada,</p>"),
      name: "a style element is removed with its contents",
      source: "<style>p { color: red }</style><p>Hi Ada,</p>",
    }),
    Object.freeze({
      expected: kept("<p>Hi Ada,</p>"),
      name: "an iframe is removed with its contents",
      source: '<p>Hi Ada,</p><iframe src="https://warp.com">fallback</iframe>',
    }),
    Object.freeze({
      expected: kept(
        '<p>Hi Ada, see <a href="https://warp.com">Warp</a>.</p>',
        ["https://warp.com"],
      ),
      name: "event-handler attributes are not carried over",
      source:
        '<p onclick="steal()">Hi Ada, see <a href="https://warp.com" onmouseover="steal()">Warp</a>.</p>',
    }),
    Object.freeze({
      expected: refused(
        Object.freeze({
          code: "link_scheme_refused" as const,
          href: "javascript:alert(1)",
        }),
      ),
      name: "a javascript: href is refused, naming the link",
      source: '<p><a href="javascript:alert(1)">click here</a></p>',
    }),
    Object.freeze({
      expected: refused(
        Object.freeze({
          code: "link_scheme_refused" as const,
          href: "data:text/plain,hello",
        }),
      ),
      name: "a data: href is refused, naming the link",
      source: '<p><a href="data:text/plain,hello">click here</a></p>',
    }),
    Object.freeze({
      expected: refused(
        Object.freeze({
          code: "link_scheme_refused" as const,
          href: "http://warp.com/product",
        }),
      ),
      name: "an http: href is refused, naming the link",
      source: '<p>See <a href="http://warp.com/product">the product</a>.</p>',
    }),
    Object.freeze({
      expected: refused(
        Object.freeze({ code: "link_malformed" as const, href: "/careers" }),
      ),
      name: "a relative href is refused as malformed",
      source: '<p>See <a href="/careers">careers</a>.</p>',
    }),
    Object.freeze({
      expected: kept("<p>Warp</p>"),
      name: "an anchor with no destination keeps its words and stops being a link",
      source: "<p><a>Warp</a></p>",
    }),
    Object.freeze({
      expected: kept(
        '<p><a href="https://warp.com/careers">https://warp.com/careers</a></p>',
        ["https://warp.com/careers"],
      ),
      name: "a bare-URL anchor stays an anchor",
      source:
        '<p><a href="https://warp.com/careers">https://warp.com/careers</a></p>',
    }),
    Object.freeze({
      expected: kept(
        '<p>Reply, or email <a href="mailto:sarah@warp.com">sarah@warp.com</a>.</p>',
        ["mailto:sarah@warp.com"],
      ),
      name: "a mailto link is kept",
      source:
        '<p>Reply, or email <a href="mailto:sarah@warp.com">sarah@warp.com</a>.</p>',
    }),
    Object.freeze({
      expected: refused(
        Object.freeze({
          code: "link_contains_variable" as const,
          href: "https://{company_name}.com",
        }),
      ),
      name: "a variable inside an href is refused",
      source: '<p>See <a href="https://{company_name}.com">the site</a>.</p>',
    }),
    Object.freeze({
      expected: kept("<p>First</p><p>Second</p>"),
      name: "unclosed paragraphs are closed by the parser",
      source: "<p>First<p>Second",
    }),
    Object.freeze({
      expected: kept("<ul><li>One</li><li>Two</li></ul>"),
      name: "unclosed list items are closed by the parser",
      source: "<ul><li>One<li>Two",
    }),
    Object.freeze({
      expected: kept("<ul><li>Outer</li><li>Inner</li><li>Last</li></ul>"),
      name: "a list nested in a list is flattened and keeps every line",
      source: "<ul><li>Outer<ul><li>Inner</li></ul></li><li>Last</li></ul>",
    }),
    Object.freeze({
      expected: kept("<ul><li>One</li><li>Two</li></ul>"),
      name: "an ordered list becomes the one list kind there is",
      source: "<ol><li>One</li><li>Two</li></ol>",
    }),
    Object.freeze({
      expected: kept("<p>Tools &amp; process, &lt;not&gt; hype</p>"),
      name: "entities become text and are escaped again on the way out",
      source: "<p>Tools &amp; process, &lt;not&gt; hype</p>",
    }),
    Object.freeze({
      expected: kept("<p>Ada\u00a0Lovelace</p>"),
      name: "a non-breaking space stays a non-breaking space",
      source: "<p>Ada&nbsp;Lovelace</p>",
    }),
    Object.freeze({
      expected: kept("<p>Hi there</p>"),
      name: "a comment goes and the text it split is joined",
      source: "<p>Hi <!-- a note --> there</p>",
    }),
    Object.freeze({
      expected: kept(
        "<p>Congrats on the raise \u{1f389} \u{1f44b}\u{1f3fd} :)</p>",
      ),
      name: "emoji and emoticons pass through untouched",
      source: "<p>Congrats on the raise \u{1f389} \u{1f44b}\u{1f3fd} :)</p>",
    }),
    Object.freeze({
      expected: kept(
        "<p>Hi {first_name}, {sender_first_name} here about {role_title} at {company_name}.</p>",
        [],
        [
          "{first_name}",
          "{sender_first_name}",
          "{role_title}",
          "{company_name}",
        ],
      ),
      name: "registered variables are reported in the order they appear",
      source:
        "<p>Hi {first_name}, {sender_first_name} here about {role_title} at {company_name}.</p>",
    }),
    Object.freeze({
      expected: refused(
        Object.freeze({
          code: "variable_unregistered" as const,
          registeredVariables: campaignVariableNames,
          token: "{company}",
        }),
      ),
      name: "an unregistered token is refused by name, with the registry listed",
      source: "<p>Hi {first_name}, how is hiring at {company} going?</p>",
    }),
    Object.freeze({
      expected: refused(
        Object.freeze({
          code: "variable_unregistered" as const,
          registeredVariables: campaignVariableNames,
          token: "{first name}",
        }),
        Object.freeze({
          code: "variable_unregistered" as const,
          registeredVariables: campaignVariableNames,
          token: "{}",
        }),
      ),
      name: "the token scan is greedy, and names each token once",
      source: "<p>Hi {first name}, {first name} — {} —</p>",
    }),
    Object.freeze({
      expected: refused(Object.freeze({ code: "body_empty" as const })),
      name: "markup with no words leaves nothing to store",
      source: "<div><span></span><br></div>",
    }),
    Object.freeze({
      expected: kept(atLimit),
      name: "a body of exactly ten thousand characters is kept",
      source: atLimit,
    }),
    Object.freeze({
      expected: refused(
        Object.freeze({
          characterCount: campaignBodyMaximumCharacters + 1,
          code: "body_too_long" as const,
          maximumCharacters: campaignBodyMaximumCharacters,
        }),
      ),
      name: "a body one character over the bound is refused",
      source: overLimit,
    }),
    Object.freeze({
      expected: refused(Object.freeze({ code: "body_too_complex" as const })),
      name: "a paste with more markup than is worth parsing is refused before the parse",
      source: "<p>x</p>".repeat(campaignBodyMaximumMarkupTokens / 2 + 1),
    }),
  ]);
