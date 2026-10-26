/**
 * The Block Kit elements the composers use, built from typed inputs so a
 * message or view is assembled here and never as a string of JSON. Slack's
 * mrkdwn is the only markup that reaches a channel; the composers are the
 * only writers of it, and every user-supplied value is escaped before it is
 * placed in one.
 */

export type SlackImageElement = Readonly<{
  type: "image";
  image_url: string;
  alt_text: string;
}>;

export type SlackPlainText = Readonly<{
  type: "plain_text";
  text: string;
  emoji: false;
}>;

export type SlackMarkdownText = Readonly<{ type: "mrkdwn"; text: string }>;

export type SlackSectionBlock = Readonly<{
  type: "section";
  text: SlackMarkdownText | SlackPlainText;
  accessory?: SlackImageElement;
}>;

export type SlackContextBlock = Readonly<{
  type: "context";
  elements: readonly (SlackMarkdownText | SlackImageElement)[];
}>;

export type SlackRichTextBlock = Readonly<{
  type: "rich_text";
  elements: readonly Readonly<{
    type: "rich_text_section";
    elements: readonly Readonly<{ type: "text"; text: string }>[];
  }>[];
}>;

export type SlackButtonElement = Readonly<{
  type: "button";
  action_id: string;
  text: SlackPlainText;
  value: string;
  style?: "primary";
}>;

export type SlackActionsBlock = Readonly<{
  type: "actions";
  block_id: string;
  elements: readonly SlackButtonElement[];
}>;

export type SlackCheckboxOption = Readonly<{
  text: SlackPlainText;
  value: string;
}>;

export type SlackInputBlock = Readonly<{
  type: "input";
  block_id: string;
  optional: true;
  label: SlackPlainText;
  element:
    | Readonly<{
        type: "checkboxes";
        action_id: string;
        options: readonly SlackCheckboxOption[];
      }>
    | Readonly<{
        type: "plain_text_input";
        action_id: string;
        multiline: true;
      }>;
}>;

export type SlackBlock =
  | SlackActionsBlock
  | SlackContextBlock
  | SlackInputBlock
  | SlackRichTextBlock
  | SlackSectionBlock
  | Readonly<{ type: "divider" }>;

export type SlackModalView = Readonly<{
  type: "modal";
  callback_id: string;
  private_metadata: string;
  title: SlackPlainText;
  submit: SlackPlainText;
  close: SlackPlainText;
  blocks: readonly SlackBlock[];
}>;

/** Slack refuses a section whose text runs past 3,000 characters. */
export const maximumSectionCharacters = 3000;

export function plainText(text: string): SlackPlainText {
  return Object.freeze({ type: "plain_text", text, emoji: false });
}

/** Literal text preserves email line breaks without interpreting Slack markup. */
export function literalTextBlock(text: string): SlackRichTextBlock {
  return Object.freeze<SlackRichTextBlock>({
    type: "rich_text",
    elements: [
      { type: "rich_text_section", elements: [{ type: "text", text }] },
    ],
  });
}

export function markdown(text: string): SlackMarkdownText {
  return Object.freeze({ type: "mrkdwn", text });
}

export function section(text: string): SlackSectionBlock {
  return Object.freeze({ type: "section", text: markdown(text) });
}

/**
 * One section per 3,000 characters of already-escaped text, split at the
 * last line break or space inside the limit so a word is not cut and an
 * escape sequence is never split. A note can run to 4,000 characters, so a
 * long one arrives as two blocks rather than a refused message.
 */
export function sections(text: string): readonly SlackSectionBlock[] {
  const blocks: SlackSectionBlock[] = [];
  let rest = text;
  while ([...rest].length > maximumSectionCharacters) {
    const window = [...rest].slice(0, maximumSectionCharacters).join("");
    const breakAt = Math.max(window.lastIndexOf("\n"), window.lastIndexOf(" "));
    const cut = breakAt > 0 ? breakAt : window.length;
    blocks.push(section(rest.slice(0, cut)));
    rest = rest.slice(cut).replace(/^[ \n]/u, "");
  }
  blocks.push(section(rest));
  return blocks;
}

export function context(text: string): SlackContextBlock {
  return Object.freeze({ type: "context", elements: [markdown(text)] });
}

export function noteInput(
  blockId: string,
  actionId: string,
  label: string,
): SlackInputBlock {
  return Object.freeze({
    type: "input",
    block_id: blockId,
    optional: true,
    label: plainText(label),
    element: Object.freeze({
      type: "plain_text_input",
      action_id: actionId,
      multiline: true,
    }),
  });
}

export function checkboxInput(
  blockId: string,
  actionId: string,
  label: string,
  options: readonly SlackCheckboxOption[],
): SlackInputBlock {
  return Object.freeze({
    type: "input",
    block_id: blockId,
    optional: true,
    label: plainText(label),
    element: Object.freeze({
      type: "checkboxes",
      action_id: actionId,
      options,
    }),
  });
}

/**
 * Slack reads `&`, `<` and `>` as control characters in mrkdwn: an unescaped
 * `<` opens a link or a mention, so a name containing one would let a value
 * from a profile write a control sequence into the card.
 */
export function escapeMarkdown(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** `*bold*` around an escaped value, since the value may itself contain `*`. */
export function bold(value: string): string {
  return `*${escapeMarkdown(value)}*`;
}
