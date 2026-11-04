import { describe, expect, it, vi } from "vitest";
import {
  campaignVariableNames,
  sendingCopyConformanceCases,
  sendingCopyConformanceContext,
  type CampaignBodyModel,
} from "@provena/domain";
import {
  resolveCampaignBodyModel,
  resolveCampaignText,
  serializeProviderCampaign,
  type CampaignBodySanitizerPort,
  type ProviderCampaignCopyInput,
} from "../../src/index.js";

const fallbackBody = "<p>One more thought.</p>";
const fallbackModel: CampaignBodyModel = [
  {
    kind: "paragraph",
    children: [{ kind: "text", text: "One more thought." }],
  },
];
const sanitizer: CampaignBodySanitizerPort = {
  sanitizeBody: (body) => {
    const fixture = sendingCopyConformanceCases.find(
      (entry) => entry.source === body,
    );
    if (fixture !== undefined)
      return {
        ok: true,
        html: fixture.source,
        model: fixture.model,
        links: [],
        variables: campaignVariableNames,
      };
    if (body === fallbackBody)
      return {
        ok: true,
        html: body,
        model: fallbackModel,
        links: [],
        variables: [],
      };
    return { ok: false, refusals: [{ code: "body_empty" }] };
  },
};
const closing = "<p>Priya Nair<br />Talent Partner @ Warp &amp; Co</p>";
function input(source = fallbackBody): ProviderCampaignCopyInput {
  return {
    versionId: "version-one",
    roleTitle: sendingCopyConformanceContext.roleTitle,
    sender: { ...sendingCopyConformanceContext, inboxId: "mailbox-one" },
    steps: [
      {
        id: "step-one",
        position: 1,
        dayOffset: 0,
        subject: "A {role_title} for {first_name}",
        body: source,
      },
      {
        id: "step-two",
        position: 2,
        dayOffset: 3,
        subject: null,
        body: fallbackBody,
      },
      {
        id: "step-three",
        position: 3,
        dayOffset: 7,
        subject: null,
        body: fallbackBody,
      },
    ],
  };
}
async function serialized(source: ProviderCampaignCopyInput, port = sanitizer) {
  const result = await serializeProviderCampaign(source, port);
  if (!result.ok)
    throw new Error(`Unexpected serializer refusal: ${result.code}`);
  return result.value;
}

describe("shared preview resolution", () => {
  const values = {
    "{first_name}": "Sample",
    "{sender_first_name}": "Priya",
    "{sender_title}": "Talent Partner",
    "{role_title}": "Senior SDR",
    "{company_name}": "Warp & Co",
  };
  it("leaves an unknown unsaved preview token visible and substitutes only once", () => {
    expect(
      resolveCampaignText("Hi {first_name}; {unknown}", {
        ...values,
        "{first_name}": "{company_name}",
      }),
    ).toBe("Hi {company_name}; {unknown}");
  });
  it("does not change the input document or resolve a stored href", () => {
    const fixture = sendingCopyConformanceCases[1];
    if (fixture === undefined) throw new Error("Fixture missing");
    const before = JSON.stringify(fixture.model);
    const resolved = resolveCampaignBodyModel(fixture.model, values);
    expect(JSON.stringify(fixture.model)).toBe(before);
    expect(JSON.stringify(resolved)).toContain(
      "https://warp.example/roles?team=one&from=copy",
    );
    expect(JSON.stringify(resolved)).toContain("Senior SDR & Sample");
  });
});

