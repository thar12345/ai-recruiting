import { useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  ClipboardIcon,
  MessageSquareIcon,
  PlusIcon,
  UnplugIcon,
} from "lucide-react";

import { PageHeader } from "@/components/product/page-header";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";

const members = [
  { name: "Hayk G.", email: "hayk@provena.ai", initials: "HG" },
  { name: "Thar S.", email: "thar@provena.ai", initials: "TS" },
] as const;

const connectChannels = ["#warp-provena", "#nimbus-provena"] as const;

type ConnectionCardProps = {
  description: string;
  name: string;
};

function ConnectionCard({ description, name }: ConnectionCardProps) {
  const t = useTranslations("Product.Settings");

  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-start gap-3">
          <div className="flex size-8 items-center justify-center rounded-lg bg-success/10 text-success">
            <CheckCircle2Icon />
          </div>
          <div className="flex flex-1 flex-col gap-0.5">
            <CardTitle>{name}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
        </div>
        <CardAction>
          <Badge variant="success">{t("connections.connected")}</Badge>
        </CardAction>
      </CardHeader>
    </Card>
  );
}

export function SettingsScreen() {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Settings");

  return (
    <div className="flex min-h-svh flex-col">
      <PageHeader title={t("title")} />
      <div className="grid gap-4 p-4 sm:p-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("members.title")}</CardTitle>
            <CardDescription>{t("members.description")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              {members.map((member) => (
                <div
                  key={member.email}
                  className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 p-3"
                >
                  <Avatar>
                    <AvatarFallback>{member.initials}</AvatarFallback>
                  </Avatar>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="font-medium">{member.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {member.email}
                    </span>
                  </div>
                  <Button variant="destructive" size="sm">
                    {common("remove")}
                  </Button>
                </div>
              ))}
            </div>
            <Separator />
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="member-email">
                  {t("members.form.email")}
                </FieldLabel>
                <Input
                  id="member-email"
                  type="email"
                  placeholder={t("members.form.placeholder")}
                />
              </Field>
            </FieldGroup>
            <Button>
              <PlusIcon data-icon="inline-start" />
              {t("members.form.submit")}
            </Button>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <ConnectionCard
            name={t("connections.instantly.name")}
            description={t("connections.instantly.description")}
          />
          <ConnectionCard
            name={t("connections.heyReach.name")}
            description={t("connections.heyReach.description")}
          />
          <Card>
            <CardHeader>
              <div className="flex items-start gap-3">
                <div className="flex size-8 items-center justify-center rounded-lg bg-success/10 text-success">
                  <MessageSquareIcon />
                </div>
                <div className="flex flex-1 flex-col gap-0.5">
                  <CardTitle>{t("connections.slack.name")}</CardTitle>
                  <CardDescription>
                    {t("connections.slack.description")}
                  </CardDescription>
                </div>
              </div>
              <CardAction>
                <Badge variant="success">{t("connections.healthy")}</Badge>
              </CardAction>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <h2 className="font-heading type-section-title font-semibold">
                  {t("connections.slack.channels")}
                </h2>
                {connectChannels.map((channel) => (
                  <div
                    key={channel}
                    className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2"
                  >
                    <span className="font-medium">{channel}</span>
                    <Badge variant="outline">
                      {t("connections.slack.connect")}
                    </Badge>
                  </div>
                ))}
              </div>
              <Separator />
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <UnplugIcon />
                  <h2 className="font-heading type-section-title font-semibold">
                    {t("connections.slack.invite.title")}
                  </h2>
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("connections.slack.invite.description")}
                </p>
                <Button variant="outline">
                  <ClipboardIcon data-icon="inline-start" />
                  {t("connections.slack.invite.copy")}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
