// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  interviewSample,
  interviewWaitingSample,
} from "@/features/v2/sample-data/chat/interview";

import { resolveV2ChatPart } from "../validate";
import { interviewSchema } from "./schema";

function unsupported(data: unknown) {
  return resolveV2ChatPart({ kind: "interview", data }).status;
}

describe("interviewSchema", () => {
  it("accepts a booked and a waiting interview", () => {
    expect(interviewSchema.safeParse(interviewSample).success).toBe(true);
    expect(interviewSchema.safeParse(interviewWaitingSample).success).toBe(
      true,
    );
  });

  it("fails closed on a booking link that could leave the preview", () => {
    for (const bookingUrl of [
      "http://cal.example/provena-sample/lena-vogt",
      "https://cal.com/provena-sample/lena-vogt",
      "https://example.com/provena-sample/lena-vogt",
      "https://cal.example.evil.com/provena-sample/lena-vogt",
      "javascript:alert(1)",
      "not a link",
    ]) {
      expect(unsupported({ ...interviewSample, bookingUrl }), bookingUrl).toBe(
        "unsupported",
      );
    }
  });

  it("fails closed on a time that ends before it starts or an unknown zone", () => {
    expect(
      unsupported({
        ...interviewSample,
        endsAt:
          interviewSample.status === "booked" ? interviewSample.startsAt : 0,
      }),
    ).toBe("unsupported");
    expect(unsupported({ ...interviewSample, timeZone: "Mars/Base" })).toBe(
      "unsupported",
    );
  });

  it("fails closed when a state is missing the field only it has", () => {
    expect(unsupported({ ...interviewSample, interviewer: undefined })).toBe(
      "unsupported",
    );
    expect(
      unsupported({ ...interviewWaitingSample, reminderProposalId: undefined }),
    ).toBe("unsupported");
    expect(unsupported({ ...interviewSample, status: "cancelled" })).toBe(
      "unsupported",
    );
  });
});
