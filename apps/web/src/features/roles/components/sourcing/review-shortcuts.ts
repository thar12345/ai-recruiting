export type ReviewShortcut = "approve" | "reject" | "next" | "previous";

/** The lower-case letter of each shortcut. The hints in the catalog show the
 * same letters; a test holds the two together. */
export const reviewShortcutKeys: Readonly<Record<ReviewShortcut, string>> =
  Object.freeze({
    approve: "a",
    reject: "r",
    next: "j",
    previous: "k",
  });

const letterShortcuts: ReadonlyMap<string, ReviewShortcut> = new Map(
  Object.entries(reviewShortcutKeys).map(([shortcut, key]) => [
    key,
    shortcut as ReviewShortcut,
  ]),
);

/** Where typing is text or a widget owns its keys. */
const ownsKeysSelector = [
  "input",
  "textarea",
  "select",
  '[contenteditable]:not([contenteditable="false"])',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[role="textbox"]',
].join(", ");
const dialogSelector = '[role="dialog"], [role="alertdialog"]';

/** PRO-371. The Focus view's shortcut a key press means, or null when it means
 * none. `container` is the element carrying the handler; React delivers a key
 * pressed in a portal (the rejection dialog) to it as well, so a target the
 * container does not hold is refused, along with any text field, widget that
 * owns its keys or dialog. A modifier, a held key and a composition in
 * progress are not shortcuts. The arrow keys alias next and previous only on
 * a list item, the one place that takes them over from the page. */
export function reviewShortcut(
  event: Pick<
    KeyboardEvent,
    | "altKey"
    | "ctrlKey"
    | "defaultPrevented"
    | "isComposing"
    | "key"
    | "metaKey"
    | "repeat"
    | "shiftKey"
    | "target"
  >,
  container: Element,
): ReviewShortcut | null {
  const target = event.target;
  if (
    !(target instanceof Element) ||
    !container.contains(target) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.repeat ||
    event.isComposing ||
    event.defaultPrevented ||
    target.closest(dialogSelector) !== null ||
    target.closest(ownsKeysSelector) !== null
  ) {
    return null;
  }
  const onListItem = target.closest('[data-slot="review-candidate-item"]');
  if (onListItem !== null) {
    if (event.key === "ArrowDown") return "next";
    if (event.key === "ArrowUp") return "previous";
  }
  return letterShortcuts.get(event.key.toLowerCase()) ?? null;
}
