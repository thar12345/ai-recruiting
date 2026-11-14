import { cutToJsonBytes, maskedText } from "../model-text.ts";

const modelLabelUnits = 60;
const modelLabelBytes = 120;

/** A requirement's label as a model may read it: masked and bounded in bytes. */
export function modelLabel(label: string): string {
  return cutToJsonBytes(maskedText(label, modelLabelUnits), modelLabelBytes);
}

/**
 * The requirements a model may see: every one that does not test a protected
 * attribute, in the pack's order. `position` is the requirement's place in the
 * pack and `index` its place in this list, which is the number a model is told
 * and hands back. Protected requirements are counted, never named.
 */
export function visibleRequirements<T extends Readonly<{ protected: boolean }>>(
  requirements: readonly T[],
): readonly Readonly<{ index: number; position: number; requirement: T }>[] {
  const visible: { index: number; position: number; requirement: T }[] = [];
  requirements.forEach((requirement, position) => {
    if (!requirement.protected) {
      visible.push({ index: visible.length, position, requirement });
    }
  });
  return visible;
}
