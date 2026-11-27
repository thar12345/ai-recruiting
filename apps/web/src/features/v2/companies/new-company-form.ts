import {
  sampleCompanyCreationFailures,
  type SampleCompanyCard,
} from "../sample-data/companies";

export type SampleCompanyCreationError =
  | "invalid"
  | "duplicate"
  | "forbidden"
  | "inactive"
  | "conflict"
  | "unavailable";

export type SampleCompanyField = "name" | "domain";

export type SampleCompanyCreationOutcome =
  | Readonly<{ ok: true; card: SampleCompanyCard }>
  | Readonly<{
      ok: false;
      code: SampleCompanyCreationError;
      fields: readonly SampleCompanyField[];
    }>;

const maximumNameLength = 200;
const maximumDomainLength = 253;
const boundaryWhitespacePattern = /^\s+|\s+$/gu;
const whitespaceRunPattern = /\s+/gu;
const controlPattern = /[\u0000-\u001f\u007f-\u009f]/u;
const domainLabelPattern = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u;

/** The trimmed, single-line name, or null when it is blank, too long or has control characters. */
export function normalizeSampleCompanyName(value: string): string | null {
  const name = value
    .normalize("NFKC")
    .replaceAll(boundaryWhitespacePattern, "")
    .replaceAll(whitespaceRunPattern, " ");

  if (
    name === "" ||
    name.length > maximumNameLength ||
    controlPattern.test(name)
  ) {
    return null;
  }

  return name;
}

function isIpv4Literal(hostname: string): boolean {
  const labels = hostname.split(".");

  return (
    labels.length === 4 && labels.every((label) => /^\d{1,3}$/u.test(label))
  );
}

/**
 * The lower-case hostname, or null when it is not one. This mirrors the rule
 * the current app applies: a hostname with at least two labels, never a URL,
 * a path, an address with an at sign or an IPv4 address.
 */
export function normalizeSampleCompanyDomain(value: string): string | null {
  const domain = value
    .normalize("NFKC")
    .replaceAll(boundaryWhitespacePattern, "")
    .toLowerCase();
  const labels = domain.split(".");

  if (
    domain === "" ||
    domain.length > maximumDomainLength ||
    /\s/u.test(domain) ||
    controlPattern.test(domain) ||
    /[:/\\@]/u.test(domain) ||
    labels.length < 2 ||
    labels.some(
      (label) => label.length > 63 || !domainLabelPattern.test(label),
    ) ||
    isIpv4Literal(domain)
  ) {
    return null;
  }

  return domain;
}

/** A blank domain is allowed: it is optional. */
export function isValidSampleCompanyDomain(value: string): boolean {
  return (
    value.replaceAll(boundaryWhitespacePattern, "") === "" ||
    normalizeSampleCompanyDomain(value) !== null
  );
}

function comparableName(name: string): string {
  return name.toLowerCase();
}

/**
 * What creating a company would do, decided in the browser. `existingCards`
 * are the cards on screen, so a company that is not shown cannot clash.
 */
export function sampleCompanyCreationOutcome(
  input: Readonly<{ name: string; domain: string }>,
  existingCards: readonly SampleCompanyCard[],
): SampleCompanyCreationOutcome {
  const name = normalizeSampleCompanyName(input.name);
  const blankDomain =
    input.domain.replaceAll(boundaryWhitespacePattern, "") === "";
  const domain = blankDomain
    ? null
    : normalizeSampleCompanyDomain(input.domain);
  const invalidFields: SampleCompanyField[] = [
    ...(name === null ? (["name"] as const) : []),
    ...(!blankDomain && domain === null ? (["domain"] as const) : []),
  ];

  if (name === null || invalidFields.length > 0) {
    return { ok: false, code: "invalid", fields: invalidFields };
  }

  const duplicateFields: SampleCompanyField[] = [
    ...(existingCards.some(
      (card) => comparableName(card.name) === comparableName(name),
    )
      ? (["name"] as const)
      : []),
    ...(domain !== null && existingCards.some((card) => card.domain === domain)
      ? (["domain"] as const)
      : []),
  ];

  if (duplicateFields.length > 0) {
    return { ok: false, code: "duplicate", fields: duplicateFields };
  }

  const failure =
    domain === null ? undefined : sampleCompanyCreationFailures[domain];

  if (failure !== undefined) {
    return { ok: false, code: failure, fields: [] };
  }

  return {
    ok: true,
    card: {
      key: `created-${comparableName(name)}`,
      companyId: null,
      name,
      domain,
      logoSrc: null,
      setup: "settingUp",
      connector: { state: "none" },
      brain: null,
      slackChannel: null,
      size: null,
    },
  };
}

/** Whether a card's name or domain contains what was typed, ignoring case. */
export function matchesCompanySearch(
  card: SampleCompanyCard,
  query: string,
): boolean {
  const needle = query.replaceAll(boundaryWhitespacePattern, "").toLowerCase();

  return (
    needle === "" ||
    card.name.toLowerCase().includes(needle) ||
    (card.domain?.includes(needle) ?? false)
  );
}
