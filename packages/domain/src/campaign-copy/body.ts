/**
 * One body, from untrusted markup to the canonical stored form.
 *
 * A body is sanitised twice in the product's life: server-side on write, which
 * is the authority, and in the browser as the CPL types, so a preview of
 * unsaved copy shows what a save would have kept. This module is what both run,
 * in the layer neither an HTML parser nor a DOM can reach.
 *
 * The tree is the parameter. Everything after it — what is kept, what is
 * stripped, what is refused, and every character of the string that gets stored
 * — happens here, once, for both, so the two cannot answer differently about
 * the same document. Only the server turns markup into a tree; the browser
 * reads the editor's own.
 *
 * The canonical form carries no insignificant whitespace and no newlines, so
 * re-sanitising a stored body returns the same string. That is what makes
 * "the stored value is canonical" a fact rather than a hope, and it is
 * property-tested rather than asserted.
 */

import {
  campaignBodyMaximumCharacters,
  campaignBodyMaximumMarkupTokens,
  campaignVariableNames,
  isRawTextCampaignTag,
  isRegisteredCampaignVariable,
  matchCampaignVariableTokens,
  validateCampaignLinkHref,
  type CampaignVariableName,
} from "./policy.ts";
import type { CampaignCopyRefusal } from "./refusals.ts";

/**
 * The tree shape both engines are mapped onto. Deliberately smaller than either
 * of them: no namespaces, no document, no comments, no template contents. A
 * node kind that is absent here is a node kind neither adapter can disagree
 * about.
 */
export type CampaignSourceAttribute = Readonly<{
  name: string;
  value: string;
}>;

export type CampaignSourceNode =
  | Readonly<{
      attributes: readonly CampaignSourceAttribute[];
      children: readonly CampaignSourceNode[];
      kind: "element";
      /** Lower-case, as both HTML parsers report it. */
      tagName: string;
    }>
  | Readonly<{ kind: "text"; text: string }>;

/** What a link may contain: text and line breaks, never another link. */
export type CampaignBodyPhrase =
  Readonly<{ kind: "break" }> | Readonly<{ kind: "text"; text: string }>;

export type CampaignBodyInline =
  | CampaignBodyPhrase
  | Readonly<{
      children: readonly CampaignBodyPhrase[];
      href: string;
      kind: "link";
    }>;

export type CampaignBodyListItem = Readonly<{
  children: readonly CampaignBodyInline[];
}>;

export type CampaignBodyBlock =
  | Readonly<{ items: readonly CampaignBodyListItem[]; kind: "list" }>
  | Readonly<{ children: readonly CampaignBodyInline[]; kind: "paragraph" }>;

/**
 * What the preview renders. It crosses to the client as data and is mapped to
 * React elements there, because the preview may not inject HTML.
 */
export type CampaignBodyModel = readonly CampaignBodyBlock[];

export type CampaignBodySanitizationResult =
  | Readonly<{
      /** The canonical form: what is stored, previewed and sent. */
      html: string;
      /** Every link the body carries, in document order, without repeats. */
      links: readonly string[];
      model: CampaignBodyModel;
      ok: true;
      variables: readonly CampaignVariableName[];
    }>
  | Readonly<{ ok: false; refusals: readonly CampaignCopyRefusal[] }>;

/**
 * Parse markup into the neutral tree. Both adapters parse a whole document with
 * scripting disabled and walk its body, because that is the one mode both
 * engines can be put into: the web deployable may not assign `innerHTML`, so
 * its only parse is `DOMParser`, and a fragment parse on the server would
 * disagree with it about markup neither of them is wrong about.
 */
export type CampaignSourceParser = (
  source: string,
) => readonly CampaignSourceNode[];

/**
 * Block-level elements that end the line they are on. `p` is here rather than
 * beside the other allowed tags because a kept `p` and a stripped `div` do the
 * same thing to the text around them, and pasted mail is mostly `div`s.
 */
const blockBoundaryTagNames: ReadonlySet<string> = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "dd",
  "div",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "p",
  "pre",
  "section",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
]);

