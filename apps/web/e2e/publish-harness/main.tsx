import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { z } from "zod";
import type { CampaignPublicationRequest } from "@provena/domain";
import { PublishDialog } from "@/features/outreach/components/publish-dialog";
import type { MembersGate } from "@/features/outreach/members-view-model";
import { Button } from "@/components/ui/button";
import {
  candidate,
  deferred,
  published,
  publishRoleId,
} from "@/test/publish-selection-fixture";
import { formats } from "@/i18n/formats";
import messages from "../../messages/en.json";
import "@fontsource-variable/figtree";
import "@fontsource-variable/fraunces/full.css";
import "@/app/globals.css";

const parameters = new URLSearchParams(window.location.search);
const scenario = z
  .enum([
    "default",
    "loading",
    "unavailable",
    "empty",
    "suppressed",
    "500",
    "501",
    "long",
    "pending",
    "unknown",
    "exclusions",
    "conflict",
  ])
  .catch("default")
  .parse(parameters.get("scenario"));
const gateSchema = z.enum([
  "open",
  "brain_locked",
  "no_sequence",
  "review_needed",
  "unavailable",
]);
const initialGate = gateSchema.catch("open").parse(parameters.get("gate"));
document.documentElement.classList.toggle(
  "dark",
  parameters.get("theme") === "dark",
);
const pool = {
  outcome: "loaded",
  rows:
    scenario === "empty"
      ? []
      : scenario === "500" || scenario === "501"
        ? Array.from({ length: Number(scenario) }, (_, index) =>
            candidate(index + 1),
          )
        : [
            candidate(
              2,
              scenario === "long"
                ? {
                    fullName: "Synthetic Alexandriá 長い名前 ".repeat(7),
                    title:
                      "Synthetic senior engineering and research leader ".repeat(
                        5,
                      ),
                    otherRoleTitle: "Synthetic other Role ".repeat(6),
                    rankingReason: "Synthetic ranking reason ".repeat(20),
                  }
                : { otherRoleTitle: "Another synthetic Role" },
            ),
            candidate(1, {
              suppression: {
                reason: "complaint",
                addedByName: "Synthetic Member",
                addedAt: "2026-09-07T10:00:00Z",
              },
            }),
            candidate(3),
          ].map((row) =>
            scenario === "suppressed"
              ? {
                  ...row,
                  suppression: {
                    reason: "manual" as const,
                    addedByName: null,
                    addedAt: "2026-09-07T10:00:00Z",
                  },
                }
              : row,
          ),
};
const read = deferred<unknown>();
const confirmation = deferred<unknown>();
const requests: CampaignPublicationRequest[] = [];

interface SyntheticPublishHarness {
  releaseRead: () => void;
  releaseConfirmation: () => void;
  changeGate: (gate: MembersGate, archived: boolean) => void;
  requests: () => readonly CampaignPublicationRequest[];
}
declare global {
  interface Window {
    publishHarness: SyntheticPublishHarness;
  }
}

function Harness() {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [gate, setGate] = useState<MembersGate>(initialGate);
  const [archived, setArchived] = useState(false);
  const [completed, setCompleted] = useState(false);
  const loadPool = useCallback(
    async () =>
      scenario === "loading"
        ? read.promise
        : scenario === "unavailable"
          ? { outcome: "unavailable" }
          : pool,
    [],
  );
  const confirmSelection = useCallback(
    async (request: CampaignPublicationRequest) => {
      requests.push(request);
      if (scenario === "pending") return confirmation.promise;
      if (scenario === "unknown" && requests.length === 1)
        throw new Error(
          "Synthetic lost response; no persistence exists in this harness.",
        );
      if (scenario === "conflict") return { outcome: "idempotency_conflict" };
      if (scenario === "exclusions")
        return {
          outcome: "nothing_published",
          exclusions: {
            schemaVersion: 1,
            excluded: request.candidacyIds.map((candidacyId) => ({
              candidacyId,
              reason: "not_in_ready_pool",
            })),
          },
        };
      return {
        ...published(request),
        outcome: scenario === "unknown" ? "replayed" : "published",
      };
    },
    [],
  );
  useEffect(() => {
    window.publishHarness = {
      releaseRead: () => read.resolve(pool),
      releaseConfirmation: () => {
        const request = requests.at(-1);
        confirmation.resolve(
          request === undefined
            ? { outcome: "invalid_request" }
            : published(request),
        );
      },
      changeGate: (nextGate, nextArchived) => {
        setGate(gateSchema.parse(nextGate));
        setArchived(z.boolean().parse(nextArchived));
      },
      requests: () => requests,
    };
  }, []);
  return (
    <main className="mx-auto grid max-w-3xl gap-4 p-6">
      <h1 className="type-page-title font-semibold">
        Publish selection — synthetic test harness
      </h1>
      <p className="text-muted-foreground">
        Dialog interaction only. These synthetic callbacks do not publish
        candidates, persist data, run enrichment or send email.
      </p>
      <Button
        className="h-auto min-h-8 max-w-full min-w-0 py-2 whitespace-normal"
        ref={trigger}
        onClick={() => setOpen(true)}
      >
        <span className="min-w-0 break-words">
          Open synthetic Publish dialog
        </span>
      </Button>
      {completed ? (
        <p role="status">
          Synthetic confirmation returned. No candidates were persisted.
        </p>
      ) : null}
      <PublishDialog
        roleId={publishRoleId}
        open={open}
        onOpenChange={setOpen}
        gate={gate}
        archived={archived}
        preLaunch={parameters.get("phase") !== "launched"}
        returnFocus={trigger}
        loadPool={loadPool}
        confirmSelection={confirmSelection}
        onPublished={() => setCompleted(true)}
      />
    </main>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("Synthetic harness root missing");
createRoot(root).render(
  <NextIntlClientProvider
    locale="en"
    messages={messages}
    formats={formats}
    timeZone="UTC"
    now={new Date("2026-09-07T12:00:00Z")}
  >
    <Harness />
  </NextIntlClientProvider>,
);
