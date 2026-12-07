import {
  resolve as resolveCssColour,
  utils as cssColourUtils,
} from "@asamuzakjp/css-color";
import ts from "typescript";

export type ColourPolicySource = {
  path: string;
  source: string;
};

export type ColourRegistrySpecimen = {
  className: string;
  labelKey: string;
  tokens: readonly string[];
};

export type ColourPolicyIssue = {
  code: string;
  column: number;
  line: number;
  message: string;
  path: string;
};

export type ColourPolicyInput = {
  files: readonly ColourPolicySource[];
  registry: readonly ColourRegistrySpecimen[];
  registryPath?: string;
  requireFatalErrorFallback?: boolean;
};

type CssBlock = {
  depth: number;
  id: number;
  parentId: number | null;
  selector: string;
  selectorOffset: number;
};

type CssDeclaration = {
  blockId: number;
  property: string;
  propertyOffset: number;
  value: string;
  valueEnd: number;
  valueOffset: number;
};

type ParsedCss = {
  blocks: CssBlock[];
  declarations: CssDeclaration[];
};

type OffsetRange = {
  end: number;
  start: number;
};

const canonicalGlobalsPath = "src/app/globals.css";
const environmentAccentAttribute = "data-environment-accent";
const environmentAccentSelectorPattern =
  /^:root(\.dark)?\[data-environment-accent="([a-z]+)"\]$/;
const fatalErrorPath = "src/app/global-error.tsx";
const structuralColourValues = new Set([
  "currentcolor",
  "inherit",
  "initial",
  "none",
  "revert",
  "revert-layer",
  "transparent",
  "unset",
]);
const singleColourStructuralValues = new Set([
  "currentcolor",
  "inherit",
  "initial",
  "revert",
  "revert-layer",
  "transparent",
  "unset",
]);
const svgDirectPaintKeywords = new Set([
  ...structuralColourValues,
  "context-fill",
  "context-stroke",
]);
const svgUrlFallbackKeywords = new Set(["currentcolor", "none", "transparent"]);
const canvasColourProperties = new Set([
  "fillStyle",
  "shadowColor",
  "strokeStyle",
]);
const markupInjectionProperties = new Set(["innerHTML", "outerHTML"]);
const visualUtilityPrefixes =
  "(?:accent|bg|border(?:-(?:[trblxyse]|b[se]))?|caret|decoration|divide|drop-shadow|fill|from|inset-ring|inset-shadow|mask-(?:(?:[trblxy]|linear|radial|conic)-)?(?:from|via|to)|outline|placeholder|ring(?:-offset)?|scrollbar-(?:thumb|track)|shadow|stroke|text-shadow|text-stroke|text|to|via)";
