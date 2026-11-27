import {
  outreachVariables,
  type OutreachVariable,
} from "../sample-data/outreach";

export type TemplateSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "variable"; readonly variable: OutreachVariable };

const tokenPattern = /(\{[A-Za-z]+\})/u;

function variableFor(token: string): OutreachVariable | null {
  const name = token.slice(1, -1);

  return outreachVariables.find((variable) => variable === name) ?? null;
}

/** Splits template text into plain text and its `{variable}` placeholders. */
export function parseSegments(text: string): readonly TemplateSegment[] {
  return text
    .split(tokenPattern)
    .filter((part) => part !== "")
    .map((part): TemplateSegment => {
      const variable = variableFor(part);

      return variable === null
        ? { kind: "text", text: part }
        : { kind: "variable", variable };
    });
}

/** Fills every known placeholder; an unknown `{token}` stays as written. */
export function fillTemplate(
  text: string,
  values: Readonly<Record<OutreachVariable, string>>,
): string {
  return parseSegments(text)
    .map((segment) =>
      segment.kind === "text" ? segment.text : values[segment.variable],
    )
    .join("");
}
