import { parse, type DefaultTreeAdapterMap } from "parse5";

import type { CampaignSourceNode } from "@provena/domain";

type HtmlNode = DefaultTreeAdapterMap["node"];

/**
 * parse5's tree, reduced to the two node kinds the policy knows about.
 *
 * A whole document is parsed rather than a fragment, and the body's children
 * are what is walked. That is not the obvious choice for a body of copy, but it
 * is the one the browser half can match: the web deployable may not assign
 * `innerHTML` — a repository policy the preview depends on — so its only parse
 * is `DOMParser.parseFromString`, which is a document parse. Two engines
 * running the same algorithm in the same mode is worth more here than parsing
 * a fragment as a fragment.
 *
 * `scriptingEnabled` is off for the same reason: `DOMParser` produces a
 * document with no browsing context, where the scripting flag is false, and
 * that flag is what decides whether `<noscript>` holds elements or raw text.
 *
 * A `<template>` element's own children live in `content` rather than in
 * `childNodes`, and are not read: a template's contents are inert markup, and
 * both engines drop them by the same omission. Comments and doctypes have no
 * kind here, so they are dropped as well.
 */
function toSourceNodes(
  nodes: readonly HtmlNode[],
): readonly CampaignSourceNode[] {
  const mapped: CampaignSourceNode[] = [];

  for (const node of nodes) {
    if (node.nodeName === "#text" && "value" in node) {
      mapped.push(Object.freeze({ kind: "text" as const, text: node.value }));
      continue;
    }
    if (!("tagName" in node)) continue;

    mapped.push(
      Object.freeze({
        attributes: Object.freeze(
          node.attrs.map((attribute) =>
            Object.freeze({ name: attribute.name, value: attribute.value }),
          ),
        ),
        children: toSourceNodes(node.childNodes),
        kind: "element" as const,
        tagName: node.tagName,
      }),
    );
  }

  return Object.freeze(mapped);
}

function findBody(node: HtmlNode): HtmlNode | undefined {
  if ("tagName" in node && node.tagName === "body") return node;
  if (!("childNodes" in node)) return undefined;

  for (const child of node.childNodes) {
    const body = findBody(child);
    if (body !== undefined) return body;
  }
  return undefined;
}

export function parseCampaignSource(
  source: string,
): readonly CampaignSourceNode[] {
  const body = findBody(parse(source, { scriptingEnabled: false }));
  return body === undefined || !("childNodes" in body)
    ? Object.freeze([])
    : toSourceNodes(body.childNodes);
}