const tailwindPaletteNames = [
  "amber",
  "black",
  "blue",
  "cyan",
  "emerald",
  "fuchsia",
  "gray",
  "green",
  "indigo",
  "lime",
  "neutral",
  "orange",
  "pink",
  "purple",
  "red",
  "rose",
  "sky",
  "slate",
  "stone",
  "teal",
  "violet",
  "white",
  "yellow",
  "zinc",
] as const;
const cssNamedColours = [
  "aliceblue",
  "antiquewhite",
  "aqua",
  "aquamarine",
  "azure",
  "beige",
  "bisque",
  "black",
  "blanchedalmond",
  "blue",
  "blueviolet",
  "brown",
  "burlywood",
  "cadetblue",
  "chartreuse",
  "chocolate",
  "coral",
  "cornflowerblue",
  "cornsilk",
  "crimson",
  "cyan",
  "darkblue",
  "darkcyan",
  "darkgoldenrod",
  "darkgray",
  "darkgreen",
  "darkgrey",
  "darkkhaki",
  "darkmagenta",
  "darkolivegreen",
  "darkorange",
  "darkorchid",
  "darkred",
  "darksalmon",
  "darkseagreen",
  "darkslateblue",
  "darkslategray",
  "darkslategrey",
  "darkturquoise",
  "darkviolet",
  "deeppink",
  "deepskyblue",
  "dimgray",
  "dimgrey",
  "dodgerblue",
  "firebrick",
  "floralwhite",
  "forestgreen",
  "fuchsia",
  "gainsboro",
  "ghostwhite",
  "gold",
  "goldenrod",
  "gray",
  "green",
  "greenyellow",
  "grey",
  "honeydew",
  "hotpink",
  "indianred",
  "indigo",
  "ivory",
  "khaki",
  "lavender",
  "lavenderblush",
  "lawngreen",
  "lemonchiffon",
  "lightblue",
  "lightcoral",
  "lightcyan",
  "lightgoldenrodyellow",
  "lightgray",
  "lightgreen",
  "lightgrey",
  "lightpink",
  "lightsalmon",
  "lightseagreen",
  "lightskyblue",
  "lightslategray",
  "lightslategrey",
  "lightsteelblue",
  "lightyellow",
  "lime",
  "limegreen",
  "linen",
  "magenta",
  "maroon",
  "mediumaquamarine",
  "mediumblue",
  "mediumorchid",
  "mediumpurple",
  "mediumseagreen",
  "mediumslateblue",
  "mediumspringgreen",
  "mediumturquoise",
  "mediumvioletred",
  "midnightblue",
  "mintcream",
  "mistyrose",
  "moccasin",
  "navajowhite",
  "navy",
  "oldlace",
  "olive",
  "olivedrab",
  "orange",
  "orangered",
  "orchid",
  "palegoldenrod",
  "palegreen",
  "paleturquoise",
  "palevioletred",
  "papayawhip",
  "peachpuff",
  "peru",
  "pink",
  "plum",
  "powderblue",
  "purple",
  "rebeccapurple",
  "red",
  "rosybrown",
  "royalblue",
  "saddlebrown",
  "salmon",
  "sandybrown",
  "seagreen",
  "seashell",
  "sienna",
  "silver",
  "skyblue",
  "slateblue",
  "slategray",
  "slategrey",
  "snow",
  "springgreen",
  "steelblue",
  "tan",
  "teal",
  "thistle",
  "tomato",
  "turquoise",
  "violet",
  "wheat",
  "white",
  "whitesmoke",
  "yellow",
  "yellowgreen",
] as const;
const cssSystemColours = [
  "AccentColor",
  "AccentColorText",
  "ActiveText",
  "ButtonBorder",
  "ButtonFace",
  "ButtonText",
  "Canvas",
  "CanvasText",
  "Field",
  "FieldText",
  "GrayText",
  "Highlight",
  "HighlightText",
  "LinkText",
  "Mark",
  "MarkText",
  "SelectedItem",
  "SelectedItemText",
  "VisitedText",
] as const;
const cssNamedColourPattern = new RegExp(
  "(?<![a-z0-9-])(?:" +
    [...cssNamedColours, ...cssSystemColours]
      .sort((left, right) => right.length - left.length)
      .join("|") +
    ")(?![a-z0-9-])",
  "gi",
);
const cssNamedColourValuePattern = new RegExp(
  "^(?:" +
    [...cssNamedColours, ...cssSystemColours]
      .sort((left, right) => right.length - left.length)
      .join("|") +
    ")$",
  "i",
);
const cssStandardNamedColourValuePattern = new RegExp(
  "^(?:" +
    [...cssNamedColours]
      .sort((left, right) => right.length - left.length)
      .join("|") +
    ")$",
  "i",
);
const rawColourFunctionPattern =
  /\b(?:color-mix|color-contrast|contrast-color|device-cmyk|light-dark|rgba?|hsla?|hwb|oklab|oklch|lab|lch|color)\s*\(/gi;
const rawHexPattern =
  /#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})(?![0-9a-f])/gi;
const fatalFallbacks = [
  {
    element: "body",
    property: "backgroundColor",
    value: "Canvas",
  },
  {
    element: "body",
    property: "color",
    value: "CanvasText",
  },
  {
    element: "button",
    property: "border",
    value: "1px solid ButtonBorder",
  },
  {
    element: "button",
    property: "backgroundColor",
    value: "ButtonFace",
  },
  {
    element: "button",
    property: "color",
    value: "ButtonText",
  },
] as const;
const svgColourAttributes = new Set([
  "color",
  "fill",
  "floodColor",
  "lightingColor",
  "solidColor",
  "stopColor",
  "stroke",
]);
const svgElementNames = new Set([
  "animate",
  "animateColor",
  "animateMotion",
  "animateTransform",
  "circle",
  "clipPath",
  "defs",
  "desc",
  "ellipse",
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feDistantLight",
  "feDropShadow",
  "feFlood",
  "feFuncA",
  "feFuncB",
  "feFuncG",
  "feFuncR",
  "feGaussianBlur",
  "feImage",
  "feMerge",
  "feMergeNode",
  "feMorphology",
  "feOffset",
  "fePointLight",
  "feSpecularLighting",
  "feSpotLight",
  "feTile",
  "feTurbulence",
  "filter",
  "foreignObject",
  "g",
  "image",
  "line",
  "linearGradient",
  "marker",
  "mask",
  "metadata",
  "mpath",
  "path",
  "pattern",
  "polygon",
  "polyline",
  "radialGradient",
  "rect",
  "set",
  "stop",
  "svg",
  "switch",
  "symbol",
  "text",
  "textPath",
  "tspan",
  "use",
  "view",
]);

function normalizePath(path: string) {
  return path.replaceAll("\\", "/").replace(/^\.\/+/, "");
}

function isRuntimePolicyPath(path: string) {
  const normalized = normalizePath(path);

  return (
    !/(?:^|\/)src\/test\//.test(normalized) &&
    !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(normalized)
  );
}

function getPosition(source: string, offset: number) {
  let line = 1;
  let column = 1;

  for (let index = 0; index < Math.min(offset, source.length); index += 1) {
    if (source[index] === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }

  return { column, line };
}

function createIssue(
  path: string,
  source: string,
  offset: number,
  code: string,
  message: string,
): ColourPolicyIssue {
  return {
    code,
    ...getPosition(source, offset),
    message,
    path,
  };
}

function trimRange(source: string, start: number, end: number) {
  while (start < end && /\s/.test(source[start] ?? "")) {
    start += 1;
  }

  while (end > start && /\s/.test(source[end - 1] ?? "")) {
    end -= 1;
  }

  return { end, start };
}

function maskCss(source: string, { strings }: { strings: boolean }): string {
  const characters = [...source];
  let quote: "'" | '"' | null = null;
  let escaped = false;
  let inComment = false;

  for (let index = 0; index < characters.length; index += 1) {
    const character = characters[index] ?? "";
    const next = characters[index + 1] ?? "";

    if (inComment) {
      if (character === "*" && next === "/") {
        characters[index] = " ";
        characters[index + 1] = " ";
        index += 1;
        inComment = false;
      } else if (character !== "\n") {
        characters[index] = " ";
      }
      continue;
    }

    if (quote) {
      if (strings && character !== "\n") {
        characters[index] = " ";
      }

      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }

    if (character === "/" && next === "*") {
      characters[index] = " ";
      characters[index + 1] = " ";
      index += 1;
      inComment = true;
      continue;
    }

    if (character === "'" || character === '"') {
      quote = character;
      if (strings) characters[index] = " ";
    }
  }

  return characters.join("");
}

function maskCssUrls(source: string) {
  const characters = [...source];

  for (const match of source.matchAll(/\burl\s*\(/gi)) {
    const start = match.index;
    const closingParenthesis = source.indexOf(")", start + match[0].length);
    const end =
      closingParenthesis === -1 ? source.length : closingParenthesis + 1;

    for (let index = start; index < end; index += 1) {
      if (characters[index] !== "\n") characters[index] = " ";
    }
  }

  return characters.join("");
}

function maskXmlNonMarkup(source: string) {
  return source.replace(
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE(?:[^\[>"']|"[^"]*"|'[^']*')*(?:\[[\s\S]*?\]\s*)?>/gi,
    (region) => region.replace(/[^\n]/g, " "),
  );
}

function findTopLevelColon(source: string, start: number, end: number) {
  let quote: "'" | '"' | null = null;
  let escaped = false;
  let parentheses = 0;

  for (let index = start; index < end; index += 1) {
    const character = source[index] ?? "";

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }

    if (character === "'" || character === '"') {
      quote = character;
    } else if (character === "(") {
      parentheses += 1;
    } else if (character === ")") {
      parentheses = Math.max(0, parentheses - 1);
    } else if (character === ":" && parentheses === 0) {
      return index;
    }
  }

  return -1;
}

function parseCss(source: string): ParsedCss {
  const masked = maskCss(source, { strings: false });
  const blocks: CssBlock[] = [];
  const declarations: CssDeclaration[] = [];
  const stack: Array<{
    blockId: number | null;
    statementStart: number;
  }> = [{ blockId: null, statementStart: 0 }];
  let quote: "'" | '"' | null = null;
  let escaped = false;
  let parentheses = 0;

  function parseStatement(
    blockId: number | null,
    statementStart: number,
    statementEnd: number,
  ) {
    if (blockId === null) return;

    const range = trimRange(masked, statementStart, statementEnd);
    if (range.start >= range.end || masked[range.start] === "@") return;

    const colon = findTopLevelColon(masked, range.start, range.end);
    if (colon === -1) return;

    const propertyRange = trimRange(masked, range.start, colon);
    const valueRange = trimRange(masked, colon + 1, range.end);
    const property = source.slice(propertyRange.start, propertyRange.end);

    if (!property) return;

    declarations.push({
      blockId,
      property,
      propertyOffset: propertyRange.start,
      value: source.slice(valueRange.start, valueRange.end),
      valueEnd: valueRange.end,
      valueOffset: valueRange.start,
    });
  }

  for (let index = 0; index < masked.length; index += 1) {
    const character = masked[index] ?? "";

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }

    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }

    if (character === "(") {
      parentheses += 1;
      continue;
    }

    if (character === ")") {
      parentheses = Math.max(0, parentheses - 1);
      continue;
    }

    if (parentheses > 0) continue;

    const frame = stack.at(-1);
    if (!frame) continue;

    if (character === "{") {
      const selectorRange = trimRange(masked, frame.statementStart, index);
      const id = blocks.length;
      blocks.push({
        depth: stack.length - 1,
        id,
        parentId: frame.blockId,
        selector: source.slice(selectorRange.start, selectorRange.end),
        selectorOffset: selectorRange.start,
      });
      stack.push({ blockId: id, statementStart: index + 1 });
    } else if (character === ";") {
      parseStatement(frame.blockId, frame.statementStart, index);
      frame.statementStart = index + 1;
    } else if (character === "}") {
      parseStatement(frame.blockId, frame.statementStart, index);
      stack.pop();
      const parent = stack.at(-1);
      if (parent) parent.statementStart = index + 1;
    }
  }

  return { blocks, declarations };
}

function findRawColourOccurrences(
  source: string,
  { named }: { named: boolean },
) {
  const occurrences: Array<{ index: number; value: string }> = [];
  const patterns = [
    new RegExp(rawHexPattern.source, rawHexPattern.flags),
    new RegExp(rawColourFunctionPattern.source, rawColourFunctionPattern.flags),
  ];

  if (named) {
    patterns.push(
      new RegExp(cssNamedColourPattern.source, cssNamedColourPattern.flags),
    );
  }

  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      occurrences.push({
        index: match.index,
        value: match[0],
      });
    }
  }

  return occurrences.sort(
    (left, right) =>
      left.index - right.index || left.value.localeCompare(right.value),
  );
}

function isOffsetAllowed(offset: number, ranges: readonly OffsetRange[]) {
  return ranges.some(({ end, start }) => offset >= start && offset < end);
}

function normalizeSelector(selector: string) {
  return selector.replace(/\s+/g, " ").trim();
}

function getBlock(parsed: ParsedCss, declaration: CssDeclaration): CssBlock {
  const block = parsed.blocks[declaration.blockId];
  if (!block) {
    throw new Error("CSS declaration references a missing block");
  }

  return block;
}

function addSetParityIssues({
  actual,
  actualLabel,
  expected,
  issues,
  path,
  source,
}: {
  actual: ReadonlySet<string>;
  actualLabel: string;
  expected: ReadonlySet<string>;
  issues: ColourPolicyIssue[];
  path: string;
  source: string;
}) {
  for (const token of [...expected].sort()) {
    if (!actual.has(token)) {
      issues.push(
        createIssue(
          path,
          source,
          0,
          "colour-token-missing",
          actualLabel + " is missing " + token + ".",
        ),
      );
    }
  }

  for (const token of [...actual].sort()) {
    if (!expected.has(token)) {
      issues.push(
        createIssue(
          path,
          source,
          0,
          "colour-token-extra",
          actualLabel + " contains unmapped token " + token + ".",
        ),
      );
    }
  }
}

function normalizeCssPropertyName(name: string) {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

function isVisualPropertyName(name: string) {
  const normalized = normalizeCssPropertyName(name);

  return (
    /^(?:WebkitBackdropFilter|WebkitMask|WebkitMaskImage|WebkitTapHighlightColor|WebkitTextFillColor|WebkitTextStroke|WebkitTextStrokeColor|accentColor|backdropFilter|background|backgroundColor|backgroundImage|borderImage|borderImageSource|boxShadow|caret|caretColor|color|columnRule|columnRuleColor|fill|filter|floodColor|lightingColor|mask|maskBorder|maskBorderSource|maskImage|outline|outlineColor|scrollbarColor|solidColor|stopColor|stroke|textDecoration|textDecorationColor|textEmphasis|textEmphasisColor|textFillColor|textShadow|textStroke|textStrokeColor)$/.test(
      normalized,
    ) ||
    /^(?:border|borderBlock|borderBlockEnd|borderBlockStart|borderBottom|borderInline|borderInlineEnd|borderInlineStart|borderLeft|borderRight|borderTop)$/.test(
      normalized,
    ) ||
    /^border(?:Block|BlockEnd|BlockStart|Bottom|Inline|InlineEnd|InlineStart|Left|Right|Top)?Color$/.test(
      normalized,
    )
  );
}

function isVisualConfigPropertyName(name: string) {
  const normalized = normalizeCssPropertyName(name);

  return (
    /^(?:WebkitTapHighlightColor|WebkitTextFillColor|WebkitTextStrokeColor|accentColor|backgroundColor|caretColor|color|columnRuleColor|fill|floodColor|lightingColor|outlineColor|scrollbarColor|solidColor|stopColor|stroke|textDecorationColor|textEmphasisColor|textFillColor|textStrokeColor)$/.test(
      normalized,
    ) ||
    /^border(?:Block|BlockEnd|BlockStart|Bottom|Inline|InlineEnd|InlineStart|Left|Right|Top)?Color$/.test(
      normalized,
    )
  );
}

function isColourOnlyPropertyName(name: string) {
  const normalized = normalizeCssPropertyName(name);

  return (
    /^(?:WebkitTapHighlightColor|WebkitTextFillColor|WebkitTextStrokeColor|accentColor|backgroundColor|caretColor|color|columnRuleColor|fill|floodColor|lightingColor|outlineColor|scrollbarColor|solidColor|stopColor|stroke|textDecorationColor|textEmphasisColor|textFillColor|textStrokeColor)$/.test(
      normalized,
    ) ||
    /^border(?:Block|BlockEnd|BlockStart|Bottom|Inline|InlineEnd|InlineStart|Left|Right|Top)?Color$/.test(
      normalized,
    )
  );
}

function isColourBearingShorthandPropertyName(name: string) {
  const normalized = normalizeCssPropertyName(name);

  return /^(?:WebkitMask|WebkitTextStroke|background|border|borderBlock|borderBlockEnd|borderBlockStart|borderBottom|borderImage|borderInline|borderInlineEnd|borderInlineStart|borderLeft|borderRight|borderTop|boxShadow|caret|columnRule|mask|maskBorder|outline|textDecoration|textEmphasis|textShadow|textStroke)$/.test(
    normalized,
  );
}

function isColourComposition(value: string) {
  return /\b(?:conic-gradient|drop-shadow|linear-gradient|radial-gradient|repeating-conic-gradient|repeating-linear-gradient|repeating-radial-gradient)\s*\(/i.test(
    value,
  );
}

function requiresMappedColourReferences(name: string) {
  return isColourOnlyPropertyName(name);
}

function requiresSemanticArbitraryReference(name: string) {
  const normalizedName = normalizeCssPropertyName(name);

  return (
    requiresMappedColourReferences(name) ||
    isColourBearingShorthandPropertyName(normalizedName)
  );
}

function isAllowedAutomaticColourValue(name: string, value: string) {
  const normalizedName = normalizeCssPropertyName(name);
  const normalizedValue = value.trim().toLowerCase();

  return (
    normalizedValue === "auto" &&
    /^(?:accentColor|caretColor|outlineColor|scrollbarColor)$/.test(
      normalizedName,
    )
  );
}

function isAllowedAutomaticColourSyntax(
  name: string,
  value: string,
  mappedTokens: ReadonlySet<string>,
) {
  if (isAllowedAutomaticColourValue(name, value)) return true;
  if (normalizeCssPropertyName(name) !== "caretColor") return false;

  const components = cssColourUtils.splitValue(value.trim());
  return Boolean(
    components.length === 2 &&
    components[1]?.toLowerCase() === "auto" &&
    components[0] &&
    isSemanticSingleColourValue(components[0], mappedTokens),
  );
}

function isSemanticSingleColourValue(
  value: string,
  mappedTokens: ReadonlySet<string>,
) {
  const normalized = value.trim().toLowerCase();

  return (
    singleColourStructuralValues.has(normalized) ||
    isExactSemanticVar(value, mappedTokens)
  );
}

function isAllowedColourOnlySyntax(
  name: string,
  value: string,
  mappedTokens: ReadonlySet<string>,
) {
  if (isAllowedAutomaticColourSyntax(name, value, mappedTokens)) return true;

  const normalizedName = normalizeCssPropertyName(name);
  const components = cssColourUtils.splitValue(value.trim());
  if (components.length === 0) return false;

  if (normalizedName === "scrollbarColor") {
    return (
      components.length === 2 &&
      components.every((component) =>
        isSemanticSingleColourValue(component, mappedTokens),
      )
    );
  }

  const maximumComponents =
    normalizedName === "borderColor"
      ? 4
      : /^(?:borderBlockColor|borderInlineColor)$/.test(normalizedName)
        ? 2
        : 1;

  if (components.length > maximumComponents) return false;
  if (components.length === 1) {
    const normalized = components[0]?.trim().toLowerCase() ?? "";
    return (
      structuralColourValues.has(normalized) ||
      isExactSemanticVar(components[0] ?? "", mappedTokens)
    );
  }

  return components.every((component) =>
    isSemanticSingleColourValue(component, mappedTokens),
  );
}

function isAllowedVisualValue(
  name: string,
  value: string,
  mappedTokens: ReadonlySet<string>,
) {
  if (isColourOnlyPropertyName(name)) {
    return isAllowedColourOnlySyntax(name, value, mappedTokens);
  }

  return (
    isStructuralVisualValue(value) ||
    isAllowedAutomaticColourSyntax(name, value, mappedTokens)
  );
}

type VisualValueProblem = "dynamic" | "invalid" | "unmapped";

function getExactVarReference(value: string) {
  return /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(value.trim())?.[1];
}

function getCustomPropertyValues(parsed: ParsedCss) {
  const values = new Map<string, string[]>();

  for (const declaration of parsed.declarations) {
    if (!declaration.property.startsWith("--")) continue;
    const value = declaration.value.trim();
    const definitions = values.get(declaration.property) ?? [];
    if (!definitions.includes(value)) definitions.push(value);
    values.set(declaration.property, definitions);
  }

  return values;
}

function mergeCustomPropertyValues(
  maps: readonly ReadonlyMap<string, readonly string[]>[],
) {
  const merged = new Map<string, string[]>();

  for (const values of maps) {
    for (const [property, definitions] of values) {
      const collected = merged.get(property) ?? [];
      for (const definition of definitions) {
        if (!collected.includes(definition)) collected.push(definition);
      }
      merged.set(property, collected);
    }
  }

  return merged;
}

function resolveCustomPropertyValues(
  value: string,
  customProperties: ReadonlyMap<string, readonly string[]>,
  visited = new Set<string>(),
): string[] | undefined {
  const token = getExactVarReference(value);
  if (!token) return [value.trim()];
  if (visited.has(token)) return undefined;

  const definitions = customProperties.get(token);
  if (definitions === undefined) return undefined;
  const nextVisited = new Set(visited);
  nextVisited.add(token);

  const resolved: string[] = [];
  for (const definition of definitions) {
    const branch = resolveCustomPropertyValues(
      definition,
      customProperties,
      nextVisited,
    );
    if (branch === undefined) return undefined;
    resolved.push(...branch);
  }
  return resolved.length > 0 ? resolved : undefined;
}

function isKnownNonColourValue(
  value: string,
  customProperties: ReadonlyMap<string, readonly string[]>,
) {
  const resolvedValues = resolveCustomPropertyValues(value, customProperties);
  return Boolean(
    resolvedValues?.length &&
    resolvedValues.every((resolved) => {
      const normalized = maskCss(resolved, { strings: false }).trim();
      return (
        /^(?:[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|[a-z]+)?|0)$/i.test(normalized) ||
        /^(?:calc|clamp|max|min|mod|rem|round)\s*\(/i.test(normalized) ||
        /^url\s*\(/i.test(normalized) ||
        /^(?:auto|medium|none|thick|thin)$/i.test(normalized) ||
        /^__policy_dynamic__(?:%|[a-z]+)$/i.test(normalized)
      );
    }),
  );
}

function splitTopLevelCommas(value: string) {
  const parts: string[] = [];
  let depth = 0;
  let escaped = false;
  let quote: "'" | '"' | null = null;
  let start = 0;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index] ?? "";

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }

    if (character === "'" || character === '"') {
      quote = character;
    } else if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth = Math.max(0, depth - 1);
    } else if (character === "," && depth === 0) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }

  parts.push(value.slice(start).trim());
  return parts;
}

function getFunctionBodies(value: string, functionPattern: RegExp) {
  const bodies: Array<{ name: string; value: string }> = [];
  const pattern = new RegExp(functionPattern.source, functionPattern.flags);

  for (const match of value.matchAll(pattern)) {
    const name = match[1] ?? "";
    const openingParenthesis = value.indexOf("(", match.index);
    const closingParenthesis = findMatchingParenthesis(
      value,
      openingParenthesis,
    );
    if (openingParenthesis === -1 || closingParenthesis === -1) continue;

    bodies.push({
      name,
      value: value.slice(openingParenthesis + 1, closingParenthesis),
    });
  }

  return bodies;
}

function isGradientConfiguration(
  value: string,
  customProperties: ReadonlyMap<string, readonly string[]>,
) {
  const resolvedValues = resolveCustomPropertyValues(
    value,
    customProperties,
  ) ?? [value];

  return resolvedValues.every((resolved) => {
    const normalized = resolved.trim();
    return (
      isKnownNonColourValue(normalized, new Map()) ||
      /^(?:at|circle|closest-|ellipse|farthest-|from|in|to)\b/i.test(
        normalized,
      ) ||
      /^__policy_dynamic__(?:deg|grad|rad|turn)$/i.test(normalized)
    );
  });
}

type CustomPropertyMap = ReadonlyMap<string, readonly string[]>;

function firstVisualProblem(
  problems: readonly (VisualValueProblem | undefined)[],
) {
  return problems.find(
    (problem): problem is VisualValueProblem => problem !== undefined,
  );
}

function auditGradientColourSlots(
  value: string,
  mappedTokens: ReadonlySet<string>,
  customProperties: CustomPropertyMap,
): VisualValueProblem | undefined {
  const gradients = getFunctionBodies(
    value,
    /\b((?:repeating-)?(?:conic|linear|radial)-gradient)\s*\(/gi,
  );

  for (const gradient of gradients) {
    const components = splitTopLevelCommas(gradient.value);
    if (
      components.length > 2 &&
      isGradientConfiguration(components[0]!, customProperties)
    ) {
      components.shift();
    }

    for (const [index, component] of components.entries()) {
      if (
        index > 0 &&
        index < components.length - 1 &&
        isKnownNonColourValue(component, customProperties)
      ) {
        continue;
      }

      const firstToken = cssColourUtils.splitValue(component)[0] ?? "";
      if (firstToken.includes("__policy_dynamic__")) return "dynamic";

      const references = getVarReferences(firstToken);
      if (references.some((token) => !mappedTokens.has(token))) {
        return "unmapped";
      }
    }
  }

  return undefined;
}

function auditShadowColourSlots(
  value: string,
  mappedTokens: ReadonlySet<string>,
  customProperties: CustomPropertyMap,
): VisualValueProblem | undefined {
  const shadowValues = splitTopLevelCommas(value).flatMap((shadow) => {
    const functions = getFunctionBodies(shadow, /\b(drop-shadow)\s*\(/gi);
    return functions.length > 0
      ? functions.map((entry) => entry.value)
      : [shadow];
  });

  for (const shadow of shadowValues) {
    const references = getVarReferences(shadow);
    const hasSemanticColour =
      references.some((token) => mappedTokens.has(token)) ||
      isStructuralVisualValue(shadow);

    for (const token of references) {
      if (
        mappedTokens.has(token) ||
        hasSemanticColour ||
        isKnownNonColourValue("var(" + token + ")", customProperties)
      ) {
        continue;
      }
      return "unmapped";
    }

    if (shadow.includes("__policy_dynamic__") && !hasSemanticColour) {
      return "dynamic";
    }
  }

  return undefined;
}

function auditSemanticVisualValue(
  name: string,
  value: string,
  mappedTokens: ReadonlySet<string>,
  customProperties: CustomPropertyMap = new Map(),
  visited = new Set<string>(),
): VisualValueProblem | undefined {
  const normalizedName = normalizeCssPropertyName(name);
  const normalizedValue = maskCss(value, { strings: false }).trim();
  const exactReference = getExactVarReference(normalizedValue);

  if (maskCssUrls(normalizedValue).includes("\\")) return "invalid";

  if (exactReference && !mappedTokens.has(exactReference)) {
    if (!visited.has(exactReference)) {
      const definitions = customProperties.get(exactReference);
      if (definitions !== undefined) {
        const nextVisited = new Set(visited);
        nextVisited.add(exactReference);
        return firstVisualProblem(
          definitions.map((definition) =>
            auditSemanticVisualValue(
              name,
              definition,
              mappedTokens,
              customProperties,
              nextVisited,
            ),
          ),
        );
      }
    }

    if (
      /^(?:WebkitBackdropFilter|WebkitMaskImage|backdropFilter|backgroundImage|borderImageSource|filter|maskBorderSource|maskImage)$/.test(
        normalizedName,
      )
    ) {
      return undefined;
    }
  }

  const references = getVarReferences(normalizedValue);
  if (
    isColourOnlyPropertyName(name) &&
    references.some((token) => !mappedTokens.has(token))
  ) {
    return "unmapped";
  }

  if (
    /\bauto\b/i.test(normalizedValue) &&
    !isAllowedAutomaticColourSyntax(name, normalizedValue, mappedTokens)
  ) {
    return "invalid";
  }

  if (
    isColourOnlyPropertyName(name) &&
    !isAllowedColourOnlySyntax(name, normalizedValue, mappedTokens)
  ) {
    return normalizedValue.includes("__policy_dynamic__")
      ? "dynamic"
      : "invalid";
  }

  const gradientProblem = auditGradientColourSlots(
    normalizedValue,
    mappedTokens,
    customProperties,
  );
  if (gradientProblem) return gradientProblem;

  if (
    /^(?:boxShadow|textShadow)$/.test(normalizedName) ||
    /\bdrop-shadow\s*\(/i.test(normalizedValue)
  ) {
    const shadowProblem = auditShadowColourSlots(
      normalizedValue,
      mappedTokens,
      customProperties,
    );
    if (shadowProblem) return shadowProblem;
  }

  if (isColourOnlyPropertyName(name)) {
    if (normalizedValue.includes("__policy_dynamic__")) return "dynamic";
    return undefined;
  }

  if (isColourBearingShorthandPropertyName(name)) {
    const hasSemanticColour =
      references.some((token) => mappedTokens.has(token)) ||
      isStructuralVisualValue(normalizedValue);
    for (const token of references) {
      if (
        mappedTokens.has(token) ||
        hasSemanticColour ||
        isKnownNonColourValue("var(" + token + ")", customProperties)
      ) {
        continue;
      }
      return "unmapped";
    }

    if (normalizedValue.includes("__policy_dynamic__") && !hasSemanticColour) {
      return "dynamic";
    }
  }

  return undefined;
}

function getVarReferences(value: string) {
  const auditableValue = maskCss(value, { strings: true });

  return [...auditableValue.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map(
    (match) => match[1] ?? "",
  );
}

function isExactSemanticVar(value: string, mappedTokens: ReadonlySet<string>) {
  const match = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(value.trim());

  return Boolean(match?.[1] && mappedTokens.has(match[1]));
}

function isStructuralVisualValue(value: string) {
  const normalized = value.trim().toLowerCase();

  return (
    structuralColourValues.has(normalized) ||
    /(?:^|[\s,(])(?:currentcolor|transparent)(?=$|[\s,)])/.test(normalized)
  );
}

function findMatchingParenthesis(value: string, openingParenthesis: number) {
  let depth = 0;
  let escaped = false;
  let quote: "'" | '"' | null = null;

  for (let index = openingParenthesis; index < value.length; index += 1) {
    const character = value[index] ?? "";

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }

    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }

    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
      if (depth === 0) return index;
      if (depth < 0) return -1;
    }
  }

  return -1;
}

function findTopLevelComma(value: string) {
  let depth = 0;
  let escaped = false;
  let quote: "'" | '"' | null = null;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index] ?? "";

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }

    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }

    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
      if (depth < 0) return -1;
    } else if (character === "," && depth === 0) {
      return index;
    }
  }

  return -1;
}

