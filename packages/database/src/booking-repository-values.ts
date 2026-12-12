import type { BookingLinkTool, BookingProvider } from "@provena/application";

import {
  fail,
  normalizeUuidInput,
  readMember,
  readSingleRow,
} from "./triage-repository-values.ts";

// This package may not import @provena/contracts, so the closed sets are
// restated here. A Record over the union keeps each list exhaustive.
const providerNames: Readonly<Record<BookingProvider, BookingProvider>> = {
  calcom: "calcom",
  calendly: "calendly",
  google_calendar: "google_calendar",
};
const linkToolNames: Readonly<Record<BookingLinkTool, BookingLinkTool>> = {
  calcom: "calcom",
  calendly: "calendly",
  google_calendar: "google_calendar",
  other: "other",
};
const bookingProviders = Object.freeze(Object.values(providerNames));
const bookingLinkTools = Object.freeze(Object.values(linkToolNames));

/** The shape `private.calcom_envelope_is_valid` accepts for every provider. */
const envelopePattern =
  /^v1\.[0-9]{1,4}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,8192}$/u;

export function document(rows: unknown): unknown {
  return readSingleRow(rows, ["value"]).value;
}

export function identifier(value: string): string {
  const id = normalizeUuidInput(value);
  if (id === null) fail();
  return id;
}

export function nullableIdentifier(value: string | null): string | null {
  return value === null ? null : identifier(value);
}

export function hash(value: string): string {
  if (!/^[a-f0-9]{64}$/u.test(value)) fail();
  return value;
}

export function envelope(value: unknown): string {
  if (typeof value !== "string" || !envelopePattern.test(value)) fail();
  return value;
}

export function nullableEnvelope(value: unknown): string | null {
  return value === null ? null : envelope(value);
}

export function outcomeOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("outcome" in value))
    fail();
  return value.outcome;
}

/** A provider argument, refused before the database sees it. */
export function providerArgument(value: BookingProvider): BookingProvider {
  return readMember(value, bookingProviders);
}

export function readBookingProvider(value: unknown): BookingProvider {
  return readMember(value, bookingProviders);
}

export function readNullableBookingProvider(
  value: unknown,
): BookingProvider | null {
  return value === null ? null : readBookingProvider(value);
}

export function readNullableLinkTool(value: unknown): BookingLinkTool | null {
  return value === null ? null : readMember(value, bookingLinkTools);
}
