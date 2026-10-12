export const trainingUseValues = ["allowed", "denied", "unknown"] as const;
export type TrainingUse = (typeof trainingUseValues)[number];

/** Why a policy was recorded; `onboarding_clause` is written by Company creation. */
export const dataUseBasisCodes = [
  "onboarding_clause",
  "contract_amendment",
  "client_instruction",
  "correction",
] as const;
export type DataUseBasisCode = (typeof dataUseBasisCodes)[number];

export const maximumDataUseDocumentReferenceLength = 500;
export const maximumDataUseNoteLength = 2000;

const earliestEffectiveFrom = Date.UTC(2000, 0, 1);
const calendarDayPattern = /^(\d{4})-(\d{2})-(\d{2})$/u;
const controlCharacterPattern =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;
const lineBreakPattern = /[\n\r\u2028\u2029]/u;

export type CompanyDataUsePolicyInput = Readonly<{
  basisCode: unknown;
  documentReference: unknown;
  effectiveFrom: unknown;
  note: unknown;
  trainingUse: unknown;
}>;

export type NormalizedCompanyDataUsePolicy = Readonly<{
  basisCode: DataUseBasisCode;
  documentReference: string | null;
  effectiveFrom: Date;
  note: string | null;
  trainingUse: TrainingUse;
}>;

export type CompanyDataUsePolicyValidationCode =
  | "invalid_basis_code"
  | "invalid_document_reference"
  | "invalid_effective_from"
  | "invalid_note"
  | "invalid_training_use";

export type CompanyDataUsePolicyValidationResult =
  | Readonly<{ ok: true; value: NormalizedCompanyDataUsePolicy }>
  | Readonly<{ code: CompanyDataUsePolicyValidationCode; ok: false }>;

export function isTrainingUse(value: unknown): value is TrainingUse {
  return trainingUseValues.some((candidate) => candidate === value);
}

export function isDataUseBasisCode(value: unknown): value is DataUseBasisCode {
  return dataUseBasisCodes.some((candidate) => candidate === value);
}

function optionalText(
  value: unknown,
  maximumLength: number,
  allowLineBreaks: boolean,
): { ok: true; value: string | null } | { ok: false } {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const text = value.normalize("NFC").trim();
  if (text === "") return { ok: true, value: null };
  if (
    text.length > maximumLength ||
    controlCharacterPattern.test(text) ||
    (!allowLineBreaks && lineBreakPattern.test(text))
  )
    return { ok: false };
  return { ok: true, value: text };
}

/**
 * A calendar day (`YYYY-MM-DD`) is read as the start of that UTC day. A policy
 * cannot start in the future or before 2000, which keeps the stored history a
 * record of what was true when it was written.
 */
function parseEffectiveFrom(value: unknown, now: Date): Date | null {
  if (typeof value !== "string") return null;
  const match = calendarDayPattern.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day ||
    parsed.getTime() < earliestEffectiveFrom ||
    parsed.getTime() > now.getTime()
  )
    return null;
  return parsed;
}

/** Validate and canonicalize a Member-recorded Company data-use policy. */
export function normalizeCompanyDataUsePolicyInput(
  input: CompanyDataUsePolicyInput,
  now: Date,
): CompanyDataUsePolicyValidationResult {
  if (!isTrainingUse(input.trainingUse))
    return { code: "invalid_training_use", ok: false };
  if (!isDataUseBasisCode(input.basisCode))
    return { code: "invalid_basis_code", ok: false };
  const documentReference = optionalText(
    input.documentReference,
    maximumDataUseDocumentReferenceLength,
    false,
  );
  if (!documentReference.ok)
    return { code: "invalid_document_reference", ok: false };
  const effectiveFrom = parseEffectiveFrom(input.effectiveFrom, now);
  if (effectiveFrom === null)
    return { code: "invalid_effective_from", ok: false };
  const note = optionalText(input.note, maximumDataUseNoteLength, true);
  if (!note.ok) return { code: "invalid_note", ok: false };
  return {
    ok: true,
    value: Object.freeze({
      basisCode: input.basisCode,
      documentReference: documentReference.value,
      effectiveFrom,
      note: note.value,
      trainingUse: input.trainingUse,
    }),
  };
}