function replaceMappedVarsWithColour(
  value: string,
  mappedTokens: ReadonlySet<string>,
): string | undefined {
  let result = "";
  let cursor = 0;

  for (let index = 0; index < value.length; index += 1) {
    if (
      value.slice(index, index + 4).toLowerCase() !== "var(" ||
      (index > 0 && /[a-z0-9_-]/i.test(value[index - 1] ?? ""))
    ) {
      continue;
    }

    const openingParenthesis = index + 3;
    const closingParenthesis = findMatchingParenthesis(
      value,
      openingParenthesis,
    );
    if (closingParenthesis === -1) return undefined;

    const contents = value.slice(openingParenthesis + 1, closingParenthesis);
    const comma = findTopLevelComma(contents);
    const token = contents.slice(0, comma === -1 ? undefined : comma).trim();
    if (!/^--[a-z0-9-]+$/.test(token) || !mappedTokens.has(token)) {
      return undefined;
    }

    if (comma !== -1) {
      const fallback = contents.slice(comma + 1).trim();
      if (!fallback || !isSingleColourValue(fallback, mappedTokens)) {
        return undefined;
      }
    }

    result += value.slice(cursor, index) + "rgb(0 0 0)";
    cursor = closingParenthesis + 1;
    index = closingParenthesis;
  }

  return result + value.slice(cursor);
}

function isSingleColourValue(value: string, mappedTokens: ReadonlySet<string>) {
  const normalized = maskCss(value, { strings: false }).trim();
  const lowerValue = normalized.toLowerCase();

  if (
    singleColourStructuralValues.has(lowerValue) ||
    cssNamedColourValuePattern.test(normalized) ||
    /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(normalized)
  ) {
    return true;
  }

  const resolvedValue = replaceMappedVarsWithColour(normalized, mappedTokens);
  return Boolean(
    resolvedValue !== undefined &&
    resolveCssColour(resolvedValue, { format: "specifiedValue" }),
  );
}

function getCyclicColourTokens(
  dependencies: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const cyclicTokens = new Set<string>();
  const stack: string[] = [];
  const states = new Map<string, "active" | "complete">();

  function visit(token: string) {
    const state = states.get(token);
    if (state === "complete") return;
    if (state === "active") {
      const cycleStart = stack.indexOf(token);
      for (const cyclicToken of stack.slice(cycleStart)) {
        cyclicTokens.add(cyclicToken);
      }
      return;
    }

    states.set(token, "active");
    stack.push(token);

    for (const dependency of dependencies.get(token) ?? []) {
      if (dependencies.has(dependency)) visit(dependency);
    }

    stack.pop();
    states.set(token, "complete");
  }

  for (const token of dependencies.keys()) visit(token);
  return cyclicTokens;
}