/** `ol` opens a list too. There is one list kind, and its numbering is lost. */
const listTagNames: ReadonlySet<string> = new Set(["ol", "ul"]);

const htmlWhitespaceRun = /[\t\n\f\r ]+/gu;
const htmlWhitespaceOnly = /^[\t\n\f\r ]*$/u;
/**
 * Control characters that survive HTML parsing but are not text. They are
 * removed rather than escaped: nothing legible produces them, they are
 * invisible in the editor, and `normalizeCampaignSequenceContent` uses two of
 * them as its own separators.
 */
const forbiddenControlCharacters =
  /[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/gu;

function escapeText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeText(value).replaceAll('"', "&quot;");
}

function normalizeTextRun(value: string): string {
  return value
    .replaceAll(htmlWhitespaceRun, " ")
    .replaceAll(forbiddenControlCharacters, "");
}

/**
 * Join the text that ends up adjacent once a stripped tag or a comment no
 * longer separates it, collapse whitespace across the join, and — at a block
 * edge only — trim. Joining before collapsing matters: `Hi <!--x--> there`
 * arrives as two runs whose own edges are already single spaces, and collapsing
 * each on its own would leave two.
 *
 * Whitespace inside a link is left alone: `see <a> here </a>.` reads with the
 * spaces, and removing them would change the sentence rather than tidy it.
 */
function finishInline(
  nodes: readonly CampaignBodyInline[],
  trimEdges: boolean,
): readonly CampaignBodyInline[] {
  const joined: CampaignBodyInline[] = [];
  for (const node of nodes) {
    const previous = joined.at(-1);
    if (node.kind === "text" && previous?.kind === "text") {
      joined[joined.length - 1] = Object.freeze({
        kind: "text" as const,
        text: previous.text + node.text,
      });
      continue;
    }
    joined.push(node);
  }

  const merged = joined.map((node) =>
    node.kind === "text"
      ? Object.freeze({
          kind: "text" as const,
          text: normalizeTextRun(node.text),
        })
      : node,
  );

  if (trimEdges) {
    trimEdge(merged, "start");
    trimEdge(merged, "end");
  }

  return Object.freeze(
    merged.filter((node) => node.kind !== "text" || node.text !== ""),
  );
}

function trimEdge(nodes: CampaignBodyInline[], edge: "end" | "start"): void {
  for (;;) {
    const index = edge === "start" ? 0 : nodes.length - 1;
    const node = nodes[index];
    if (node === undefined) return;
    if (node.kind === "break") {
      nodes.splice(index, 1);
      continue;
    }
    if (node.kind !== "text") return;
    const text = edge === "start" ? node.text.trimStart() : node.text.trimEnd();
    if (text === "") {
      nodes.splice(index, 1);
      continue;
    }
    nodes[index] = Object.freeze({ kind: "text" as const, text });
    return;
  }
}

function serializePhrases(nodes: readonly CampaignBodyPhrase[]): string {
  return nodes
    .map((node) => (node.kind === "break" ? "<br />" : escapeText(node.text)))
    .join("");
}

function serializeInline(nodes: readonly CampaignBodyInline[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "break") return "<br />";
      if (node.kind === "text") return escapeText(node.text);
      return `<a href="${escapeAttribute(node.href)}">${serializePhrases(node.children)}</a>`;
    })
    .join("");
}

function serializeModel(model: CampaignBodyModel): string {
  return model
    .map((block) =>
      block.kind === "paragraph"
        ? `<p>${serializeInline(block.children)}</p>`
        : `<ul>${block.items
            .map((item) => `<li>${serializeInline(item.children)}</li>`)
            .join("")}</ul>`,
    )
    .join("");
}

function collectText(nodes: readonly CampaignBodyInline[], into: string[]) {
  for (const node of nodes) {
    if (node.kind === "text") into.push(node.text);
    if (node.kind === "link") collectText(node.children, into);
  }
}

