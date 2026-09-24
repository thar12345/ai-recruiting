import type { CampaignBodyModel } from "@provena/domain";

/** Presentation only: the original body remains the persisted attribution input. */
export type TriageMessageBodyView = Readonly<{
  model: CampaignBodyModel;
  text: string;
}>;

export type TriageMessageBodies = Readonly<
  Record<string, TriageMessageBodyView>
>;
