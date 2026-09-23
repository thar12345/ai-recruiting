import { describe, expect, it } from "vitest";
import {
  slackBlockActionsSchema,
  slackViewSubmissionSchema,
} from "@provena/contracts";
import {
  composeSlackModalMetadata,
  parseSlackButtonIntent,
  parseSlackViewIntent,
} from "../../src/slack/ingress/interactions.ts";
const user = { id: "UCLIENT", team_id: "TCLIENT", name: " Client Name " };
const metadata = composeSlackModalMetadata({
  reference: "signed-reference",
  channelId: "CCHANNEL",
});
function view(overrides: Record<string, unknown> = {}) {
  return slackViewSubmissionSchema.parse({
    type: "view_submission",
    team: { id: "TPROVENA" },
    user,
    view: {
      id: "VVIEW",
      callback_id: "submission.pass_modal.v1",
      private_metadata: metadata,
      state: { values: {} },
    },
    ...overrides,
  });
}
describe("Slack interaction intent", () => {
  it("keeps actor workspace distinct from installation and never trusts metadata identity", () => {
    expect(parseSlackViewIntent(view())).toMatchObject({
      teamId: "TCLIENT",
      userId: "UCLIENT",
      displayName: "Client Name",
      triggerId: "slack:view:TPROVENA:VVIEW",
    });
    const payload = view();
    expect(
      parseSlackViewIntent({
        ...payload,
        view: {
          ...payload.view,
          private_metadata: JSON.stringify({
            schemaVersion: 1,
            reference: "signed-reference",
            channelId: "CCHANNEL",
            teamId: "TATTACKER",
          }),
        },
      }),
    ).toBeNull();
  });
  it("fails closed without actor workspace or installation identity", () => {
    expect(parseSlackViewIntent(view({ user: { id: "UCLIENT" } }))).toBeNull();
    expect(parseSlackViewIntent(view({ team: null }))).toBeNull();
    expect(
      parseSlackViewIntent(view({ team: null, enterprise: { id: "EINSTALL" } }))
        ?.triggerId,
    ).toBe("slack:view:EINSTALL:VVIEW");
  });
  it.each([
    "",
    "[]",
    "{}",
    "null",
    JSON.stringify({
      schemaVersion: 2,
      reference: "reference",
      channelId: "CCHANNEL",
    }),
  ])("rejects malformed modal context %s", (raw) => {
    const payload = view();
    expect(
      parseSlackViewIntent({
        ...payload,
        view: { ...payload.view, private_metadata: raw },
      }),
    ).toBeNull();
  });
  it("preserves stable view identity across changing optional trigger ids", () => {
    const first = parseSlackViewIntent(view({ trigger_id: "first" }));
    const second = parseSlackViewIntent(view({ trigger_id: "second" }));
    expect(first?.triggerId).toBe(second?.triggerId);
  });
  it("marks an oversized note and wrong field type without dropping them silently", () => {
    const payload = view();
    const withState = (values: unknown) =>
      slackViewSubmissionSchema.parse({
        ...payload,
        view: { ...payload.view, state: { values } },
      });
    expect(
      parseSlackViewIntent(
        withState({
          pass_note: {
            note: { type: "plain_text_input", value: "x".repeat(4001) },
          },
        }),
      )?.invalidField,
    ).toBe("pass_note");
    expect(
      parseSlackViewIntent(
        withState({
          pass_reasons: {
            reasons: { type: "plain_text_input", value: "too_senior" },
          },
        }),
      )?.invalidField,
    ).toBe("pass_reasons");
  });
  it("requires one recognized button and its original channel", () => {
    const payload = slackBlockActionsSchema.parse({
      type: "block_actions",
      team: { id: "TPROVENA" },
      user,
      trigger_id: "trigger",
      channel: { id: "CCHANNEL" },
      actions: [{ action_id: "submission.approve.v1", value: "reference" }],
    });
    expect(parseSlackButtonIntent(payload)?.teamId).toBe("TCLIENT");
    expect(
      parseSlackButtonIntent({
        ...payload,
        actions: [...payload.actions, ...payload.actions],
      }),
    ).toBeNull();
    expect(
      parseSlackButtonIntent({
        ...payload,
        actions: [{ action_id: "unknown", value: "reference" }],
      }),
    ).toBeNull();
  });
});
