/**
 * True when a piece of text carries an email address, a phone number or a link
 * to a personal LinkedIn profile. It leans to refusing: a long run of digits is
 * treated as a phone number. Company Brain grounding and the Context Brain
 * store share this one rule, and `private.store_context_brain_version`
 * repeats the same three patterns.
 */
export function textContainsContactDetails(text: string): boolean {
  return (
    /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu.test(text) ||
    /(?:\+?\d[\d ().-]{7,}\d)/u.test(text) ||
    /https?:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/in\//iu.test(text)
  );
}