/**
 * A byte count alone does not bound a parser's work for deeply nested markup,
 * so the markup this is about to parse is counted before any parser sees it.
 */
function exceedsMarkupBudget(source: string): boolean {
  let markupTokens = 0;
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) !== 0x3c) continue;
    markupTokens += 1;
    if (markupTokens > campaignBodyMaximumMarkupTokens) return true;
  }
  return false;
}

/**
 * The walk. State is four open things — the blocks so far, an open paragraph,
 * an open list and an open list item — and the rules that open and close them.
 */
function buildModel(
  roots: readonly CampaignSourceNode[],
  refusals: CampaignCopyRefusal[],
  links: string[],
): CampaignBodyModel {
  const blocks: CampaignBodyBlock[] = [];
  let paragraph: CampaignBodyInline[] | null = null;
  let items: CampaignBodyListItem[] | null = null;
  let item: CampaignBodyInline[] | null = null;
  let listDepth = 0;
  let listItemDepth = 0;

  function closeParagraph(): void {
    if (paragraph === null) return;
    const children = finishInline(paragraph, true);
    paragraph = null;
    if (children.length > 0)
      blocks.push(Object.freeze({ children, kind: "paragraph" as const }));
  }

  function closeItem(): void {
    if (item === null) return;
    const children = finishInline(item, true);
    item = null;
    if (children.length > 0) items?.push(Object.freeze({ children }));
  }

  function closeList(): void {
    closeItem();
    if (items === null) return;
    const closed = items;
    items = null;
    if (closed.length > 0) {
      blocks.push(
        Object.freeze({ items: Object.freeze(closed), kind: "list" as const }),
      );
    }
  }

  /** End the current line, whichever kind of line it is. */
  function endLine(): void {
    if (item === null) closeParagraph();
    else closeItem();
  }

  function sink(): CampaignBodyInline[] {
    if (item !== null) return item;
    if (listItemDepth > 0) {
      item = [];
      return item;
    }
    if (paragraph !== null) return paragraph;
    if (listDepth === 0) closeList();
    paragraph = [];
    return paragraph;
  }

  function visitPhrases(
    nodes: readonly CampaignSourceNode[],
    into: CampaignBodyPhrase[],
  ): void {
    for (const node of nodes) {
      if (node.kind === "text") {
        into.push(Object.freeze({ kind: "text" as const, text: node.text }));
        continue;
      }
      if (isRawTextCampaignTag(node.tagName)) continue;
      if (node.tagName === "br") {
        into.push(Object.freeze({ kind: "break" as const }));
        continue;
      }
      visitPhrases(node.children, into);
    }
  }

  function visitLink(
    node: Extract<CampaignSourceNode, { kind: "element" }>,
  ): void {
    const href = node.attributes.find(
      (attribute) => attribute.name === "href",
    )?.value;
    if (href === undefined) {
      // An anchor with no destination is not a link; keep what it said.
      visit(node.children);
      return;
    }

    const result = validateCampaignLinkHref(href);
    if (!result.ok) {
      refusals.push(result.refusal);
      visit(node.children);
      return;
    }

    const phrases: CampaignBodyPhrase[] = [];
    visitPhrases(node.children, phrases);
    const children = finishInline(phrases, false).filter(
      (child): child is CampaignBodyPhrase => child.kind !== "link",
    );
    if (children.length === 0) return;

    if (!links.includes(result.href)) links.push(result.href);
    sink().push(
      Object.freeze({ children, href: result.href, kind: "link" as const }),
    );
  }

  function visit(nodes: readonly CampaignSourceNode[]): void {
    for (const node of nodes) {
      if (node.kind === "text") {
        // Whitespace between blocks is insignificant and must not open one.
        if (
          item === null &&
          paragraph === null &&
          htmlWhitespaceOnly.test(node.text)
        ) {
          continue;
        }
        sink().push(Object.freeze({ kind: "text" as const, text: node.text }));
        continue;
      }

      const { tagName } = node;
      if (isRawTextCampaignTag(tagName)) continue;

      if (tagName === "br") {
        sink().push(Object.freeze({ kind: "break" as const }));
        continue;
      }

      if (tagName === "a") {
        visitLink(node);
        continue;
      }

      if (listTagNames.has(tagName)) {
        if (items === null) {
          closeParagraph();
          items = [];
          listDepth += 1;
          visit(node.children);
          listDepth -= 1;
          closeList();
        } else {
          // A list inside a list keeps its lines and loses its indentation.
          listDepth += 1;
          visit(node.children);
          listDepth -= 1;
        }
        continue;
      }

      if (tagName === "li") {
        if (items === null) {
          closeParagraph();
          items = [];
        }
        closeItem();
        item = [];
        listItemDepth += 1;
        visit(node.children);
        listItemDepth -= 1;
        closeItem();
        continue;
      }

      if (blockBoundaryTagNames.has(tagName)) {
        endLine();
        visit(node.children);
        endLine();
        continue;
      }

      // Everything else: the tag goes, the words stay.
      visit(node.children);
    }
  }

  visit(roots);
  closeParagraph();
  closeList();
  return Object.freeze(blocks);
}

