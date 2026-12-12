import { TriangleAlert } from "lucide-react";

/** Stands in for a section's body when its figures could not be read. */
export function SectionUnavailable({
  message,
  title,
}: Readonly<{ message: string; title?: string }>) {
  return (
    <div className="mx-5 mb-5 flex items-start gap-3 rounded-xl bg-v2-warning-tint px-4 py-3 text-v2-warning-foreground">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="flex min-w-0 flex-col gap-0.5">
        {title === undefined ? null : <p className="font-semibold">{title}</p>}
        <p>{message}</p>
      </div>
    </div>
  );
}
