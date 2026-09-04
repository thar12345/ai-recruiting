"use client";

import { useId, type ReactNode } from "react";
import { catchError, type ErrorInfo } from "next/error";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AlertCircleIcon, RefreshCwIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

type SourcingBoundaryFallbackProps = Readonly<{
  kind: "agent" | "preview" | "strategy";
}>;

type FailureReference = Readonly<{
  kind: "correlation" | "error";
  value: string;
}>;

const errorReferencePattern = /^[0-9]{1,10}$/u;

function errorReference(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  try {
    const descriptor = Object.getOwnPropertyDescriptor(error, "digest");
    return descriptor !== undefined &&
      "value" in descriptor &&
      typeof descriptor.value === "string" &&
      errorReferencePattern.test(descriptor.value)
      ? descriptor.value
      : null;
  } catch {
    return null;
  }
}

function SourcingFailureCard({
  reference,
  kind,
  retry,
}: SourcingBoundaryFallbackProps &
  Readonly<{ reference: FailureReference | null; retry: () => void }>) {
  const strategy = useTranslations("Product.Role.sourcing.strategy");
  const agent = useTranslations("Product.Role.sourcing.strategy.agent");
  const preview = useTranslations("Product.Role.sourcing.preview");
  const headingId = useId();
  const isStrategy = kind === "strategy";
  const isAgent = kind === "agent";

  return (
    <Card aria-labelledby={headingId}>
      <CardHeader>
        <CardTitle>
          <h2 id={headingId}>
            {isAgent
              ? agent("title")
              : isStrategy
                ? strategy("title")
                : preview("title")}
          </h2>
        </CardTitle>
        <CardDescription>
          {isAgent
            ? agent("description")
            : isStrategy
              ? strategy("summary")
              : preview("description")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Alert variant="destructive">
          <AlertCircleIcon aria-hidden="true" />
          <AlertTitle>
            {isAgent
              ? agent("boundary.title")
              : isStrategy
                ? strategy("boundary.title")
                : preview("boundaryTitle")}
          </AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            <span>
              {isAgent
                ? agent("boundary.description")
                : isStrategy
                  ? strategy("boundary.description")
                  : preview("boundaryDescription")}
            </span>
            {reference === null ? null : (
              <span className="font-mono type-caption break-all">
                {reference.kind === "correlation"
                  ? strategy("failureCorrelation", { id: reference.value })
                  : strategy("failureReference", { id: reference.value })}
              </span>
            )}
            <Button onClick={retry} type="button" variant="outline">
              <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
              {isAgent
                ? agent("boundary.retry")
                : isStrategy
                  ? strategy("boundary.retry")
                  : preview("boundaryRetry")}
            </Button>
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}

function SourcingFallback(
  { kind }: SourcingBoundaryFallbackProps,
  { error, retry }: ErrorInfo,
) {
  const value = errorReference(error);
  return (
    <SourcingFailureCard
      kind={kind}
      reference={value === null ? null : { kind: "error", value }}
      retry={retry}
    />
  );
}

const CaughtSourcingBoundary = catchError(SourcingFallback);

export function SourcingBoundary({
  children,
  kind,
}: Readonly<{
  children: ReactNode;
  kind: "agent" | "preview" | "strategy";
}>) {
  return (
    <CaughtSourcingBoundary kind={kind}>{children}</CaughtSourcingBoundary>
  );
}

export function SourcingLoadFailure({
  correlationId,
  kind,
}: SourcingBoundaryFallbackProps & Readonly<{ correlationId: string }>) {
  const router = useRouter();
  return (
    <SourcingFailureCard
      kind={kind}
      reference={{ kind: "correlation", value: correlationId }}
      retry={() => router.refresh()}
    />
  );
}
