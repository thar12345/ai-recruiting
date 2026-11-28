import {
  chatPart,
  type V2ChatPartData,
} from "@/features/v2/chat/parts/part-schemas";
import type {
  V2ScriptedProposal,
  V2ScriptedTurn,
} from "@/features/v2/chat/parts/script";

import { v2ChatReply } from "./helpers";

export const jobProgressSample: V2ChatPartData<"job-progress"> = {
  title: "Refreshing talent intelligence",
  status: "running",
  steps: [
    { label: "Collect company news", status: "done" },
    {
      label: "Collect funding data",
      status: "inProgress",
      note: "2 of 3 sources done",
    },
    { label: "Score openness", status: "pending" },
  ],
};

export const jobProgressTurns: readonly V2ScriptedTurn[] = [
  {
    id: "job-progress.refresh",
    examples: ["Refresh the talent intelligence data"],
    patterns: [/refresh (the )?talent/iu, /refresh (the )?data/iu],
    reply: v2ChatReply({
      checked: ["Talent intelligence"],
      text: "The refresh is running. This preview only simulates it, so no data is fetched.",
      parts: [chatPart("job-progress", jobProgressSample)],
      openIn: [{ screen: "database", view: "runs" }],
    }),
  },
];

export const jobProgressProposals: readonly V2ScriptedProposal[] = [];
