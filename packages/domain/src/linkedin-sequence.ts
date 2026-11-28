import {
  campaignVariableNames,
  isRegisteredCampaignVariable,
  matchCampaignVariableTokens,
  type CampaignVariableName,
} from "./campaign-copy/policy.ts";

// Observed HeyReach draft limits in UTF-16 units. Delivery admission must also
// enforce any lower limit of the actual sender.
export const linkedInConnectionNoteMaximumCharacters = 300;
export const linkedInRecruitingMessageMaximumCharacters = 8_000;

export type LinkedInSequenceCopy = Readonly<{
  connectionNote: string;
  recruitingMessage: string;
}>;
export type LinkedInSequenceField = keyof LinkedInSequenceCopy;
export type LinkedInSequenceValues = Readonly<
  Partial<Record<CampaignVariableName, string | null>>
>;
export type LinkedInSequenceRefusal = Readonly<{
  field: LinkedInSequenceField;
}> &
  (
    | Readonly<{ code: "empty" | "markup_refused" | "variable_malformed" }>
    | Readonly<{
        code: "too_long";
        characterCount: number;
        maximumCharacters: number;
      }>
    | Readonly<{
        code: "variable_unregistered";
        token: string;
        registeredVariables: readonly CampaignVariableName[];
      }>
    | Readonly<{
        code: "variable_missing" | "variable_invalid";
        token: CampaignVariableName;
      }>
  );
export type LinkedInSequenceRenderResult =
  | Readonly<{ ok: true; copy: LinkedInSequenceCopy }>
  | Readonly<{ ok: false; refusals: readonly LinkedInSequenceRefusal[] }>;

const fields = ["connectionNote", "recruitingMessage"] as const;
const markup = /<\/?[a-z][^>]*>|<!--[\s\S]*?-->/iu;
const braces = /[{}]/u;

function validateField(
  field: LinkedInSequenceField,
  text: string,
): LinkedInSequenceRefusal[] {
  const refusals: LinkedInSequenceRefusal[] = [];
  const maximumCharacters =
    field === "connectionNote"
      ? linkedInConnectionNoteMaximumCharacters
      : linkedInRecruitingMessageMaximumCharacters;
  if (text.trim().length === 0) refusals.push({ code: "empty", field });
  if (text.length > maximumCharacters) {
    refusals.push({
      characterCount: text.length,
      code: "too_long",
      field,
      maximumCharacters,
    });
  }
  if (markup.test(text)) refusals.push({ code: "markup_refused", field });
  return refusals;
}

export function validateLinkedInSequenceCopy(
  copy: LinkedInSequenceCopy,
): readonly LinkedInSequenceRefusal[] {
  const refusals: LinkedInSequenceRefusal[] = [];
  for (const field of fields) {
    refusals.push(...validateField(field, copy[field]));
    let remaining = copy[field];
    for (const token of new Set(matchCampaignVariableTokens(copy[field]))) {
      if (!isRegisteredCampaignVariable(token)) {
        refusals.push({
          code: "variable_unregistered",
          field,
          registeredVariables: campaignVariableNames,
          token,
        });
      }
      remaining = remaining.replaceAll(token, "");
    }
    if (braces.test(remaining)) {
      refusals.push({ code: "variable_malformed", field });
    }
  }
  return Object.freeze(refusals);
}

export function renderLinkedInSequenceCopy(
  copy: LinkedInSequenceCopy,
  values: LinkedInSequenceValues,
): LinkedInSequenceRenderResult {
  const refusals = [...validateLinkedInSequenceCopy(copy)];
  if (refusals.length > 0) return { ok: false, refusals };
  const rendered = { connectionNote: "", recruitingMessage: "" };
  for (const field of fields) {
    const replacements = new Map<CampaignVariableName, string>();
    for (const token of new Set(matchCampaignVariableTokens(copy[field]))) {
      if (!isRegisteredCampaignVariable(token)) continue;
      const value = values[token];
      if (value === undefined || value === null || value.trim().length === 0) {
        refusals.push({ code: "variable_missing", field, token });
      } else if (braces.test(value) || markup.test(value)) {
        refusals.push({ code: "variable_invalid", field, token });
      } else {
        replacements.set(token, value);
      }
    }
    // Callback substitution preserves literal '$' characters and expands once.
    rendered[field] = copy[field].replace(/\{[^{}]*\}/gu, (token) =>
      isRegisteredCampaignVariable(token)
        ? (replacements.get(token) ?? token)
        : token,
    );
    refusals.push(...validateField(field, rendered[field]));
  }
  return refusals.length > 0
    ? { ok: false, refusals: Object.freeze(refusals) }
    : { copy: Object.freeze(rendered), ok: true };
}
