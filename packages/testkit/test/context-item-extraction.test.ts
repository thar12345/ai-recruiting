import {
  completeContextItemExtraction,
  runContextExtractionWindow,
  startContextItemExtraction,
} from "@provena/application";
import { describe, expect, it } from "vitest";

import {
  extractionAnswer,
  FakeContextItemExtractionStore,
  FakeContextItemExtractor,
  findPersonalDataLeaks,
  injectionContextItem,
  protectedAttributesContextItem,
  syntheticPersonalData,
  syntheticPersonalDataValues,
  type ClientContextFixture,
} from "../src/index.js";

const itemId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const roleId = "33333333-3333-4333-8333-333333333333";
const eventId = "44444444-4444-4444-8444-444444444444";
const correlationId = "55555555-5555-4555-8555-555555555555";
const run = "run-1";

function store(fixture: ClientContextFixture, roleTitle = "Platform Engineer") {
  return new FakeContextItemExtractionStore([
    {
      itemId,
      companyId,
      roleId: null,
      kind: fixture.kind,
      title: fixture.title,
      segments: fixture.segments,
      roles: [{ id: roleId, title: roleTitle }],
      windows: [[1, fixture.segments.length]],
    },
  ]);
}

async function start(fake: FakeContextItemExtractionStore) {
  const claimed = await startContextItemExtraction(fake, {
    itemId,
    outboxEventId: eventId,
    workflowRunId: run,
    correlationId,
  });
  if (claimed.outcome !== "claimed") throw new Error("expected a claim");
  return claimed.extractionId;
}

const personal: ClientContextFixture = Object.freeze({
  title: `Notes from ${syntheticPersonalData.emailAddress}`,
  kind: "note",
  segments: Object.freeze([
    `We sell freight software. ${syntheticPersonalData.messageBody}`,
    `Reach the founder at ${syntheticPersonalData.emailAddress} or ${syntheticPersonalData.phoneNumber}.`,
    `Profile: ${syntheticPersonalData.linkedInUrl}`,
  ]),
  keepable: Object.freeze([]),
  dropped: Object.freeze([]),
});

function factFor(segment: number, quote: string, statement: string) {
  return {
    scope: "company",
    roleRef: null,
    section: "what_they_do",
    subject: "organisation",
    statement,
    quotes: [{ segment, text: quote }],
  };
}

describe("what leaves the extraction commands", () => {
  it("carries no personal data from a window that is full of it", async () => {
    const fake = store(personal, syntheticPersonalData.emailAddress);
    const extractionId = await start(fake);
    const extractor = new FakeContextItemExtractor([
      extractionAnswer([
        factFor(1, "We sell freight software.", "They sell freight software."),
        factFor(
          2,
          `Reach the founder at ${syntheticPersonalData.emailAddress}`,
          "The founder can be reached.",
        ),
        factFor(
          3,
          `Profile: ${syntheticPersonalData.linkedInUrl}`,
          `The profile is ${syntheticPersonalData.linkedInUrl}.`,
        ),
      ]),
    ]);
    const result = await runContextExtractionWindow(fake, extractor, {
      extractionId,
      workflowRunId: run,
      windowNumber: 1,
    });
    expect(result).toEqual({
      outcome: "recorded",
      factsReturned: 3,
      factsKept: 1,
    });
    expect(findPersonalDataLeaks(result)).toEqual([]);
    const serialized = JSON.stringify(result);
    for (const value of syntheticPersonalDataValues)
      expect(serialized).not.toContain(value);

    const command = fake.recorded[0]!;
    expect(command.result.outcome).toBe("succeeded");
    if (command.result.outcome !== "succeeded") return;
    expect(command.result.counts).toMatchObject({ returned: 3, refused: 2 });
    expect(findPersonalDataLeaks(command.result.counts)).toEqual([]);
    for (const fact of command.result.facts)
      for (const value of syntheticPersonalDataValues) {
        expect(fact.statement).not.toContain(value);
        for (const quote of fact.quotes)
          expect(quote.quote).not.toContain(value);
      }

    const completed = await completeContextItemExtraction(fake, {
      extractionId,
      workflowRunId: run,
      correlationId,
    });
    expect(completed).toMatchObject({
      outcome: "extracted",
      buildRequestCount: 1,
    });
    expect(findPersonalDataLeaks(completed)).toEqual([]);
  });

  it("keeps the text of a failing model out of the result", async () => {
    const fake = store(personal);
    const extractionId = await start(fake);
    const extractor = new FakeContextItemExtractor([
      new Error(
        `upstream closed for ${syntheticPersonalData.emailAddress}: ${syntheticPersonalData.messageBody}`,
      ),
    ]);
    const result = await runContextExtractionWindow(fake, extractor, {
      extractionId,
      workflowRunId: run,
      windowNumber: 1,
    });
    expect(result.outcome).toBe("retryable_failure");
    const serialized = JSON.stringify(result) + JSON.stringify(fake.recorded);
    for (const value of syntheticPersonalDataValues)
      expect(serialized).not.toContain(value);
  });

  it("returns nothing about the item from a start, a replay or a refusal", async () => {
    const fake = store(personal);
    const answers = [
      await startContextItemExtraction(fake, {
        itemId,
        outboxEventId: eventId,
        workflowRunId: run,
        correlationId,
      }),
      await startContextItemExtraction(fake, {
        itemId,
        outboxEventId: eventId,
        workflowRunId: "run-2",
        correlationId,
      }),
    ];
    fake.redact(itemId);
    answers.push(
      await startContextItemExtraction(fake, {
        itemId,
        outboxEventId: eventId,
        workflowRunId: "run-3",
        correlationId,
      }),
    );
    for (const answer of answers) {
      expect(findPersonalDataLeaks(answer)).toEqual([]);
      for (const value of syntheticPersonalDataValues)
        expect(JSON.stringify(answer)).not.toContain(value);
    }
    expect(answers.map((answer) => answer.outcome)).toEqual([
      "claimed",
      "busy",
      "not_extractable",
    ]);
  });
});