describe("canonical per-mailbox campaign serialization", () => {
  it.each(["", null])(
    "serializes first subject %j as an empty provider subject",
    async (subject) => {
      const source = input();
      const result = await serialized({
        ...source,
        steps: source.steps.map((step) =>
          step.position === 1 ? { ...step, subject } : step,
        ),
      });
      expect(
        result.sequences[0].steps.map((step) => step.variants[0].subject),
      ).toEqual(["", "", ""]);
      expect(result.payloadSha256).not.toBe(
        (await serialized(source)).payloadSha256,
      );
    },
  );
  it.each(sendingCopyConformanceCases)(
    "matches shared preview semantics: $name",
    async (fixture) => {
      const result = await serialized(input(fixture.source));
      expect(result.sequences[0].steps[0]?.variants[0]).toEqual({
        subject: "A Senior SDR for {{firstName}}",
        body: fixture.providerBodyWithoutClosing + closing,
      });
      expect(result.sequences[0].steps.map((step) => step.delay)).toEqual([
        3, 4, 0,
      ]);
      expect(
        result.sequences[0].steps.every(
          (step) => step.type === "email" && step.delay_unit === "days",
        ),
      ).toBe(true);
      // Empty follow-up subject is the reviewed inferred wire shape. Re: belongs
      // to preview display; these tests do not prove provider threading.
      expect(
        result.sequences[0].steps
          .slice(1)
          .map((step) => step.variants[0].subject),
      ).toEqual(["", ""]);
      expect(result.payloadSha256).toMatch(/^[a-f0-9]{64}$/u);
    },
  );
  it("retains source mapping and immutable sender/version facts across an async boundary", async () => {
    const original = input();
    const sender = { ...original.sender };
    const steps = original.steps.map((step) => ({ ...step }));
    const mutable = { ...original, sender, steps };
    const pending = serializeProviderCampaign(mutable, sanitizer);
    mutable.versionId = "new-version";
    sender.firstName = "Changed";
    const first = steps[0];
    if (first === undefined) throw new Error("Step missing");
    first.id = "new-step";
    const result = await pending;
    if (!result.ok) throw new Error("Serialization failed");
    expect(result.value.sourceVersionId).toBe("version-one");
    expect(result.value.senderSnapshot.firstName).toBe("Priya");
    expect(result.value.sourceSteps[0]?.sourceStepId).toBe("step-one");
    expect(Object.isFrozen(result.value.senderSnapshot)).toBe(true);
    expect(Object.isFrozen(result.value.sourceSteps)).toBe(true);
    expect(Object.isFrozen(result.value.sequences[0].steps)).toBe(true);
  });
  it("hashes the actual canonical payload, stays stable on replay and changes with sender copy", async () => {
    const source = input(sendingCopyConformanceCases[0]?.source);
    const first = await serialized(source);
    expect(await serialized(source)).toEqual(first);
    const changed = await serialized({
      ...source,
      sender: { ...source.sender, firstName: "Mike" },
    });
    expect(changed.payloadSha256).not.toBe(first.payloadSha256);
    const historical = await serialized({
      ...source,
      versionId: "other-version-same-content",
    });
    expect(historical.payloadSha256).toBe(first.payloadSha256);
    expect(historical.sourceVersionId).not.toBe(first.sourceVersionId);
  });
  it("calls only the injected synchronous sanitizer and performs no save/provider action", async () => {
    const sanitizeBody = vi.fn(sanitizer.sanitizeBody);
    await serialized(input(), { sanitizeBody });
    expect(sanitizeBody).toHaveBeenCalledTimes(3);
    expect(sanitizeBody).toHaveBeenNthCalledWith(1, fallbackBody);
  });
  it.each([
    { sender: { ...input().sender, firstName: "" }, code: "invalid_sender" },
    { sender: { ...input().sender, lastName: "" }, code: "invalid_sender" },
    {
      sender: { ...input().sender, firstName: "{{firstName}}" },
      code: "invalid_sender",
    },
    { sender: { ...input().sender, companyName: "" }, code: "invalid_context" },
    { roleTitle: "{first_name}", code: "invalid_context" },
    { roleTitle: "", code: "invalid_context" },
    { versionId: "", code: "invalid_source" },
    { steps: [], code: "invalid_sequence" },
    {
      providerLimits: {
        bodyMaximumCharacters: 0,
        subjectMaximumCharacters: 200,
      },
      code: "invalid_limits",
    },
  ])("refuses unsafe inputs %j", async ({ code, ...change }) => {
    expect(
      await serializeProviderCampaign({ ...input(), ...change }, sanitizer),
    ).toMatchObject({ ok: false, code });
  });
  it("requires canonical source, correct positions/offsets and unique source step ids", async () => {
    const source = input();
    expect(
      await serializeProviderCampaign(
        {
          ...source,
          steps: source.steps.map((step) => ({ ...step, id: "same" })),
        },
        sanitizer,
      ),
    ).toMatchObject({ code: "invalid_source" });
    expect(
      await serializeProviderCampaign(
        { ...source, steps: source.steps.toReversed() },
        sanitizer,
      ),
    ).toMatchObject({ code: "invalid_sequence" });
    expect(
      await serializeProviderCampaign(
        {
          ...source,
          steps: source.steps.map((step, index) => ({
            ...step,
            dayOffset: index + 1,
          })),
        },
        sanitizer,
      ),
    ).toMatchObject({ code: "invalid_sequence" });
    const wrapsBareText: CampaignBodySanitizerPort = {
      sanitizeBody: () => ({
        ok: true,
        html: fallbackBody,
        model: fallbackModel,
        links: [],
        variables: [],
      }),
    };
    expect(
      await serializeProviderCampaign(
        input("One more thought."),
        wrapsBareText,
      ),
    ).toMatchObject({ code: "body_not_canonical", stepNumber: 1 });
  });
  it("enforces tighter supplied limits after expansion and closing", async () => {
    expect(
      await serializeProviderCampaign(
        {
          ...input(),
          providerLimits: {
            bodyMaximumCharacters: 20,
            subjectMaximumCharacters: 200,
          },
        },
        sanitizer,
      ),
    ).toMatchObject({ code: "body_too_long" });
    expect(
      await serializeProviderCampaign(
        {
          ...input(),
          providerLimits: {
            bodyMaximumCharacters: 10000,
            subjectMaximumCharacters: 5,
          },
        },
        sanitizer,
      ),
    ).toMatchObject({ code: "subject_too_long" });
  });
});
