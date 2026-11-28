"use client";

import type { V2ChatPartActions } from "./actions";
import type { V2ChatPartKind } from "./kinds";
import type { V2ChatStoredPart } from "./message";
import { V2ChatPartErrorBoundary } from "./part-error-boundary";
import type { V2ChatPartData } from "./part-schemas";
import { v2ChatPartRegistry } from "./part-registry";
import { V2ChatUnsupportedPart } from "./unsupported-part";
import { resolveV2ChatPart } from "./validate";

function PartBody<K extends V2ChatPartKind>({
  actions,
  data,
  kind,
}: Readonly<{
  actions: V2ChatPartActions;
  data: V2ChatPartData<K>;
  kind: K;
}>) {
  const { Renderer } = v2ChatPartRegistry[kind];

  return <Renderer data={data} actions={actions} />;
}

/**
 * Renders one stored part through the registry. A part that is unknown,
 * invalid, or whose renderer throws shows the unsupported card in its slot and
 * leaves its siblings alone.
 */
export function V2ChatPart({
  actions,
  part,
}: Readonly<{ actions: V2ChatPartActions; part: V2ChatStoredPart }>) {
  const resolved = resolveV2ChatPart(part);

  if (resolved.status === "unsupported") {
    return (
      <div data-part-kind="unsupported">
        <V2ChatUnsupportedPart />
      </div>
    );
  }

  return (
    <div data-part-kind={resolved.kind}>
      <V2ChatPartErrorBoundary fallback={<V2ChatUnsupportedPart />}>
        <PartBody kind={resolved.kind} data={resolved.data} actions={actions} />
      </V2ChatPartErrorBoundary>
    </div>
  );
}
