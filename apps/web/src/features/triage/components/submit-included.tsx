"use client";

import { ChevronDownIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import type { TriageThreadMessage } from "@provena/application";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

import type { SubmitNoteIncluded } from "../triage-action-state";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/**
 * The candidate's own addresses as the thread names them: who wrote each reply
 * and who each outbound step went to. Only those are struck; the Role's
 * mailbox is Provena's, not a contact detail an intro hands over. Names,
 * phone numbers and other details inside a body are not redacted here.
 */
function candidateAddresses(
  messages: readonly TriageThreadMessage[],
  mailboxAddress: string | null,
): string[] {
  const mailboxes = new Set<string>();
  if (mailboxAddress !== null) mailboxes.add(mailboxAddress.toLowerCase());
  for (const message of messages) {
    const own =
      message.direction === "outbound"
        ? message.senderAddress
        : message.recipientAddress;
    if (own !== null) mailboxes.add(own.toLowerCase());
  }
  const addresses = new Map<string, string>();
  for (const message of messages) {
    const theirs =
      message.direction === "inbound"
        ? message.senderAddress
        : message.recipientAddress;
    if (theirs === null || theirs.trim() === "") continue;
    const key = theirs.toLowerCase();
    if (!mailboxes.has(key)) addresses.set(key, theirs);
  }
  // Longest first, so an address inside another is never struck in halves.
  return [...addresses.values()].sort(
    (left, right) => right.length - left.length,
  );
}

function HeldBack({ heldBack, value }: { heldBack: string; value: string }) {
  return (
    <span>
      <s>{value}</s>{" "}
      <span className="type-caption text-muted-foreground">{heldBack}</span>
    </span>
  );
}

function withContactsStruck(
  text: string,
  addresses: readonly string[],
  heldBack: string,
): ReactNode[] {
  if (addresses.length === 0) return [text];
  const pattern = new RegExp(
    `(${addresses.map(escapeRegExp).join("|")})`,
    "giu",
  );
  const lowered = new Set(addresses.map((address) => address.toLowerCase()));
  return text
    .split(pattern)
    .map((part, index) =>
      lowered.has(part.toLowerCase()) ? (
        <HeldBack heldBack={heldBack} key={index} value={part} />
      ) : (
        part
      ),
    );
}

/**
 * §I "What goes with it": the thread the client will read, with the
 * candidate's email addresses struck and marked, the LinkedIn the submission stores, and the
 * review-off warning. Collapsed until opened, like the transcript inside it.
 */
export function SubmitIncluded({
  included,
  mailboxAddress,
  messages,
}: {
  included: SubmitNoteIncluded | null;
  mailboxAddress: string | null;
  messages: readonly TriageThreadMessage[];
}) {
  const t = useTranslations("Product.Triage");
  const heldBack = t("submit.included.heldBack");
  const transcript = messages.filter((message) => message.contentAvailable);
  const addresses = candidateAddresses(messages, mailboxAddress);
  const struck = new Set(addresses.map((address) => address.toLowerCase()));
  const count = included?.transcriptMessageCount ?? messages.length;

  return (
    <Collapsible className="flex min-w-0 flex-col gap-2">
      <CollapsibleTrigger className="group flex w-fit items-center gap-1 rounded-sm type-label outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDownIcon
          aria-hidden="true"
          className="size-4 transition-transform group-data-[panel-open]:rotate-180 motion-reduce:transition-none"
        />
        {t("submit.included.title")}
      </CollapsibleTrigger>
      <CollapsibleContent className="min-w-0">
        <ul className="flex min-w-0 flex-col gap-2 border-l pl-4">
          <li className="min-w-0">
            <Collapsible className="flex min-w-0 flex-col gap-2">
              <CollapsibleTrigger className="group flex w-fit items-center gap-1 rounded-sm type-body outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-4 transition-transform group-data-[panel-open]:rotate-180 motion-reduce:transition-none"
                />
                {t("submit.included.thread", { count })}
              </CollapsibleTrigger>
              <CollapsibleContent className="min-w-0">
                <ol className="flex max-h-64 min-w-0 flex-col gap-3 overflow-y-auto rounded-md bg-muted/50 p-3">
                  {transcript.map((message) => (
                    <li
                      className="flex min-w-0 flex-col gap-1"
                      key={message.messageId}
                    >
                      <p className="flex flex-wrap gap-x-2 type-caption break-words text-muted-foreground">
                        <span>
                          {message.senderDisplayName ??
                            t("messages.unknownSender")}
                        </span>
                        {message.senderAddress === null ? null : struck.has(
                            message.senderAddress.toLowerCase(),
                          ) ? (
                          <HeldBack
                            heldBack={heldBack}
                            value={message.senderAddress}
                          />
                        ) : (
                          <span>{message.senderAddress}</span>
                        )}
                      </p>
                      <p className="type-body break-words whitespace-pre-wrap">
                        {withContactsStruck(
                          message.body ?? "",
                          addresses,
                          heldBack,
                        )}
                      </p>
                    </li>
                  ))}
                </ol>
              </CollapsibleContent>
            </Collapsible>
          </li>
          {included === null ? null : (
            <li className="type-body break-words">
              {included.linkedinUrl === null
                ? t("submit.included.noLinkedin")
                : t("submit.included.linkedin", {
                    url: included.linkedinUrl.replace(/^https:\/\//u, ""),
                  })}
            </li>
          )}
          {included !== null && !included.clientReviewEnabled ? (
            <li className="type-body break-words text-warning">
              {t("submit.clientReviewOff")}
            </li>
          ) : null}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}
