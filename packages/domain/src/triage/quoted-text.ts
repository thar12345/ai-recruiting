/**
 * The history a candidate's mail client appended to their reply.
 *
 * `screens.md` §D collapses it behind "Show quoted text", and the screen
 * collapses exactly what this returns. The quoted tail starts at the first
 * attribution line ("On … wrote:", which clients wrap across two lines when
 * the sender's address is long), or at the first run of `>` lines that carries
 * on to the end of the body. A `>` run with the candidate's own words after it
 * is an inline answer, not appended history, so it stays visible.
 *
 * Nothing is collapsed when the quote would leave no words of the candidate's
 * own on screen: a body that is only quotation is shown whole.
 */

export type TriageQuotedTextSplit = Readonly<{
  /** The appended history, or null when there is none to collapse. */
  quoted: string | null;
  visible: string;
}>;

const attributionPattern = /^On\s.+\swrote:$/u;
// Some providers flatten the mail client's quoted tail onto the reply line.
// Require its quote marker, dated sender attribution and another quote marker;
// an ordinary comparison or an inline answer must not disappear.
const flattenedAttributionPattern =
  /[ \t]+(?=>[ \t]+On[ \t][^\r\n<>]{0,300}\d[^\r\n<>]{0,100}<[^<>\s]+@[^<>\s]+>[ \t]+wrote:[ \t]*>)/u;

function isQuoteLine(line: string): boolean {
  return line.trimStart().startsWith(">");
}

function isBlank(line: string): boolean {
  return line.trim().length === 0;
}

/** The number of lines the attribution at `index` spans, or zero. */
function attributionLength(lines: readonly string[], index: number): number {
  const line = lines[index]?.trim() ?? "";
  if (attributionPattern.test(line)) return 1;
  const next = lines[index + 1]?.trim() ?? "";
  if (
    line.startsWith("On ") &&
    next.length > 0 &&
    attributionPattern.test(`${line} ${next}`)
  ) {
    return 2;
  }
  return 0;
}

function quotesToTheEnd(lines: readonly string[], index: number): boolean {
  return lines.slice(index).every((line) => isBlank(line) || isQuoteLine(line));
}

function quotedTailStart(lines: readonly string[]): number | null {
  for (let index = 0; index < lines.length; index += 1) {
    if (attributionLength(lines, index) > 0) return index;
    if (isQuoteLine(lines[index] ?? "") && quotesToTheEnd(lines, index)) {
      return index;
    }
  }
  return null;
}

export function splitTriageQuotedText(body: string): TriageQuotedTextSplit {
  const lines = body.split(/\r\n|\r|\n/u);
  const start = quotedTailStart(lines);
  const unsplit = Object.freeze({ quoted: null, visible: body });
  if (start === null) {
    const flattened =
      lines.length === 1 ? flattenedAttributionPattern.exec(body) : null;
    if (
      flattened === null ||
      body.slice(0, flattened.index).trim().length === 0
    )
      return unsplit;
    return Object.freeze({
      quoted: body.slice(flattened.index).trim(),
      visible: body.slice(0, flattened.index).trimEnd(),
    });
  }

  const visible = lines.slice(0, start).join("\n").trimEnd();
  if (visible.trim().length === 0) return unsplit;

  return Object.freeze({
    quoted: lines.slice(start).join("\n").trimEnd(),
    visible,
  });
}
