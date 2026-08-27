import {
  isArgumentElement,
  isDateElement,
  isNumberElement,
  isPluralElement,
  isPoundElement,
  isSelectElement,
  isStructurallySame,
  isTagElement,
  isTimeElement,
  parse,
  type MessageFormatElement,
} from "@formatjs/icu-messageformat-parser";

type FlatCatalog = {
  leafPaths: Set<string>;
  messages: Map<string, string>;
};

const reservedKeySegments = new Set(["__proto__", "constructor", "prototype"]);

function isNamespace(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeValue(value: unknown): string {
  if (value === null) {
    return "null";
  }

  if (Array.isArray(value)) {
    return "array";
  }

  return typeof value;
}

function stableSerialize(value: unknown): string {
  if (value === undefined) {
    return "undefined";
  }

  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
  }

  const entries = Object.entries(value)
    .filter(([key]) => key !== "location")
    .sort(([left], [right]) => left.localeCompare(right));

  return `{${entries
    .map(([key, child]) => `${JSON.stringify(key)}:${stableSerialize(child)}`)
    .join(",")}}`;
}

function flattenCatalog(
  locale: string,
  value: unknown,
  errors: string[],
  path: string[] = [],
  catalog: FlatCatalog = {
    leafPaths: new Set(),
    messages: new Map(),
  },
): FlatCatalog {
  const messagePath = path.join(".") || "<root>";

  if (typeof value === "string") {
    if (path.length === 0) {
      errors.push(`[${locale}] <root>: the catalog must be an object`);
      return catalog;
    }

    catalog.leafPaths.add(messagePath);

    if (value.trim().length === 0) {
      errors.push(`[${locale}] ${messagePath}: messages must not be empty`);
    } else {
      catalog.messages.set(messagePath, value);
    }

    return catalog;
  }

  if (!isNamespace(value)) {
    if (path.length > 0) {
      catalog.leafPaths.add(messagePath);
    }

    errors.push(
      `[${locale}] ${messagePath}: expected an object namespace or string message, received ${describeValue(value)}`,
    );
    return catalog;
  }

  const entries = Object.entries(value);

  if (entries.length === 0) {
    errors.push(`[${locale}] ${messagePath}: namespaces must not be empty`);
  }

  for (const [key, child] of entries) {
    if (key.length === 0 || key.includes(".") || reservedKeySegments.has(key)) {
      errors.push(
        `[${locale}] ${messagePath}: invalid message key segment ${JSON.stringify(key)}`,
      );
      continue;
    }

    flattenCatalog(locale, child, errors, [...path, key], catalog);
  }

  return catalog;
}

function getPluralCategories(
  locale: string,
  pluralType: Intl.PluralRulesOptions["type"],
): Set<string> {
  return new Set(
    new Intl.PluralRules(locale, { type: pluralType }).resolvedOptions()
      .pluralCategories,
  );
}

function createMessageStructure(
  elements: MessageFormatElement[],
  sharedPluralCategories: (
    pluralType: Intl.PluralRulesOptions["type"],
  ) => Set<string>,
): string {
  const structures: string[] = [];

  for (const element of elements) {
    if (isPluralElement(element)) {
      const options = Object.entries(element.options);
      const exactOptions = options
        .filter(([selector]) => selector.startsWith("="))
        .map(
          ([selector, option]) =>
            `${selector}:${createMessageStructure(option.value, sharedPluralCategories)}`,
        )
        .sort();
      const sharedCategories = sharedPluralCategories(element.pluralType);
      const namedOptions = options
        .filter(
          ([selector]) =>
            !selector.startsWith("=") && sharedCategories.has(selector),
        )
        .map(
          ([selector, option]) =>
            `${selector}:${createMessageStructure(option.value, sharedPluralCategories)}`,
        )
        .sort();

      structures.push(
        `plural(${element.value},${element.pluralType},offset=${element.offset},exact=[${exactOptions.join("|")}],named=[${namedOptions.join("|")}])`,
      );
    } else if (isSelectElement(element)) {
      const options = Object.entries(element.options)
        .map(
          ([selector, option]) =>
            `${selector}:${createMessageStructure(option.value, sharedPluralCategories)}`,
        )
        .sort();

      structures.push(
        `select(${element.value},options=[${options.join("|")}])`,
      );
    } else if (isTagElement(element)) {
      structures.push(
        `tag(${element.value},children=${createMessageStructure(element.children, sharedPluralCategories)})`,
      );
    } else if (isArgumentElement(element)) {
      structures.push(`argument(${element.value})`);
    } else if (isNumberElement(element)) {
      structures.push(
        `number(${element.value},style=${stableSerialize(element.style)})`,
      );
    } else if (isDateElement(element)) {
      structures.push(
        `date(${element.value},style=${stableSerialize(element.style)})`,
      );
    } else if (isTimeElement(element)) {
      structures.push(
        `time(${element.value},style=${stableSerialize(element.style)})`,
      );
    } else if (isPoundElement(element)) {
      structures.push("pound");
    }
  }

  return `[${structures.sort().join("|")}]`;
}