function isSvgPaintValue(value: string, mappedTokens: ReadonlySet<string>) {
  const normalized = value.trim();
  const localPaint =
    /^url\(\s*(?:(["'])(#[^\s"'()]+)\1|(#[^\s"'()]+))\s*\)(?:\s+(.+))?$/i.exec(
      normalized,
    );

  return (
    svgDirectPaintKeywords.has(normalized.toLowerCase()) ||
    Boolean(
      localPaint &&
      (!localPaint[4] ||
        svgUrlFallbackKeywords.has(localPaint[4].toLowerCase()) ||
        isExactSemanticVar(localPaint[4], mappedTokens)),
    ) ||
    isExactSemanticVar(normalized, mappedTokens)
  );
}

function auditStaticClassText(
  path: string,
  source: string,
  text: string,
  offset: number,
  issues: ColourPolicyIssue[],
) {
  const palettePattern = new RegExp(
    "(?:^|[\\s:!])" +
      visualUtilityPrefixes +
      "-(?:" +
      tailwindPaletteNames.join("|") +
      ")(?:-[0-9]{1,3})?(?:\\/(?:[0-9]+(?:\\.[0-9]+)?|\\[[^\\]\\n]+\\]|\\(--[a-z0-9-]+\\)))?(?=$|[\\s!])",
    "gi",
  );

  for (const match of text.matchAll(palettePattern)) {
    issues.push(
      createIssue(
        path,
        source,
        offset + match.index,
        "tailwind-palette-colour",
        "Tailwind palette colours are forbidden; use a colour-book token.",
      ),
    );
  }

  const customPropertyShorthandPattern = new RegExp(
    "(?:^|[\\s:!])" +
      visualUtilityPrefixes +
      "-\\((?:([a-z-]+):)?--[a-z0-9-]+\\)",
    "gi",
  );

  for (const match of text.matchAll(customPropertyShorthandPattern)) {
    const dataType = match[1]?.toLowerCase();
    if (dataType && dataType !== "color") continue;

    issues.push(
      createIssue(
        path,
        source,
        offset + match.index,
        "tailwind-arbitrary-colour",
        "Tailwind custom-property colour shorthand is forbidden; use a semantic utility.",
      ),
    );
  }

  for (const match of text.matchAll(/\[[^\]\n]+\]/g)) {
    const value = match[0].slice(1, -1);
    const before = text.slice(0, match.index);
    const tokenStart = Math.max(
      before.lastIndexOf(" "),
      before.lastIndexOf("\n"),
      before.lastIndexOf("\t"),
    );
    const tokenPrefix = before.slice(tokenStart + 1);
    const isVisualUtility = new RegExp(
      "(?:^|[:!])" + visualUtilityPrefixes + "-$",
      "i",
    ).test(tokenPrefix);
    const propertySeparator = value.indexOf(":");
    const property =
      propertySeparator === -1
        ? undefined
        : value.slice(0, propertySeparator).trim();
    const isVisualProperty = Boolean(
      property && isVisualPropertyName(property),
    );
    const isCustomPropertyDeclaration = Boolean(
      property && property.startsWith("--"),
    );
    const isColourOnlyProperty = Boolean(
      property && isColourOnlyPropertyName(property),
    );
    const requiresMappedReference = Boolean(
      property && requiresSemanticArbitraryReference(property),
    );
    const hasExplicitNonColourType = Boolean(
      isVisualUtility &&
      property &&
      property.toLowerCase() !== "color" &&
      !isVisualPropertyName(property),
    );
    const containsRawColour =
      findRawColourOccurrences(maskCssUrls(value), { named: true }).length > 0;
    const containsCustomProperty =
      /var\(\s*--[a-z0-9-]+|(?:^|[^a-z0-9-])--[a-z0-9-]+/i.test(value);
    const containsStructuralColour = isStructuralVisualValue(
      value.replaceAll("_", " "),
    );
    const containsThemeColour = /\btheme\(\s*(?:colors?\b|--color-)/i.test(
      value,
    );
    const containsColourComposition = isColourComposition(value);
    const containsCssEscape = value.includes("\\");
    const containsForbiddenColour =
      containsRawColour ||
      containsCustomProperty ||
      containsStructuralColour ||
      containsThemeColour;

    if (
      (isVisualProperty &&
        (isColourOnlyProperty ||
          (requiresMappedReference && containsCustomProperty) ||
          containsRawColour ||
          containsCssEscape ||
          (containsCustomProperty && containsColourComposition))) ||
      (isCustomPropertyDeclaration &&
        (containsRawColour ||
          containsCssEscape ||
          containsStructuralColour ||
          containsThemeColour ||
          containsColourComposition)) ||
      (Boolean(property) &&
        containsColourComposition &&
        containsForbiddenColour) ||
      (isVisualUtility &&
        ((containsColourComposition && containsForbiddenColour) ||
          containsCssEscape ||
          (!hasExplicitNonColourType && containsForbiddenColour)))
    ) {
      issues.push(
        createIssue(
          path,
          source,
          offset + match.index,
          "tailwind-arbitrary-colour",
          "Arbitrary colour utilities are forbidden; use a semantic utility.",
        ),
      );
    }
  }
}

function hasDynamicVisualPrefix(value: string) {
  return new RegExp(
    "(?:^|[\\s:!])" + visualUtilityPrefixes + "-(?:\\((?:[a-z-]+:)?--)?$",
    "i",
  ).test(value);
}

function hasDynamicArbitraryVisualValue(value: string) {
  if (
    new RegExp(
      "(?:^|[\\s:!])" + visualUtilityPrefixes + "-\\[[^\\]]*$",
      "i",
    ).test(value)
  ) {
    return true;
  }

  const property = /(?:^|[\s:!])\[([a-z-]+):[^\]]*$/i.exec(value)?.[1];
  return Boolean(property && isVisualPropertyName(property));
}

function hasDynamicVisualClassPrefix(value: string) {
  return hasDynamicVisualPrefix(value) || hasDynamicArbitraryVisualValue(value);
}

function getRegistryClassTokens(
  className: string,
  mappedTokens: ReadonlySet<string>,
) {
  const tokens = new Set<string>();
  const utilityPattern = new RegExp(
    "^" + visualUtilityPrefixes + "-([^[(]+)$",
    "i",
  );

  for (const rawClass of className.split(/\s+/)) {
    const classWithoutVariant = rawClass.slice(rawClass.lastIndexOf(":") + 1);
    const normalizedClass = classWithoutVariant
      .replace(/^!/, "")
      .replace(/!$/, "");
    const classWithoutOpacity = normalizedClass.split("/", 1)[0] ?? "";
    const tokenName = utilityPattern.exec(classWithoutOpacity)?.[1];
    const token = tokenName ? "--" + tokenName : undefined;

    if (token && mappedTokens.has(token)) tokens.add(token);
  }

  return tokens;
}

function getPropertyName(
  name: ts.PropertyName | ts.BindingName,
): string | undefined {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name)
  ) {
    return name.text;
  }

  if (
    ts.isComputedPropertyName(name) &&
    (ts.isStringLiteral(name.expression) ||
      ts.isNoSubstitutionTemplateLiteral(name.expression))
  ) {
    return name.expression.text;
  }

  return undefined;
}

function getStaticExpressionText(
  expression: ts.Expression,
): string | undefined {
  expression = unwrapExpression(expression);

  if (
    ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
  ) {
    return expression.text;
  }

  if (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.PlusToken
  ) {
    const left = getStaticExpressionText(expression.left);
    const right = getStaticExpressionText(expression.right);

    if (left !== undefined && right !== undefined) return left + right;
  }

  return undefined;
}

function getDiscoverableClassText(expression: ts.Expression) {
  expression = unwrapExpression(expression);

  return ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
    ? expression.text
    : undefined;
}

/**
 * Names that are, everywhere in the file, only `const` bindings initialised by
 * calling `useRouter` imported from `next/navigation`. A name bound any other
 * way anywhere in the file (a parameter, a destructured or `let` binding, a
 * shadowing declaration) is excluded, so shadowing cannot launder a stylesheet.
 */
function collectNextRouterBindings(
  sourceFile: ts.SourceFile,
): ReadonlySet<string> {
  const hookNames = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== "next/navigation" ||
      !statement.importClause ||
      statement.importClause.isTypeOnly
    ) {
      continue;
    }
    const bindings = statement.importClause.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      if (
        !element.isTypeOnly &&
        (element.propertyName ?? element.name).text === "useRouter"
      ) {
        hookNames.add(element.name.text);
      }
    }
  }

  const routerNames = new Set<string>();
  const otherNames = new Set<string>();
  function visit(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const initializer = node.initializer
        ? unwrapExpression(node.initializer)
        : undefined;
      const isConst =
        ts.isVariableDeclarationList(node.parent) &&
        (node.parent.flags & ts.NodeFlags.Const) !== 0;
      if (
        isConst &&
        initializer !== undefined &&
        ts.isCallExpression(initializer) &&
        initializer.arguments.length === 0 &&
        ts.isIdentifier(initializer.expression) &&
        hookNames.has(initializer.expression.text)
      ) {
        routerNames.add(node.name.text);
      } else {
        otherNames.add(node.name.text);
      }
    } else if (
      (ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isImportSpecifier(node) ||
        ts.isImportClause(node) ||
        ts.isNamespaceImport(node) ||
        ts.isImportEqualsDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      otherNames.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);

  return new Set([...routerNames].filter((name) => !otherNames.has(name)));
}

function unwrapExpression(expression: ts.Expression): ts.Expression {
  while (
    ts.isAsExpression(expression) ||
    ts.isNonNullExpression(expression) ||
    ts.isParenthesizedExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isTypeAssertionExpression(expression)
  ) {
    expression = expression.expression;
  }

  return expression;
}

