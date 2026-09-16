import { useEffect } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  createSequenceDraftStore,
  SequenceDraftProvider,
  useSequenceDraftStore,
  type SequenceDraft,
} from "./sequence-drafts";

const draft = (subject = "Unsaved"): SequenceDraft => ({
  steps: [],
  subject,
  dayOffsets: {},
  bodies: {},
  previews: {},
  versionId: "version-a",
  lockVersion: "4",
});

describe("workspace sequence draft memory", () => {
  it("clears all draft memory on explicit workspace clear and provider teardown", () => {
    const stores: ReturnType<typeof createSequenceDraftStore>[] = [];
    function Probe() {
      const store = useSequenceDraftStore();
      useEffect(() => {
        if (store !== null) stores.push(store);
      }, [store]);
      return (
        <button type="button" onClick={() => store?.clear()}>
          Clear workspace
        </button>
      );
    }
    const mounted = render(
      <SequenceDraftProvider memberId="member-a">
        <Probe />
      </SequenceDraftProvider>,
    );
    const store = stores[0]!;
    store.write("campaign", draft());
    fireEvent.click(screen.getByRole("button", { name: "Clear workspace" }));
    expect(store.read("campaign")).toBeNull();
    store.write("campaign", draft());
    mounted.unmount();
    expect(store.read("campaign")).toBeNull();
  });

  it("does not evict another unsaved campaign at capacity", () => {
    const store = createSequenceDraftStore();
    for (let index = 0; index < 10; index++)
      store.write(String(index), draft(String(index)));
    store.write("eleventh", draft());
    expect(store.unavailable("eleventh")).toBe(true);
    expect(store.read("eleventh")).toBeNull();
    for (let index = 0; index < 10; index++)
      expect(store.read(String(index))?.subject).toBe(String(index));
    store.remove("0");
    store.write("eleventh", draft());
    expect(store.unavailable("eleventh")).toBe(false);
    expect(store.read("eleventh")?.subject).toBe("Unsaved");
  });

  it("never restores an older snapshot after the latest edit exceeds the bound", () => {
    const store = createSequenceDraftStore();
    store.write("campaign", draft());
    store.write("campaign", draft("x".repeat(500_001)));
    expect(store.unavailable("campaign")).toBe(true);
    expect(store.read("campaign")).toBeNull();
  });

  it("fences a late save even when both edits exceed retention capacity", () => {
    const store = createSequenceDraftStore();
    store.write("campaign", draft("x".repeat(500_001)));
    const submitted = store.snapshot("campaign");
    store.write("campaign", draft("y".repeat(500_001)));
    expect(store.remove("campaign", submitted)).toBe(false);
    expect(store.unavailable("campaign")).toBe(true);
  });

  it("a late save cannot clear a later editor's draft", () => {
    const store = createSequenceDraftStore();
    const submitted = draft("Submitted");
    store.write("campaign", submitted);
    store.write("campaign", draft("New edit"));
    expect(store.remove("campaign", submitted)).toBe(false);
    expect(store.read("campaign")?.subject).toBe("New edit");
    store.clear();
    expect(store.read("campaign")).toBeNull();
  });
});
