"use client";

import { useId, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2Icon, Clock3Icon, PlusIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export type OrderDomainDialogProps = {
  company: string;
  defaultOpen?: boolean;
  domain: string;
  inbox: string;
  sender: string;
  triggerLabel: ReactNode;
};

export function OrderDomainDialog({
  company,
  defaultOpen = false,
  domain,
  inbox,
  sender,
  triggerLabel,
}: OrderDomainDialogProps) {
  const t = useTranslations("Product.Outreach");
  const fieldId = useId();

  return (
    <Dialog defaultOpen={defaultOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        {triggerLabel}
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-lg"
        closeLabel={t("actions.closeDialog")}
      >
        <DialogHeader>
          <DialogTitle>{t("dialogs.order.title")}</DialogTitle>
          <DialogDescription>
            {t("dialogs.order.description", { company })}
          </DialogDescription>
        </DialogHeader>

        <FieldGroup>
          <Field>
            <FieldLabel htmlFor={`${fieldId}-domain`}>
              {t("dialogs.order.fields.domain")}
            </FieldLabel>
            <div className="flex items-center gap-2">
              <Input id={`${fieldId}-domain`} defaultValue={domain} readOnly />
              <Badge variant="success">
                <CheckCircle2Icon data-icon="inline-start" aria-hidden="true" />
                {t("statuses.available")}
              </Badge>
            </div>
            <FieldDescription>
              {t("dialogs.order.fields.domainDescription")}
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor={`${fieldId}-inbox`}>
              {t("dialogs.order.fields.inboxes")}
            </FieldLabel>
            <Input id={`${fieldId}-inbox`} defaultValue={inbox} type="email" />
            <Button type="button" variant="outline" size="sm">
              <PlusIcon data-icon="inline-start" aria-hidden="true" />
              {t("actions.addInbox")}
            </Button>
            <FieldDescription>
              {t("dialogs.order.fields.inboxesDescription")}
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor={`${fieldId}-sender`}>
              {t("dialogs.order.fields.sendsAs")}
            </FieldLabel>
            <Input
              id={`${fieldId}-sender`}
              defaultValue={`${sender} <${inbox}>`}
            />
            <FieldDescription>
              {t("dialogs.order.fields.sendsAsDescription")}
            </FieldDescription>
          </Field>
        </FieldGroup>

        <Alert variant="warning">
          <Clock3Icon aria-hidden="true" />
          <AlertTitle>{t("dialogs.order.warmupTitle")}</AlertTitle>
          <AlertDescription>
            {t("dialogs.order.warmupDescription")}
          </AlertDescription>
        </Alert>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            {t("actions.cancel")}
          </DialogClose>
          <Button type="button">{t("dialogs.order.confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