function refused(
  refusals: readonly CampaignCopyRefusal[],
): CampaignBodySanitizationResult {
  return Object.freeze({
    ok: false as const,
    refusals: Object.freeze(refusals),
  });
}

/**
 * Sanitise a body that is already a tree.
 *
 * The editor holds its content as a document, not as a string, so the browser
 * normalises through this entry point and never parses markup — which it could
 * not do anyway: `apps/web/src/test/policies/colour-policy.ts` forbids every
 * runtime HTML parse in the web deployable. Markup arriving as a string is the
 * server's to parse.
 *
 * Refusals accumulate rather than stopping at the first, because SC10 names
 * every offending token at once and a CPL who fixes one link only to be shown
 * the next is being made to save three times.
 */
export function sanitizeCampaignBodyTree(
  roots: readonly CampaignSourceNode[],
): CampaignBodySanitizationResult {
  const refusals: CampaignCopyRefusal[] = [];
  const links: string[] = [];
  const model = buildModel(roots, refusals, links);

  const texts: string[] = [];
  for (const block of model) {
    if (block.kind === "paragraph") collectText(block.children, texts);
    else for (const item of block.items) collectText(item.children, texts);
  }

  const variables: CampaignVariableName[] = [];
  const unregistered: string[] = [];
  for (const text of texts) {
    for (const token of matchCampaignVariableTokens(text)) {
      if (isRegisteredCampaignVariable(token)) {
        if (!variables.includes(token)) variables.push(token);
      } else if (!unregistered.includes(token)) {
        unregistered.push(token);
      }
    }
  }
  for (const token of unregistered) {
    refusals.push(
      Object.freeze({
        code: "variable_unregistered" as const,
        registeredVariables: campaignVariableNames,
        token,
      }),
    );
  }

  const html = serializeModel(model);
  if (html.length > campaignBodyMaximumCharacters) {
    refusals.push(
      Object.freeze({
        characterCount: html.length,
        code: "body_too_long" as const,
        maximumCharacters: campaignBodyMaximumCharacters,
      }),
    );
  }
  if (model.length === 0) {
    refusals.push(Object.freeze({ code: "body_empty" as const }));
  }

  if (refusals.length > 0) return refused(refusals);

  return Object.freeze({
    html,
    links: Object.freeze(links),
    model,
    ok: true as const,
    variables: Object.freeze(variables),
  });
}

/**
 * Sanitise a body that arrives as markup, using the caller's parser.
 *
 * The markup budget is spent before the parser is called, not after, because
 * counting `<` is what makes a pathological paste cheap to refuse.
 */
export function sanitizeCampaignBody(
  source: string,
  parseSource: CampaignSourceParser,
): CampaignBodySanitizationResult {
  if (exceedsMarkupBudget(source)) {
    return refused([Object.freeze({ code: "body_too_complex" as const })]);
  }
  return sanitizeCampaignBodyTree(parseSource(source));
}
