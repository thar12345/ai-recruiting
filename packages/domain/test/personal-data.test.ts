import { describe, expect, it } from "vitest";

import {
  findPersonalDataMatches,
  findUnsafeEventValues,
} from "../src/index.js";

/**
 * Synthetic values that would match if they leaked. They exist so the guards are
 * proven to fire rather than proven to be quiet.
 */
const seededPersonalData = Object.freeze({
  credential: "xoxb-0000000000-synthetic-slack-token",
  email: "synthetic.candidate@example.com",
  phone: "+1 (415) 555-0139",
  profileUrl: "https://www.linkedin.com/in/synthetic-person",
});

describe("findUnsafeEventValues", () => {
  it("accepts an envelope of opaque identifiers and control values", () => {
    expect(
      findUnsafeEventValues({
        candidacyId: null,
        companyId: "5e0f1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b",
        correlationId: "3f1a5c7e-9b2d-4a6f-8c11-0d2e4f6a8b3c",
        eventType: "provena/outbox.scan.requested.v1",
        observedAt: "2026-08-31T12:00:00.000Z",
        payloadSha256:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        schemaVersion: 1,
        attemptCount: 3,
        suppressed: false,
      }),
    ).toEqual([]);
  });

  it("finds every seeded value, not just the first", () => {
    const findings = findUnsafeEventValues({
      candidate: {
        contact: {
          email: seededPersonalData.email,
          phone: seededPersonalData.phone,
        },
        profileUrl: seededPersonalData.profileUrl,
      },
      connection: { token: seededPersonalData.credential },
    });

    expect(findings).toEqual([
      { kind: "email_address", path: "candidate.contact.email" },
      { kind: "phone_number", path: "candidate.contact.phone" },
      { kind: "url", path: "candidate.profileUrl" },
      { kind: "credential", path: "connection.token" },
    ]);
  });

  it("reports the path and never the value", () => {
    const findings = findUnsafeEventValues({ to: seededPersonalData.email });
    expect(JSON.stringify(findings)).not.toContain("synthetic.candidate");
  });

  it("flags free text that matches no safe shape", () => {
    expect(
      findUnsafeEventValues({ note: "Spoke with Dana about the offer." }),
    ).toEqual([{ kind: "unclassified_value", path: "note" }]);
  });

  it("flags an unsafe object key as well as an unsafe value", () => {
    expect(findUnsafeEventValues({ "Recruiter Note": "ok" })).toEqual([
      { kind: "unclassified_value", path: "Recruiter Note" },
    ]);
  });
});

describe("findPersonalDataMatches", () => {
  it("finds personal data inside a log line", () => {
    const line = `dispatch failed for ${seededPersonalData.email} at ${seededPersonalData.profileUrl}`;
    expect(findPersonalDataMatches(line).map(({ kind }) => kind)).toEqual([
      "email_address",
      "url",
    ]);
  });

  it("leaves a redacted operational log line alone", () => {
    const line =
      "outbox publication failed correlation_id=3f1a5c7e-9b2d-4a6f-8c11-0d2e4f6a8b3c " +
      "error_code=transient_dependency attempt=3 observed_at=2026-08-31T12:00:00.000Z";
    expect(findPersonalDataMatches(line)).toEqual([]);
  });

  it("does not read a numeric identifier as a phone number", () => {
    expect(
      findPersonalDataMatches(
        "outbox_event_id=12345678-1234-4123-8123-123456789012",
      ),
    ).toEqual([]);
  });

  it("finds a bearer credential in an error message", () => {
    expect(
      findPersonalDataMatches(
        "provider rejected request headers authorization=Bearer abcd1234efgh5678",
      ).map(({ kind }) => kind),
    ).toEqual(["credential"]);
  });
});
