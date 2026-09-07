import {
  isRegisteredCampaignVariable,
  type CampaignBodyInline,
  type CampaignBodyModel,
  type CampaignBodyPhrase,
  type CampaignVariableName,
} from "@provena/domain";

/** Resolved facts supplied by the preview or the canonical Sending serializer. */
export type CampaignVariableValues = Readonly<
  Record<CampaignVariableName, string>
>;

/**
 * Greedy on purpose, and the same shape the policy matches with: any `{…}`
 * token is looked up, and one the registry does not hold is left as it was
 * written rather than blanked. Nothing stored can carry an unregistered token —
 * a save refuses it by name — so this only ever fires on copy the browser
 * sanitiser has just accepted.
 */
const variableToken = /\{[^{}]*\}/gu;

/**
 * One run of text with its variables substituted. Exported because the subject
 * is a plain string rather than a document and must resolve the same way the
 * body's text runs do, against the same registry.
 */
export function resolveCampaignText(
  text: string,
  values: CampaignVariableValues,
): string {
  return text.replaceAll(variableToken, (token) =>
    isRegisteredCampaignVariable(token) ? values[token] : token,
  );
}

function resolvePhrases(
  nodes: readonly CampaignBodyPhrase[],
  values: CampaignVariableValues,
): readonly CampaignBodyPhrase[] {
  return Object.freeze(
    nodes.map((node) =>
      node.kind === "break"
        ? node
        : Object.freeze({
            kind: "text" as const,
            text: resolveCampaignText(node.text, values),
          }),
    ),
  );
}

function resolveInlines(
  nodes: readonly CampaignBodyInline[],
  values: CampaignVariableValues,
): readonly CampaignBodyInline[] {
  return Object.freeze(
    nodes.map((node) => {
      if (node.kind === "break") return node;
      if (node.kind === "text") {
        return Object.freeze({
          kind: "text" as const,
          text: resolveCampaignText(node.text, values),
        });
      }
      // The address is left exactly as stored. A variable cannot be inside one
      // — the policy refuses `link_contains_variable` at save — so there is
      // nothing here to substitute and substituting anyway would be the one
      // way a preview could show a link the send path would not follow.
      return Object.freeze({
        children: resolvePhrases(node.children, values),
        href: node.href,
        kind: "link" as const,
      });
    }),
  );
}

/**
 * The body a candidate would read, as the same document model.
 *
 * Substitution happens on the model's text runs rather than on markup, which
 * is what lets a `{first_name}` inside link text resolve while the `href`
 * beside it cannot be touched.
 */
export function resolveCampaignBodyModel(
  model: CampaignBodyModel,
  values: CampaignVariableValues,
): CampaignBodyModel {
  return Object.freeze(
    model.map((block) =>
      block.kind === "list"
        ? Object.freeze({
            items: Object.freeze(
              block.items.map((item) =>
                Object.freeze({
                  children: resolveInlines(item.children, values),
                }),
              ),
            ),
            kind: "list" as const,
          })
        : Object.freeze({
            children: resolveInlines(block.children, values),
            kind: "paragraph" as const,
          }),
    ),
  );
}