function validatePluralCategories(
  locale: string,
  messagePath: string,
  elements: MessageFormatElement[],
  errors: string[],
): void {
  for (const element of elements) {
    if (isPluralElement(element)) {
      let allowedCategories: Set<string>;

      try {
        allowedCategories = getPluralCategories(locale, element.pluralType);
      } catch {
        errors.push(
          `[${locale}] ${messagePath}: locale cannot be used for plural rules`,
        );
        return;
      }

      const unsupportedCategories = Object.keys(element.options)
        .filter(
          (selector) =>
            !selector.startsWith("=") && !allowedCategories.has(selector),
        )
        .sort();

      if (unsupportedCategories.length > 0) {
        errors.push(
          `[${locale}] ${messagePath}: unsupported ${element.pluralType} plural categories (${unsupportedCategories.join(", ")})`,
        );
      }

      for (const option of Object.values(element.options)) {
        validatePluralCategories(locale, messagePath, option.value, errors);
      }
    } else if (isSelectElement(element)) {
      for (const option of Object.values(element.options)) {
        validatePluralCategories(locale, messagePath, option.value, errors);
      }
    } else if (isTagElement(element)) {
      validatePluralCategories(locale, messagePath, element.children, errors);
    }
  }
}

function compareMessageStructure(
  reference: MessageFormatElement[],
  candidate: MessageFormatElement[],
  referenceLocale: string,
  candidateLocale: string,
): string | undefined {
  try {
    const result = isStructurallySame(reference, candidate);

    if (!result.success) {
      return result.error?.message ?? "message arguments differ";
    }
  } catch (error) {
    return error instanceof Error ? error.message : "message arguments differ";
  }

  const sharedPluralCategories = (
    pluralType: Intl.PluralRulesOptions["type"],
  ) => {
    try {
      const referenceCategories = getPluralCategories(
        referenceLocale,
        pluralType,
      );

      return new Set(
        [...getPluralCategories(candidateLocale, pluralType)].filter(
          (category) => referenceCategories.has(category),
        ),
      );
    } catch {
      return new Set(["other"]);
    }
  };
  const referenceControls = createMessageStructure(
    reference,
    sharedPluralCategories,
  );
  const candidateControls = createMessageStructure(
    candidate,
    sharedPluralCategories,
  );

  if (referenceControls !== candidateControls) {
    return `control flow differs: ${referenceControls} vs ${candidateControls}`;
  }

  return undefined;
}

export function validateCatalogContract(
  referenceLocale: string,
  catalogs: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  const flattened = new Map<string, FlatCatalog>();
  const parsed = new Map<string, Map<string, MessageFormatElement[]>>();

  if (!(referenceLocale in catalogs)) {
    return [`[${referenceLocale}] <root>: reference catalog is missing`];
  }

  for (const locale of Object.keys(catalogs).sort()) {
    const catalog = flattenCatalog(locale, catalogs[locale], errors);
    const parsedMessages = new Map<string, MessageFormatElement[]>();

    flattened.set(locale, catalog);

    for (const [messagePath, message] of catalog.messages) {
      try {
        const ast = parse(message);

        parsedMessages.set(messagePath, ast);
        validatePluralCategories(locale, messagePath, ast, errors);
      } catch (error) {
        const reason =
          error instanceof Error ? error.message : "invalid ICU syntax";
        errors.push(
          `[${locale}] ${messagePath}: invalid ICU message (${reason})`,
        );
      }
    }

    parsed.set(locale, parsedMessages);
  }

  const referenceCatalog = flattened.get(referenceLocale) ?? {
    leafPaths: new Set<string>(),
    messages: new Map<string, string>(),
  };
  const referencePaths = [...referenceCatalog.leafPaths].sort();

  for (const locale of [...flattened.keys()].sort()) {
    if (locale === referenceLocale) {
      continue;
    }

    const candidateCatalog = flattened.get(locale) ?? {
      leafPaths: new Set<string>(),
      messages: new Map<string, string>(),
    };
    const candidatePaths = [...candidateCatalog.leafPaths].sort();

    for (const messagePath of referencePaths) {
      if (!candidateCatalog.leafPaths.has(messagePath)) {
        errors.push(`[${locale}] ${messagePath}: message is missing`);
      }
    }

    for (const messagePath of candidatePaths) {
      if (!referenceCatalog.leafPaths.has(messagePath)) {
        errors.push(`[${locale}] ${messagePath}: unexpected message`);
      }
    }

    const referenceAst = parsed.get(referenceLocale) ?? new Map();
    const candidateAst = parsed.get(locale) ?? new Map();

    for (const messagePath of referenceCatalog.messages.keys()) {
      const referenceMessage = referenceAst.get(messagePath);
      const candidateMessage = candidateAst.get(messagePath);

      if (!referenceMessage || !candidateMessage) {
        continue;
      }

      const difference = compareMessageStructure(
        referenceMessage,
        candidateMessage,
        referenceLocale,
        locale,
      );

      if (difference) {
        errors.push(`[${locale}] ${messagePath}: ${difference}`);
      }
    }
  }

  return errors.sort();
}