function auditRegistrySource(
  file: ColourPolicySource,
  registry: readonly ColourRegistrySpecimen[],
  issues: ColourPolicyIssue[],
) {
  const sourceFile = ts.createSourceFile(
    file.path,
    file.source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const literalCounts = new Map<string, number>();

  function visit(node: ts.Node) {
    if (
      (ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node)) &&
      getPropertyName(node.name) === "className"
    ) {
      const value = ts.isPropertyAssignment(node)
        ? getDiscoverableClassText(node.initializer)
        : undefined;

      if (value === undefined) {
        issues.push(
          createIssue(
            file.path,
            file.source,
            node.getStart(sourceFile),
            "colour-registry-class-literal",
            "Colour-book className values must be static string literals for Tailwind discovery.",
          ),
        );
      } else {
        literalCounts.set(value, (literalCounts.get(value) ?? 0) + 1);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);

  const registryCounts = new Map<string, number>();
  for (const { className } of registry) {
    registryCounts.set(className, (registryCounts.get(className) ?? 0) + 1);
  }

  const classNames = new Set([
    ...literalCounts.keys(),
    ...registryCounts.keys(),
  ]);
  for (const className of [...classNames].sort()) {
    const literalCount = literalCounts.get(className) ?? 0;
    const registryCount = registryCounts.get(className) ?? 0;
    if (literalCount === registryCount) continue;

    issues.push(
      createIssue(
        file.path,
        file.source,
        0,
        "colour-registry-class-source-drift",
        "Colour-book class " +
          JSON.stringify(className) +
          " appears " +
          literalCount +
          " time(s) as a source literal and " +
          registryCount +
          " time(s) at runtime.",
      ),
    );
  }
}

function getJsxElementName(attribute: ts.JsxAttribute | ts.JsxSpreadAttribute) {
  const owner = attribute.parent.parent;

  if (ts.isJsxOpeningElement(owner) || ts.isJsxSelfClosingElement(owner)) {
    return owner.tagName.getText();
  }

  return "";
}

function getFatalFallbackKey(element: string, property: string, value: string) {
  const index = fatalFallbacks.findIndex(
    (fallback) =>
      fallback.element === element &&
      fallback.property === property &&
      fallback.value === value,
  );

  return index === -1 ? undefined : String(index);
}

function auditTypeScriptSource({
  customProperties,
  file,
  fatalCounts,
  issues,
  mappedTokens,
}: {
  customProperties: CustomPropertyMap;
  fatalCounts: Map<string, number>;
  file: ColourPolicySource;
  issues: ColourPolicyIssue[];
  mappedTokens: ReadonlySet<string>;
}) {
  const scriptKind = file.path.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : file.path.endsWith(".jsx")
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    file.path,
    file.source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const inlineStyleProperties = new Set<ts.Node>();
  const reportedDynamicClasses = new Set<number>();
  const nextRouterBindings = collectNextRouterBindings(sourceFile);

  function report(node: ts.Node, code: string, message: string) {
    issues.push(
      createIssue(
        file.path,
        file.source,
        node.getStart(sourceFile),
        code,
        message,
      ),
    );
  }

  function readJsxAttribute(
    element: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    name: string,
  ) {
    const attribute = element.attributes.properties.find(
      (candidate): candidate is ts.JsxAttribute =>
        ts.isJsxAttribute(candidate) &&
        candidate.name.getText(sourceFile) === name,
    );
    if (!attribute) return {};

    let value: string | undefined;
    if (attribute.initializer && ts.isStringLiteral(attribute.initializer)) {
      value = attribute.initializer.text;
    } else if (
      attribute.initializer &&
      ts.isJsxExpression(attribute.initializer) &&
      attribute.initializer.expression
    ) {
      value = getStaticExpressionText(attribute.initializer.expression);
    }

    return { attribute, value };
  }

  function auditSvgAnimation(
    element: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  ) {
    const elementName = element.tagName.getText(sourceFile);
    if (
      elementName !== "animate" &&
      elementName !== "animateColor" &&
      elementName !== "set"
    ) {
      return;
    }

    const target = readJsxAttribute(element, "attributeName");
    if (target.attribute && target.value === undefined) {
      report(
        target.attribute,
        "dynamic-svg-colour",
        "Dynamic SVG animation targets can hide colour changes.",
      );
      return;
    }

    if (
      !target.attribute ||
      !target.value ||
      !svgColourAttributes.has(normalizeCssPropertyName(target.value))
    ) {
      return;
    }

    for (const name of ["by", "from", "to", "values"]) {
      const animated = readJsxAttribute(element, name);
      if (!animated.attribute) continue;

      const values =
        animated.value === undefined
          ? []
          : animated.value.split(";").map((value) => value.trim());
      if (
        animated.value === undefined ||
        values.some((value) => !isSvgPaintValue(value, mappedTokens))
      ) {
        report(
          animated.attribute,
          animated.value === undefined
            ? "dynamic-svg-colour"
            : "raw-svg-colour",
          "Animated SVG colours must use mapped semantic tokens.",
        );
      }
    }
  }

  /*
   * `replace` is the one stylesheet method whose name is shared with common
   * non-stylesheet APIs, and this audit has no type checker. Only two shapes
   * are provably not a `CSSStyleSheet` write: `String.prototype.replace` with
   * a regular-expression pattern and a replacement (a sheet takes one text
   * argument, so a regex pattern could never carry a rule), and a `const`
   * bound once in this file to Next's `useRouter()`. Everything else,
   * including a one-argument call on an unknown receiver, stays reported.
   */
  function isKnownNonStylesheetReplace(
    node: ts.CallExpression,
    receiver: ts.Expression,
  ) {
    const pattern = node.arguments[0];
    if (
      node.arguments.length === 2 &&
      pattern !== undefined &&
      ts.isRegularExpressionLiteral(unwrapExpression(pattern)) &&
      !ts.isSpreadElement(node.arguments[1]!)
    ) {
      return true;
    }

    const unwrappedReceiver = unwrapExpression(receiver);
    return (
      ts.isIdentifier(unwrappedReceiver) &&
      nextRouterBindings.has(unwrappedReceiver.text)
    );
  }

  function auditImperativeStyle(node: ts.Node) {
    function isStyleAccess(expression: ts.Expression) {
      expression = unwrapExpression(expression);

      return (
        (ts.isPropertyAccessExpression(expression) &&
          expression.name.text === "style") ||
        (ts.isElementAccessExpression(expression) &&
          expression.argumentExpression !== undefined &&
          getStaticExpressionText(expression.argumentExpression) === "style")
      );
    }

    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      const target = unwrapExpression(node.left);
      let isStyleTarget = false;
      let property: string | undefined;

      if (
        ts.isPropertyAccessExpression(target) &&
        (isStyleAccess(target.expression) ||
          mappedTokens.has(target.name.text) ||
          isVisualPropertyName(target.name.text) ||
          canvasColourProperties.has(target.name.text) ||
          markupInjectionProperties.has(target.name.text) ||
          (target.name.text === "textContent" &&
            /style/i.test(target.expression.getText(sourceFile))))
      ) {
        isStyleTarget = true;
        property = target.name.text;
      } else if (ts.isElementAccessExpression(target)) {
        property = target.argumentExpression
          ? getStaticExpressionText(target.argumentExpression)
          : undefined;
        isStyleTarget =
          isStyleAccess(target.expression) ||
          Boolean(
            property &&
            (mappedTokens.has(property) ||
              isVisualPropertyName(property) ||
              canvasColourProperties.has(property) ||
              markupInjectionProperties.has(property)),
          );
      }

      if (
        isStyleTarget &&
        (!property ||
          property === "cssText" ||
          property === "innerHTML" ||
          property === "outerHTML" ||
          property === "textContent" ||
          mappedTokens.has(property) ||
          isVisualPropertyName(property) ||
          canvasColourProperties.has(property))
      ) {
        report(
          node,
          "imperative-colour-style",
          "Imperative colour styles are forbidden; use semantic classes.",
        );
      }
    }

    if (!ts.isCallExpression(node)) {
      return;
    }

    const method = unwrapExpression(node.expression);
    if (
      !ts.isPropertyAccessExpression(method) &&
      !ts.isElementAccessExpression(method)
    ) {
      return;
    }

    const methodName = ts.isPropertyAccessExpression(method)
      ? method.name.text
      : method.argumentExpression
        ? getStaticExpressionText(method.argumentExpression)
        : undefined;
    const methodReceiver = method.expression;
    if (methodName === "setProperty" && isStyleAccess(methodReceiver)) {
      const property = node.arguments[0]
        ? getStaticExpressionText(node.arguments[0])
        : undefined;
      if (
        !property ||
        mappedTokens.has(property) ||
        isVisualPropertyName(property)
      ) {
        report(
          node,
          "imperative-colour-style",
          "Imperative colour styles are forbidden; use semantic classes.",
        );
      }
    }

    const attributeIndex =
      methodName === "setAttribute"
        ? 0
        : methodName === "setAttributeNS"
          ? 1
          : undefined;
    const attribute =
      attributeIndex !== undefined && node.arguments[attributeIndex]
        ? getStaticExpressionText(node.arguments[attributeIndex])
        : undefined;
    if (
      attribute &&
      (attribute === "style" ||
        svgColourAttributes.has(normalizeCssPropertyName(attribute)))
    ) {
      report(
        node,
        "imperative-colour-style",
        "Setting colour-bearing attributes imperatively is forbidden.",
      );
    }

    if (
      methodName === "insertRule" ||
      methodName === "addRule" ||
      (methodName === "replace" &&
        !isKnownNonStylesheetReplace(node, methodReceiver)) ||
      methodName === "replaceSync"
    ) {
      report(
        node,
        "imperative-colour-style",
        "Imperative stylesheet rules are forbidden; use audited stylesheets.",
      );
    }

    if (methodName === "insertAdjacentHTML") {
      report(
        node,
        "imperative-colour-style",
        "Injected markup can bypass semantic colour enforcement.",
      );
    }

    const parserMimeType = node.arguments[1]
      ? getStaticExpressionText(node.arguments[1])
      : undefined;
    if (
      methodName === "parseFromString" &&
      (parserMimeType === undefined || /(?:html|xml)/i.test(parserMimeType))
    ) {
      report(
        node,
        "imperative-colour-style",
        "Parsed HTML or SVG can bypass semantic colour enforcement.",
      );
    }

    if (methodName === "addColorStop") {
      report(
        node,
        "imperative-colour-style",
        "Canvas gradient colours must not bypass semantic colour enforcement.",
      );
    }
  }

  function auditCssTemplate(node: ts.TaggedTemplateExpression) {
    const tag = node.tag.getText(sourceFile);
    if (
      !/^(?:createGlobalStyle|css|keyframes|styled(?:\.|\()|[a-z_$][\w$]*\.css$)/i.test(
        tag,
      )
    ) {
      return;
    }

    const template = node.template;
    const templateText = ts.isNoSubstitutionTemplateLiteral(template)
      ? template.text
      : template.head.text +
        template.templateSpans
          .map((span) => "__policy_dynamic__" + span.literal.text)
          .join("");
    const parsed = parseCss(".policy {" + templateText + "}");
    const templateCustomProperties = mergeCustomPropertyValues([
      customProperties,
      getCustomPropertyValues(parsed),
    ]);

    for (const declaration of parsed.declarations) {
      const value = declaration.value.trim();
      const maskedValue = maskCssUrls(maskCss(value, { strings: true }));
      const rawColours = findRawColourOccurrences(maskedValue, { named: true });

      if (rawColours.length > 0) {
        report(
          node,
          "raw-colour-literal",
          "CSS-in-JS templates may not contain raw colours.",
        );
      }

      if (declaration.property.startsWith("--")) {
        if (
          !declaration.property.startsWith("--color-") &&
          isExactSemanticVar(value, mappedTokens)
        ) {
          report(
            node,
            "unregistered-colour-token",
            "CSS-in-JS may not alias a mapped colour through an unregistered custom property.",
          );
        }
        if (isColourComposition(value)) {
          const problem = auditSemanticVisualValue(
            "backgroundImage",
            value,
            mappedTokens,
            templateCustomProperties,
          );
          if (problem) {
            report(
              node,
              problem === "unmapped"
                ? "unmapped-css-token"
                : "unsemantic-colour-value",
              "CSS-in-JS custom properties may not hide unaudited colour compositions.",
            );
          }
        }
        continue;
      }

      if (
        !isVisualPropertyName(declaration.property) &&
        !isColourComposition(value)
      ) {
        continue;
      }

      const references = getVarReferences(value);
      const problem = auditSemanticVisualValue(
        declaration.property,
        value,
        mappedTokens,
        templateCustomProperties,
      );
      if (problem) {
        report(
          node,
          problem === "unmapped"
            ? "unmapped-css-token"
            : problem === "dynamic"
              ? "dynamic-colour-value"
              : "unsemantic-colour-value",
          problem === "unmapped"
            ? "CSS-in-JS colour slots may reference only mapped tokens."
            : problem === "dynamic"
              ? "Dynamic CSS-in-JS colour values are forbidden; use a semantic token."
              : "CSS-in-JS colour values must follow the property grammar.",
        );
      } else if (
        requiresMappedColourReferences(declaration.property) &&
        references.length === 0 &&
        rawColours.length === 0 &&
        !isAllowedVisualValue(declaration.property, value, mappedTokens)
      ) {
        report(
          node,
          value.includes("__policy_dynamic__")
            ? "dynamic-colour-value"
            : "unsemantic-colour-value",
          "CSS-in-JS colour properties must use mapped semantic tokens.",
        );
      }
    }
  }

  function hasDynamicVisualClassCall(node: ts.CallExpression) {
    if (!ts.isPropertyAccessExpression(node.expression)) return false;

    if (node.expression.name.text === "concat") {
      let prefix = getStaticExpressionText(node.expression.expression);
      if (prefix === undefined) return false;

      for (const argument of node.arguments) {
        const value = getStaticExpressionText(argument);
        if (value === undefined) return hasDynamicVisualClassPrefix(prefix);
        prefix += value;
      }
    }

    if (
      node.expression.name.text === "join" &&
      ts.isArrayLiteralExpression(node.expression.expression)
    ) {
      const separator = node.arguments[0]
        ? getStaticExpressionText(node.arguments[0])
        : ",";
      if (separator === undefined) return false;

      let prefix = "";
      for (const [
        index,
        element,
      ] of node.expression.expression.elements.entries()) {
        if (index > 0) prefix += separator;
        const value = ts.isExpression(element)
          ? getStaticExpressionText(element)
          : undefined;
        if (value === undefined) return hasDynamicVisualClassPrefix(prefix);
        prefix += value;
      }
    }

    return false;
  }

  function auditLiteralText(node: ts.Node, text: string) {
    const offset = node.getStart(sourceFile);
    const parent = ts.isJsxExpression(node.parent)
      ? node.parent.parent
      : node.parent;
    const contextName =
      (ts.isJsxAttribute(parent) && parent.initializer === node
        ? parent.name.getText(sourceFile)
        : ts.isPropertyAssignment(parent) && parent.initializer === node
          ? getPropertyName(parent.name)
          : ts.isVariableDeclaration(parent) && parent.initializer === node
            ? getPropertyName(parent.name)
            : undefined) ?? "";
    const isUrlLiteral =
      /^(?:action|formAction|href|icon|image|path|poster|src|url|uri|xlink(?::href|Href))$/i.test(
        contextName,
      ) || /^(?:[a-z][a-z0-9+.-]*:|\.{0,2}\/)/i.test(text.trim());
    const isAllowedFatalLiteral =
      file.path.endsWith(fatalErrorPath) &&
      fatalFallbacks.some((fallback) => fallback.value === text);

    if (
      !isUrlLiteral &&
      !isAllowedFatalLiteral &&
      cssStandardNamedColourValuePattern.test(text.trim())
    ) {
      issues.push(
        createIssue(
          file.path,
          file.source,
          offset,
          "raw-colour-literal",
          "Standalone named colours are forbidden in source code.",
        ),
      );
    }

    const auditableText = isUrlLiteral
      ? text.replace(/[^\n]/g, " ")
      : maskCssUrls(text);
    for (const occurrence of findRawColourOccurrences(auditableText, {
      named: false,
    })) {
      issues.push(
        createIssue(
          file.path,
          file.source,
          offset + occurrence.index,
          "raw-colour-literal",
          "Raw colour " +
            JSON.stringify(occurrence.value) +
            " is forbidden in source code.",
        ),
      );
    }

    auditStaticClassText(file.path, file.source, text, offset, issues);
  }

  function auditInlineStyle(attribute: ts.JsxAttribute) {
    const initializer = attribute.initializer;
    const wrappedExpression =
      initializer && ts.isJsxExpression(initializer)
        ? initializer.expression
        : undefined;
    const expression = wrappedExpression
      ? unwrapExpression(wrappedExpression)
      : undefined;

    if (!expression || !ts.isObjectLiteralExpression(expression)) {
      report(
        attribute,
        "dynamic-inline-style",
        "Inline style values must be explicit so colour usage can be audited.",
      );
      return;
    }

    const element = getJsxElementName(attribute);

    for (const member of expression.properties) {
      if (ts.isSpreadAssignment(member)) {
        report(
          member,
          "dynamic-inline-style",
          "Inline style spreads can hide untracked colour values.",
        );
        continue;
      }

      if (
        !ts.isPropertyAssignment(member) &&
        !ts.isShorthandPropertyAssignment(member)
      ) {
        report(
          member,
          "dynamic-inline-style",
          "Inline-style accessors and methods can hide untracked colour values.",
        );
        continue;
      }

      const property = getPropertyName(member.name);
      if (!property) {
        report(
          member,
          "dynamic-inline-style",
          "Computed inline-style properties can hide untracked colour values.",
        );
        continue;
      }

      const value = ts.isPropertyAssignment(member)
        ? getStaticExpressionText(member.initializer)
        : undefined;

      if (
        property.startsWith("--") &&
        !mappedTokens.has(property) &&
        value !== undefined &&
        isExactSemanticVar(value, mappedTokens)
      ) {
        inlineStyleProperties.add(member);
        report(
          member,
          "inline-colour-style",
          "Inline styles may not alias mapped colour-book tokens.",
        );
        continue;
      }

      if (mappedTokens.has(property)) {
        inlineStyleProperties.add(member);
        report(
          member,
          "inline-colour-style",
          "Inline styles may not override mapped colour-book tokens.",
        );
        continue;
      }

      if (!isVisualPropertyName(property)) continue;

      inlineStyleProperties.add(member);
      const fallbackKey =
        file.path.endsWith(fatalErrorPath) && value !== undefined
          ? getFatalFallbackKey(element, property, value)
          : undefined;

      if (fallbackKey !== undefined) {
        fatalCounts.set(fallbackKey, (fatalCounts.get(fallbackKey) ?? 0) + 1);
      } else {
        report(
          member,
          "inline-colour-style",
          "Inline colour styles are forbidden; use a semantic colour utility.",
        );
      }
    }
  }

  function auditGeneralVisualProperty(
    node: ts.PropertyAssignment | ts.ShorthandPropertyAssignment,
  ) {
    if (inlineStyleProperties.has(node)) return;

    const property = getPropertyName(node.name);
    if (!property) return;
    const value = ts.isPropertyAssignment(node)
      ? getStaticExpressionText(node.initializer)
      : undefined;

    if (
      property.startsWith("--") &&
      !mappedTokens.has(property) &&
      value !== undefined &&
      isExactSemanticVar(value, mappedTokens)
    ) {
      report(
        node,
        "unsemantic-colour-value",
        "Configuration may not alias a mapped colour through an unregistered custom property.",
      );
      return;
    }

    if (
      !isVisualPropertyName(property) &&
      !(value !== undefined && isColourComposition(value))
    ) {
      return;
    }
    const requiresSemanticToken = isVisualConfigPropertyName(property);

    if (
      value !== undefined &&
      findRawColourOccurrences(maskCssUrls(maskCss(value, { strings: true })), {
        named: true,
      }).length > 0
    ) {
      report(
        node,
        "unsemantic-colour-value",
        "Colour-bearing configuration may not contain a raw colour.",
      );
      return;
    }

    if (ts.isShorthandPropertyAssignment(node)) {
      if (
        requiresSemanticToken ||
        isColourBearingShorthandPropertyName(property)
      ) {
        report(
          node,
          "dynamic-colour-value",
          "Dynamic colour configuration is forbidden; use a semantic token.",
        );
      }
      return;
    }

    if (value !== undefined) {
      const problem = auditSemanticVisualValue(
        property,
        value,
        mappedTokens,
        customProperties,
      );
      if (problem) {
        report(
          node,
          problem === "unmapped"
            ? "unsemantic-colour-value"
            : problem === "dynamic"
              ? "dynamic-colour-value"
              : "unsemantic-colour-value",
          problem === "unmapped"
            ? "Colour-bearing configuration may reference only mapped colour tokens."
            : problem === "dynamic"
              ? "Dynamic colour-bearing configuration is forbidden."
              : "Colour configuration must follow the property grammar.",
        );
        return;
      }
    }

    if (!requiresSemanticToken) {
      if (
        value === undefined &&
        isColourBearingShorthandPropertyName(property)
      ) {
        report(
          node,
          "dynamic-colour-value",
          "Dynamic colour-bearing configuration is forbidden; use an auditable semantic value.",
        );
        return;
      }

      return;
    }

    if (
      value !== undefined &&
      (isAllowedVisualValue(property, value, mappedTokens) ||
        isExactSemanticVar(value, mappedTokens))
    ) {
      return;
    }

    report(
      node,
      value === undefined ? "dynamic-colour-value" : "unsemantic-colour-value",
      "Colour configuration must reference a mapped semantic token.",
    );
  }

  function auditSvgAttribute(attribute: ts.JsxAttribute) {
    const name = normalizeCssPropertyName(attribute.name.getText(sourceFile));
    if (!svgColourAttributes.has(name)) return;

    let value: string | undefined;
    if (attribute.initializer && ts.isStringLiteral(attribute.initializer)) {
      value = attribute.initializer.text;
    } else if (
      attribute.initializer &&
      ts.isJsxExpression(attribute.initializer) &&
      attribute.initializer.expression
    ) {
      value = getStaticExpressionText(attribute.initializer.expression);
    }

    if (value !== undefined && isSvgPaintValue(value, mappedTokens)) {
      return;
    }

    report(
      attribute,
      value === undefined ? "dynamic-svg-colour" : "raw-svg-colour",
      "SVG colours must use none, currentColor, or a mapped semantic token.",
    );
  }

  function auditCreateElement(node: ts.CallExpression) {
    const callee = unwrapExpression(node.expression);
    const isCreateElement =
      (ts.isIdentifier(callee) && callee.text === "createElement") ||
      (ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "createElement");
    if (!isCreateElement) return;

    const element = node.arguments[0]
      ? getStaticExpressionText(node.arguments[0])
      : undefined;
    const propsArgument = node.arguments[1]
      ? unwrapExpression(node.arguments[1])
      : undefined;
    if (!propsArgument || propsArgument.kind === ts.SyntaxKind.NullKeyword)
      return;

    if (!ts.isObjectLiteralExpression(propsArgument)) {
      if (element && svgElementNames.has(element)) {
        report(
          node,
          "dynamic-svg-colour",
          "Dynamic SVG props can hide untracked colour values.",
        );
      }
      return;
    }

    for (const property of propsArgument.properties) {
      if (ts.isSpreadAssignment(property)) {
        if (element && svgElementNames.has(element)) {
          report(
            property,
            "dynamic-svg-colour",
            "SVG prop spreads can hide untracked colour values.",
          );
        }
        continue;
      }

      if (
        (ts.isPropertyAssignment(property) ||
          ts.isShorthandPropertyAssignment(property)) &&
        getPropertyName(property.name) === "style"
      ) {
        report(
          property,
          "dynamic-inline-style",
          "createElement style props bypass auditable semantic classes.",
        );
      }
    }
  }

  function visit(node: ts.Node) {
    auditImperativeStyle(node);

    if (ts.isTaggedTemplateExpression(node)) auditCssTemplate(node);
    if (ts.isCallExpression(node)) auditCreateElement(node);

    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      auditSvgAnimation(node);

      if (node.tagName.getText(sourceFile) === "style") {
        report(
          node,
          "dynamic-colour-style",
          "Embedded style elements are forbidden; use an audited stylesheet.",
        );
      }
    }

    if (ts.isJsxAttribute(node) && node.name.getText(sourceFile) === "style") {
      auditInlineStyle(node);
    }

    if (ts.isJsxAttribute(node)) {
      auditSvgAttribute(node);

      if (node.name.getText(sourceFile) === "dangerouslySetInnerHTML") {
        report(
          node,
          "dynamic-colour-style",
          "Raw HTML injection can hide unaudited colour styles.",
        );
      }
    }

    if (
      ts.isJsxSpreadAttribute(node) &&
      svgElementNames.has(getJsxElementName(node))
    ) {
      report(
        node,
        "dynamic-svg-colour",
        "SVG attribute spreads can hide untracked colour values.",
      );
    }

    if (
      ts.isPropertyAssignment(node) ||
      ts.isShorthandPropertyAssignment(node)
    ) {
      auditGeneralVisualProperty(node);
    }

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      auditLiteralText(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      const fragments = [
        node.head.text,
        ...node.templateSpans.map((span) => span.literal.text),
      ];
      for (const fragment of fragments) {
        auditLiteralText(node, fragment);
      }

      if (
        fragments.some((fragment) => hasDynamicVisualClassPrefix(fragment)) &&
        !reportedDynamicClasses.has(node.getStart(sourceFile))
      ) {
        reportedDynamicClasses.add(node.getStart(sourceFile));
        report(
          node,
          "dynamic-colour-utility",
          "Dynamic visual utility names are forbidden; use a static variant map.",
        );
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      const left = getStaticExpressionText(node.left);
      const right = getStaticExpressionText(node.right);
      if (
        ((left !== undefined && hasDynamicVisualClassPrefix(left)) ||
          (right !== undefined && hasDynamicVisualClassPrefix(right))) &&
        !reportedDynamicClasses.has(node.getStart(sourceFile))
      ) {
        reportedDynamicClasses.add(node.getStart(sourceFile));
        report(
          node,
          "dynamic-colour-utility",
          "Dynamic visual utility names are forbidden; use a static variant map.",
        );
      }
    } else if (
      ts.isCallExpression(node) &&
      hasDynamicVisualClassCall(node) &&
      !reportedDynamicClasses.has(node.getStart(sourceFile))
    ) {
      reportedDynamicClasses.add(node.getStart(sourceFile));
      report(
        node,
        "dynamic-colour-utility",
        "Dynamic visual utility names are forbidden; use a static variant map.",
      );
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
}

type XmlAttribute = {
  name: string;
  offset: number;
  value?: string;
  valueOffset?: number;
};

type XmlOpeningTag = {
  attributes: XmlAttribute[];
  name: string;
  offset: number;
  source: string;
};

function parseXmlOpeningTag(tagSource: string, offset: number): XmlOpeningTag {
  let cursor = 1;
  while (cursor < tagSource.length && /[^\s/>]/.test(tagSource[cursor] ?? "")) {
    cursor += 1;
  }

  const name = tagSource.slice(1, cursor);
  const attributes: XmlAttribute[] = [];

  while (cursor < tagSource.length) {
    while (/\s/.test(tagSource[cursor] ?? "")) cursor += 1;
    if (tagSource[cursor] === "/" || tagSource[cursor] === ">") break;

    const nameStart = cursor;
    while (/[^\s=/>]/.test(tagSource[cursor] ?? "")) cursor += 1;
    const attributeName = tagSource.slice(nameStart, cursor);
    if (!attributeName) {
      cursor += 1;
      continue;
    }

    while (/\s/.test(tagSource[cursor] ?? "")) cursor += 1;
    let value: string | undefined;
    let valueOffset: number | undefined;

    if (tagSource[cursor] === "=") {
      cursor += 1;
      while (/\s/.test(tagSource[cursor] ?? "")) cursor += 1;
      const quote = tagSource[cursor];

      if (quote === "'" || quote === '"') {
        cursor += 1;
        const valueStart = cursor;
        while (cursor < tagSource.length && tagSource[cursor] !== quote) {
          cursor += 1;
        }
        value = tagSource.slice(valueStart, cursor);
        valueOffset = offset + valueStart;
        if (tagSource[cursor] === quote) cursor += 1;
      } else {
        const valueStart = cursor;
        while (/[^\s>]/.test(tagSource[cursor] ?? "")) cursor += 1;
        value = tagSource.slice(valueStart, cursor);
        valueOffset = offset + valueStart;
      }
    }

    attributes.push({
      name: attributeName,
      offset: offset + nameStart,
      ...(value === undefined ? {} : { value }),
      ...(valueOffset === undefined ? {} : { valueOffset }),
    });
  }

  return { attributes, name, offset, source: tagSource };
}

function getXmlOpeningTags(source: string) {
  const tags: XmlOpeningTag[] = [];

  for (let start = 0; start < source.length; start += 1) {
    if (source[start] !== "<" || !/[a-z]/i.test(source[start + 1] ?? "")) {
      continue;
    }

    let escaped = false;
    let quote: "'" | '"' | null = null;
    for (let end = start + 1; end < source.length; end += 1) {
      const character = source[end] ?? "";

      if (quote) {
        if (escaped) {
          escaped = false;
        } else if (character === "\\") {
          escaped = true;
        } else if (character === quote) {
          quote = null;
        }
        continue;
      }

      if (character === "'" || character === '"') {
        quote = character;
      } else if (character === ">") {
        tags.push(parseXmlOpeningTag(source.slice(start, end + 1), start));
        start = end;
        break;
      }
    }
  }

  return tags;
}

function auditSvgSource(
  file: ColourPolicySource,
  mappedTokens: ReadonlySet<string>,
  issues: ColourPolicyIssue[],
) {
  const source = maskXmlNonMarkup(file.source);
  const openingTags = getXmlOpeningTags(source);

  for (const tag of openingTags) {
    const attributes = new Map(
      tag.attributes.map((attribute) => [
        attribute.name.toLowerCase(),
        attribute,
      ]),
    );
    const classAttribute = attributes.get("class");
    if (classAttribute?.value !== undefined) {
      auditStaticClassText(
        file.path,
        file.source,
        classAttribute.value,
        classAttribute.valueOffset ?? classAttribute.offset,
        issues,
      );
    }

    const styleAttribute = attributes.get("style");
    if (styleAttribute) {
      issues.push(
        createIssue(
          file.path,
          file.source,
          styleAttribute.offset,
          "svg-inline-style",
          "Standalone SVG style attributes are forbidden; use presentation attributes with semantic tokens.",
        ),
      );
    }

    if (tag.name.toLowerCase() === "style") {
      issues.push(
        createIssue(
          file.path,
          file.source,
          tag.offset,
          "svg-style-block",
          "Standalone SVG style blocks are forbidden; use presentation attributes with semantic tokens.",
        ),
      );
    }

    for (const attribute of tag.attributes) {
      // The supplied brand artwork keeps its fixed black and white fills. An
      // external SVG rendered by <img> cannot inherit the page's colour tokens.
      const isProvenaBrandFill =
        tag.name === "path" &&
        attribute.name === "fill" &&
        ((file.path === "public/brand/provena-logo.svg" &&
          attribute.value === "#FFFFFF") ||
          (file.path === "public/brand/provena-logo-black.svg" &&
            attribute.value === "#000000"));
      if (
        isProvenaBrandFill ||
        !svgColourAttributes.has(normalizeCssPropertyName(attribute.name)) ||
        (attribute.value !== undefined &&
          isSvgPaintValue(attribute.value, mappedTokens))
      ) {
        continue;
      }

      issues.push(
        createIssue(
          file.path,
          file.source,
          attribute.offset,
          "raw-svg-colour",
          "SVG colours must use none, currentColor, or a mapped semantic token.",
        ),
      );
    }

    if (!/^(?:animate|animateColor|set)$/i.test(tag.name)) continue;
    const target = attributes.get("attributename")?.value;
    if (!target || !svgColourAttributes.has(normalizeCssPropertyName(target))) {
      continue;
    }

    for (const name of ["by", "from", "to", "values"]) {
      const animatedAttribute = attributes.get(name);
      const animated = animatedAttribute?.value;
      if (
        animated &&
        animated
          .split(";")
          .some((value) => !isSvgPaintValue(value, mappedTokens))
      ) {
        issues.push(
          createIssue(
            file.path,
            file.source,
            animatedAttribute?.offset ?? tag.offset,
            "raw-svg-colour",
            "Animated SVG colours must use mapped semantic tokens.",
          ),
        );
      }
    }
  }
}

export function auditColourPolicy({
  files,
  registry,
  registryPath = "src/design-system/colour-registry.ts",
  requireFatalErrorFallback = false,
}: ColourPolicyInput): ColourPolicyIssue[] {
  const issues: ColourPolicyIssue[] = [];
  const normalizedFiles = files
    .map((file) => ({ ...file, path: normalizePath(file.path) }))
    .filter((file) => isRuntimePolicyPath(file.path));
  const registryTokens = new Set<string>();
  const registryLabels = new Set<string>();

  for (const specimen of registry) {
    if (!specimen.className.trim()) {
      issues.push(
        createIssue(
          registryPath,
          "",
          0,
          "colour-registry-empty-class",
          "Every colour-book specimen needs a static className.",
        ),
      );
    }

    if (registryLabels.has(specimen.labelKey)) {
      issues.push(
        createIssue(
          registryPath,
          "",
          0,
          "colour-registry-duplicate-label",
          "Colour-book label " + specimen.labelKey + " is duplicated.",
        ),
      );
    }
    registryLabels.add(specimen.labelKey);

    if (specimen.tokens.length === 0) {
      issues.push(
        createIssue(
          registryPath,
          "",
          0,
          "colour-registry-empty-tokens",
          "Every colour-book specimen needs at least one token.",
        ),
      );
    }

    const specimenTokens = new Set<string>();
    for (const token of specimen.tokens) {
      if (!/^--[a-z0-9-]+$/.test(token)) {
        issues.push(
          createIssue(
            registryPath,
            "",
            0,
            "colour-registry-invalid-token",
            "Invalid colour-book token " + JSON.stringify(token) + ".",
          ),
        );
      }

      if (specimenTokens.has(token)) {
        issues.push(
          createIssue(
            registryPath,
            "",
            0,
            "colour-registry-duplicate-token",
            "Specimen " + specimen.labelKey + " repeats " + token + ".",
          ),
        );
      }
      specimenTokens.add(token);
      registryTokens.add(token);
    }

    auditStaticClassText(registryPath, "", specimen.className, 0, issues);
  }

  const registrySource = normalizedFiles.find(
    (file) => file.path === normalizePath(registryPath),
  );
  if (registrySource) auditRegistrySource(registrySource, registry, issues);

  const parsedCssFiles = normalizedFiles
    .filter((file) => file.path.endsWith(".css"))
    .map((file) => ({ file, parsed: parseCss(file.source) }));
  const cssCustomProperties = mergeCustomPropertyValues(
    parsedCssFiles.map(({ parsed }) => getCustomPropertyValues(parsed)),
  );
  const globalsEntries = parsedCssFiles.filter(({ file }) =>
    file.path.endsWith(canonicalGlobalsPath),
  );
  const globalsEntry = globalsEntries[0];

  if (globalsEntries.length !== 1 || !globalsEntry) {
    issues.push(
      createIssue(
        canonicalGlobalsPath,
        "",
        0,
        "canonical-globals-count",
        "Exactly one canonical globals.css file must be audited.",
      ),
    );
  }

  const mappedTokens = new Set<string>();
  const mappingNames = new Set<string>();
  const mappingSources = new Set<string>();

  if (globalsEntry) {
    const { file, parsed } = globalsEntry;
    const themeBlocks = parsed.blocks.filter(
      (block) =>
        block.depth === 0 &&
        normalizeSelector(block.selector) === "@theme inline",
    );

    if (themeBlocks.length !== 1) {
      issues.push(
        createIssue(
          file.path,
          file.source,
          themeBlocks[0]?.selectorOffset ?? 0,
          "theme-block-count",
          "globals.css must contain exactly one top-level @theme inline block.",
        ),
      );
    }

    for (const { file: cssFile, parsed: css } of parsedCssFiles) {
      for (const declaration of css.declarations) {
        if (!declaration.property.startsWith("--color-")) continue;

        const block = getBlock(css, declaration);
        const isCanonicalMapping =
          cssFile.path === file.path &&
          block.depth === 0 &&
          normalizeSelector(block.selector) === "@theme inline";

        if (!isCanonicalMapping) {
          issues.push(
            createIssue(
              cssFile.path,
              cssFile.source,
              declaration.propertyOffset,
              "theme-mapping-location",
              "--color-* mappings belong only in the canonical @theme inline block.",
            ),
          );
          continue;
        }

        if (mappingNames.has(declaration.property)) {
          issues.push(
            createIssue(
              file.path,
              file.source,
              declaration.propertyOffset,
              "theme-mapping-duplicate",
              "Duplicate theme mapping " + declaration.property + ".",
            ),
          );
        }
        mappingNames.add(declaration.property);

        const expectedToken =
          "--" + declaration.property.slice("--color-".length);
        const normalizedValue = declaration.value.replace(/\s+/g, "");
        const actualSource = /^var\((--[a-z0-9-]+)\)$/i.exec(
          normalizedValue,
        )?.[1];

        if (normalizedValue !== "var(" + expectedToken + ")") {
          issues.push(
            createIssue(
              file.path,
              file.source,
              declaration.valueOffset,
              "theme-mapping-invalid",
              declaration.property +
                " must map exactly to var(" +
                expectedToken +
                ").",
            ),
          );
        }

        if (actualSource && mappingSources.has(actualSource)) {
          issues.push(
            createIssue(
              file.path,
              file.source,
              declaration.valueOffset,
              "theme-source-duplicate",
              "Theme source token " + actualSource + " is mapped twice.",
            ),
          );
        }
        if (actualSource) mappingSources.add(actualSource);
        mappedTokens.add(expectedToken);
      }
    }

    const modeSets = new Map<string, Set<string>>();
    const modeDependencies = new Map<string, Map<string, Set<string>>>();
    const allowedRawRanges: OffsetRange[] = [];

    function auditModeDeclarations({
      baseDependencies,
      blockIds,
      mappedOnly,
      selector,
    }: {
      baseDependencies?: ReadonlyMap<string, ReadonlySet<string>>;
      blockIds: ReadonlySet<number>;
      mappedOnly: boolean;
      selector: string;
    }) {
      const counts = new Map<string, number>();
      const dependencies = new Map<string, Set<string>>();
      const tokens = new Set<string>();

      for (const declaration of parsed.declarations) {
        if (!blockIds.has(declaration.blockId)) continue;

        if (!mappedTokens.has(declaration.property)) {
          if (mappedOnly) {
            issues.push(
              createIssue(
                file.path,
                file.source,
                declaration.propertyOffset,
                "environment-accent-declaration-invalid",
                selector +
                  " may override only mapped colour-book tokens, not " +
                  declaration.property +
                  ".",
              ),
            );
          }
          continue;
        }

        const value = declaration.value.trim();
        const references = getVarReferences(value);

        counts.set(
          declaration.property,
          (counts.get(declaration.property) ?? 0) + 1,
        );
        tokens.add(declaration.property);
        dependencies.set(
          declaration.property,
          new Set(references.filter((token) => mappedTokens.has(token))),
        );

        allowedRawRanges.push({
          end: declaration.valueEnd,
          start: declaration.valueOffset,
        });

        if (!value) {
          issues.push(
            createIssue(
              file.path,
              file.source,
              declaration.valueOffset,
              "colour-token-value-empty",
              declaration.property + " must define a colour value.",
            ),
          );
          continue;
        }

        if (references.some((token) => !mappedTokens.has(token))) {
          issues.push(
            createIssue(
              file.path,
              file.source,
              declaration.valueOffset,
              "colour-token-reference-unmapped",
              declaration.property +
                " may reference only mapped colour-book tokens.",
            ),
          );
        }

        if (!isSingleColourValue(value, mappedTokens)) {
          issues.push(
            createIssue(
              file.path,
              file.source,
              declaration.valueOffset,
              "colour-token-value-invalid",
              declaration.property +
                " must be a single colour value or mapped colour reference.",
            ),
          );
        }
      }

      for (const [token, count] of counts) {
        if (count > 1) {
          issues.push(
            createIssue(
              file.path,
              file.source,
              0,
              "colour-token-duplicate",
              selector + " defines " + token + " more than once.",
            ),
          );
        }
      }

      // An override replaces its base definition on the same element, so a
      // cycle can only form through the tokens the cascade actually resolves.
      const effectiveDependencies = new Map(baseDependencies ?? []);
      for (const [token, references] of dependencies) {
        effectiveDependencies.set(token, references);
      }

      for (const token of getCyclicColourTokens(effectiveDependencies)) {
        issues.push(
          createIssue(
            file.path,
            file.source,
            0,
            "colour-token-cycle",
            selector +
              " contains a cyclic colour-token dependency at " +
              token +
              ".",
          ),
        );
      }

      return { dependencies, tokens };
    }

    for (const selector of [":root", ".dark"]) {
      const blocks = parsed.blocks.filter(
        (block) =>
          block.depth === 0 && normalizeSelector(block.selector) === selector,
      );

      if (blocks.length !== 1) {
        issues.push(
          createIssue(
            file.path,
            file.source,
            blocks[0]?.selectorOffset ?? 0,
            "colour-mode-block-count",
            "globals.css must contain exactly one top-level " +
              selector +
              " block.",
          ),
        );
      }

      const { dependencies, tokens } = auditModeDeclarations({
        blockIds: new Set(blocks.map((block) => block.id)),
        mappedOnly: false,
        selector,
      });

      modeSets.set(selector, tokens);
      modeDependencies.set(selector, dependencies);
    }

    const accentBlocks = new Map<
      string,
      { dark: CssBlock[]; light: CssBlock[] }
    >();

    for (const block of parsed.blocks) {
      const selector = normalizeSelector(block.selector);
      if (!selector.includes(environmentAccentAttribute)) continue;

      const match = environmentAccentSelectorPattern.exec(selector);
      if (block.depth !== 0 || !match?.[2]) {
        issues.push(
          createIssue(
            file.path,
            file.source,
            block.selectorOffset,
            "environment-accent-selector-invalid",
            "Environment accents must be top-level " +
              ':root[data-environment-accent="<name>"] or ' +
              ':root.dark[data-environment-accent="<name>"] blocks.',
          ),
        );
        continue;
      }

      const accent = accentBlocks.get(match[2]) ?? { dark: [], light: [] };
      (match[1] ? accent.dark : accent.light).push(block);
      accentBlocks.set(match[2], accent);
    }

    for (const [name, accent] of [...accentBlocks].sort(([left], [right]) =>
      left.localeCompare(right),
    )) {
      const accentTokens = new Map<string, Set<string>>();

      for (const [mode, blocks] of [
        [":root", accent.light],
        [".dark", accent.dark],
      ] as const) {
        const selector =
          (mode === ".dark" ? ":root.dark" : ":root") +
          "[" +
          environmentAccentAttribute +
          '="' +
          name +
          '"]';

        if (blocks.length !== 1) {
          issues.push(
            createIssue(
              file.path,
              file.source,
              blocks[0]?.selectorOffset ?? 0,
              "environment-accent-block-count",
              "globals.css must contain exactly one " + selector + " block.",
            ),
          );
        }

        accentTokens.set(
          mode,
          auditModeDeclarations({
            baseDependencies: modeDependencies.get(mode) ?? new Map(),
            blockIds: new Set(blocks.map((block) => block.id)),
            mappedOnly: true,
            selector,
          }).tokens,
        );
      }

      const lightTokens = accentTokens.get(":root") ?? new Set<string>();
      const darkTokens = accentTokens.get(".dark") ?? new Set<string>();
      for (const token of [
        ...new Set([...lightTokens, ...darkTokens]),
      ].sort()) {
        if (lightTokens.has(token) && darkTokens.has(token)) continue;

        issues.push(
          createIssue(
            file.path,
            file.source,
            0,
            "environment-accent-mode-drift",
            "Environment accent " +
              name +
              " must override " +
              token +
              " in both light and dark modes.",
          ),
        );
      }
    }

    addSetParityIssues({
      actual: modeSets.get(":root") ?? new Set(),
      actualLabel: ":root",
      expected: mappedTokens,
      issues,
      path: file.path,
      source: file.source,
    });
    addSetParityIssues({
      actual: modeSets.get(".dark") ?? new Set(),
      actualLabel: ".dark",
      expected: mappedTokens,
      issues,
      path: file.path,
      source: file.source,
    });
    addSetParityIssues({
      actual: registryTokens,
      actualLabel: "colour-book registry",
      expected: mappedTokens,
      issues,
      path: registryPath,
      source: "",
    });

    for (const specimen of registry) {
      const classTokens = getRegistryClassTokens(
        specimen.className,
        mappedTokens,
      );
      const declaredTokens = new Set(specimen.tokens);

      for (const token of declaredTokens) {
        if (classTokens.has(token)) continue;
        issues.push(
          createIssue(
            registryPath,
            "",
            0,
            "colour-registry-class-token-missing",
            specimen.labelKey +
              " declares " +
              token +
              " but its classes do not use it.",
          ),
        );
      }

      for (const token of classTokens) {
        if (declaredTokens.has(token)) continue;
        issues.push(
          createIssue(
            registryPath,
            "",
            0,
            "colour-registry-class-token-extra",
            specimen.labelKey + " uses " + token + " but does not declare it.",
          ),
        );
      }
    }

    for (const { file: cssFile, parsed: css } of parsedCssFiles) {
      const ranges =
        cssFile.path === file.path ? allowedRawRanges : ([] as OffsetRange[]);

      for (const declaration of css.declarations) {
        const maskedValue = maskCssUrls(
          maskCss(declaration.value, { strings: true }),
        );

        for (const occurrence of findRawColourOccurrences(maskedValue, {
          named: true,
        })) {
          const absoluteOffset = declaration.valueOffset + occurrence.index;
          if (isOffsetAllowed(absoluteOffset, ranges)) continue;

          issues.push(
            createIssue(
              cssFile.path,
              cssFile.source,
              absoluteOffset,
              "raw-css-colour",
              "Raw CSS colour " +
                JSON.stringify(occurrence.value) +
                " is allowed only in mapped :root/.dark token definitions.",
            ),
          );
        }

        const value = declaration.value.trim();
        if (declaration.property.startsWith("--")) {
          if (
            !declaration.property.startsWith("--color-") &&
            !mappedTokens.has(declaration.property) &&
            isExactSemanticVar(value, mappedTokens)
          ) {
            issues.push(
              createIssue(
                cssFile.path,
                cssFile.source,
                declaration.propertyOffset,
                "unregistered-colour-token",
                declaration.property +
                  " aliases a mapped colour but is not registered in @theme inline.",
              ),
            );
          }
          if (isColourComposition(value)) {
            const problem = auditSemanticVisualValue(
              "backgroundImage",
              value,
              mappedTokens,
              cssCustomProperties,
            );
            if (problem) {
              issues.push(
                createIssue(
                  cssFile.path,
                  cssFile.source,
                  declaration.valueOffset,
                  problem === "unmapped"
                    ? "unmapped-css-token"
                    : "unsemantic-css-colour",
                  "Custom properties may not hide unaudited colour compositions.",
                ),
              );
            }
          }
          continue;
        }

        if (
          !isVisualPropertyName(declaration.property) &&
          !isColourComposition(value)
        ) {
          continue;
        }

        const references = getVarReferences(value);
        const problem = auditSemanticVisualValue(
          declaration.property,
          value,
          mappedTokens,
          cssCustomProperties,
        );

        if (problem) {
          issues.push(
            createIssue(
              cssFile.path,
              cssFile.source,
              declaration.valueOffset,
              problem === "unmapped"
                ? "unmapped-css-token"
                : problem === "dynamic"
                  ? "dynamic-colour-value"
                  : "unsemantic-css-colour",
              problem === "unmapped"
                ? "CSS colour slots may reference only mapped colour tokens."
                : problem === "dynamic"
                  ? "Dynamic CSS colour values are forbidden."
                  : "Visual CSS declarations must follow the property grammar.",
            ),
          );
        } else if (
          references.length === 0 &&
          isColourOnlyPropertyName(declaration.property) &&
          !isAllowedVisualValue(declaration.property, value, mappedTokens)
        ) {
          issues.push(
            createIssue(
              cssFile.path,
              cssFile.source,
              declaration.valueOffset,
              "unsemantic-css-colour",
              "Visual CSS declarations must use a mapped semantic token.",
            ),
          );
        }
      }

      auditStaticClassText(
        cssFile.path,
        cssFile.source,
        maskCss(cssFile.source, { strings: true }),
        0,
        issues,
      );
    }
  }

  const fatalCounts = new Map<string, number>();

  for (const file of normalizedFiles) {
    if (/\.[cm]?[jt]sx?$/.test(file.path)) {
      auditTypeScriptSource({
        customProperties: cssCustomProperties,
        fatalCounts,
        file,
        issues,
        mappedTokens,
      });
    } else if (file.path.endsWith(".svg")) {
      auditSvgSource(file, mappedTokens, issues);
    }
  }

  if (requireFatalErrorFallback) {
    for (const [index, fallback] of fatalFallbacks.entries()) {
      const count = fatalCounts.get(String(index)) ?? 0;

      if (count !== 1) {
        issues.push(
          createIssue(
            fatalErrorPath,
            "",
            0,
            "fatal-colour-fallback-count",
            "Expected exactly one " +
              fallback.element +
              " " +
              fallback.property +
              " fallback using " +
              JSON.stringify(fallback.value) +
              "; received " +
              count +
              ".",
          ),
        );
      }
    }
  }

  const uniqueIssues = new Map<string, ColourPolicyIssue>();
  for (const issue of issues) {
    const key = [
      issue.path,
      issue.line,
      issue.column,
      issue.code,
      issue.message,
    ].join(":");
    uniqueIssues.set(key, issue);
  }

  return [...uniqueIssues.values()].sort(
    (left, right) =>
      left.path.localeCompare(right.path) ||
      left.line - right.line ||
      left.column - right.column ||
      left.code.localeCompare(right.code) ||
      left.message.localeCompare(right.message),
  );
}
