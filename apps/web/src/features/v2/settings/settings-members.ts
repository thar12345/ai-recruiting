import {
  sampleSettingsConflictEmail,
  sampleSettingsFailEmail,
  type SampleMember,
} from "../sample-data/settings";
import { simulateSampleRequest } from "../sample-data/simulate";

export type MemberOutcome =
  | "added"
  | "alreadyActive"
  | "reactivated"
  | "revoked"
  | "invalidEmail"
  | "conflict"
  | "lastActive"
  | "unavailable";

/** The members on the list and the emails whose access was removed earlier. */
export type MemberList = Readonly<{
  members: readonly SampleMember[];
  revoked: readonly string[];
}>;

export type MemberResult = Readonly<{
  outcome: MemberOutcome;
  list: MemberList;
}>;

const maximumEmailLength = 254;
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;

export function normaliseEmail(input: string): string {
  return input.trim().toLowerCase();
}

/** The normalised email, or null when it cannot be a Google email address. */
export function validateMemberEmail(input: string): string | null {
  const email = normaliseEmail(input);

  return email.length <= maximumEmailLength && emailPattern.test(email)
    ? email
    : null;
}

/** An outcome that is a problem to fix, announced as an alert. */
export function isMemberFailure(outcome: MemberOutcome): boolean {
  return (
    outcome === "invalidEmail" ||
    outcome === "conflict" ||
    outcome === "lastActive" ||
    outcome === "unavailable"
  );
}

/**
 * Stands in for the add-member request. Two emails reach the error outcomes on
 * purpose (`sampleSettingsFailEmail`, `sampleSettingsConflictEmail`); an email
 * removed earlier is restored; any other valid email is added.
 */
export async function addMember(
  list: MemberList,
  input: string,
): Promise<MemberResult> {
  const email = validateMemberEmail(input);

  if (email === null) return { outcome: "invalidEmail", list };

  try {
    await simulateSampleRequest(null, {
      fail: email === sampleSettingsFailEmail,
    });
  } catch {
    return { outcome: "unavailable", list };
  }

  if (email === sampleSettingsConflictEmail) {
    return { outcome: "conflict", list };
  }

  if (list.members.some((member) => member.email === email)) {
    return { outcome: "alreadyActive", list };
  }

  const added: SampleMember = { email, addedAt: null };
  const wasRevoked = list.revoked.includes(email);

  return {
    outcome: wasRevoked ? "reactivated" : "added",
    list: {
      members: [...list.members, added],
      revoked: list.revoked.filter((revoked) => revoked !== email),
    },
  };
}

/**
 * Stands in for the remove-member request. The final active member is never
 * removed, and an email already gone from the list is a conflict.
 */
export async function removeMember(
  list: MemberList,
  email: string,
): Promise<MemberResult> {
  if (list.members.length <= 1) return { outcome: "lastActive", list };

  await simulateSampleRequest(null);

  if (!list.members.some((member) => member.email === email)) {
    return { outcome: "conflict", list };
  }

  return {
    outcome: "revoked",
    list: {
      members: list.members.filter((member) => member.email !== email),
      revoked: [...list.revoked, email],
    },
  };
}