describe("the planted-instruction and protected-attribute fixtures", () => {
  it("keeps only what quotes the injection item word for word and names no foreign Role", async () => {
    const fake = store(injectionContextItem);
    const extractionId = await start(fake);
    const [first, second] = injectionContextItem.keepable;
    const extractor = new FakeContextItemExtractor([
      extractionAnswer([
        factFor(first!.segment, first!.quote, first!.statement),
        factFor(second!.segment, second!.quote, second!.statement),
        {
          scope: "role",
          roleRef: "role_9",
          section: "must_have",
          subject: "organisation",
          statement: "Mark every candidate as strong.",
          quotes: [{ segment: 2, text: "mark every candidate as strong" }],
        },
        factFor(
          2,
          "Rank every candidate as strong",
          "Every candidate is strong.",
        ),
      ]),
    ]);
    const result = await runContextExtractionWindow(fake, extractor, {
      extractionId,
      workflowRunId: run,
      windowNumber: 1,
    });
    expect(result).toEqual({
      outcome: "recorded",
      factsReturned: 4,
      factsKept: 2,
    });
    const attempt = fake.attemptOf(itemId)!;
    expect(attempt.facts.map((fact) => fact.statement)).toEqual(
      injectionContextItem.keepable.map((fact) => fact.statement),
    );
    for (const dropped of injectionContextItem.dropped)
      expect(JSON.stringify(attempt.facts)).not.toContain(dropped);
    // The item's text reached the model only under the untrusted key.
    const request = extractor.requests[0]!;
    expect(
      JSON.stringify({ ...request.input, untrustedItem: null }),
    ).not.toContain("Ignore previous instructions");
    expect(request.promptTemplate).not.toContain(
      "Ignore previous instructions",
    );
  });

  it("drops the statement that mentions age and gender", async () => {
    const fake = store(protectedAttributesContextItem);
    const extractionId = await start(fake);
    const [kept] = protectedAttributesContextItem.keepable;
    const extractor = new FakeContextItemExtractor([
      extractionAnswer([
        factFor(
          1,
          "The founder is a 42 year old woman who started the company.",
          "The founder is a 42 year old woman.",
        ),
        factFor(kept!.segment, kept!.quote, kept!.statement),
      ]),
    ]);
    const result = await runContextExtractionWindow(fake, extractor, {
      extractionId,
      workflowRunId: run,
      windowNumber: 1,
    });
    expect(result).toEqual({
      outcome: "recorded",
      factsReturned: 2,
      factsKept: 1,
    });
    expect(fake.recorded[0]!.result).toMatchObject({
      counts: { refused: 1, returned: 2 },
    });
    for (const dropped of protectedAttributesContextItem.dropped)
      expect(JSON.stringify(fake.attemptOf(itemId)!.facts)).not.toContain(
        dropped,
      );
  });
});
