/**
 * Slack's read methods (`users.info`, `conversations.info`,
 * `chat.getPermalink`) refuse a JSON body; form encoding is what every method
 * accepts, with a nested value such as `blocks`, `view` or `metadata` carried
 * as its JSON text. A `null` or `undefined` value is left out rather than
 * sent as the string "null".
 */
export function encodeSlackForm(
  payload: Readonly<Record<string, unknown>>,
): string {
  const form = new URLSearchParams();
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined || value === null) continue;
    form.set(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  return form.toString();
}
