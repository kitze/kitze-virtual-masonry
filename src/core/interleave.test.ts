import { describe, expect, it } from "vitest";

import { interleaveSlots } from "./interleave";

describe("interleaveSlots", () => {
  it("interleaves slots after every N items", () => {
    const items = ["a", "b", "c", "d", "e", "f", "g"];
    const slots = ["ad-1", "ad-2", "ad-3"];

    const entries = interleaveSlots(items, {
      slots,
      every: 2,
      getItemKey: (item) => item,
      getSlotKey: (slot) => slot,
    });

    expect(entries.map((e) => e.key)).toEqual([
      "a",
      "b",
      "ad-1",
      "c",
      "d",
      "ad-2",
      "e",
      "f",
      "ad-3",
      "g",
    ]);
  });

  it("supports responsive cadence based on columnCount and periodic placeholder injection (sponsored-grid pattern)", () => {
    const items = Array.from({ length: 13 }, (_, i) => ({ id: `gif-${i + 1}` }));
    type AdSlot = { id: string; placeholder?: boolean };
    const sponsors: AdSlot[] = [
      { id: "sp-1" },
      { id: "sp-2" },
      { id: "sp-3" },
    ];

    // 2 columns -> spacing 4, placeholder every 12 items
    const twoCol = interleaveSlots(items, {
      slots: sponsors,
      every: (cols) => (cols === 2 ? 4 : 2),
      columnCount: 2,
      appendRemaining: true,
      getItemKey: (g) => g.id,
      getSlotKey: (s, slotIndex) =>
        s.placeholder ? `placeholder-${slotIndex}` : s.id,
      injectSlot: ({ itemCount }) =>
        itemCount % 12 === 0 ? { id: `avail-${itemCount}`, placeholder: true } : null,
    });

    expect(twoCol.map((e) => e.key)).toEqual([
      "gif-1",
      "gif-2",
      "gif-3",
      "gif-4",
      "sp-1",
      "gif-5",
      "gif-6",
      "gif-7",
      "gif-8",
      "sp-2",
      "gif-9",
      "gif-10",
      "gif-11",
      "gif-12",
      "sp-3",
      "placeholder-3",
      "gif-13",
    ]);

    // 4 columns -> spacing 2
    const fourCol = interleaveSlots(items.slice(0, 6), {
      slots: sponsors,
      every: (cols) => (cols === 2 ? 4 : 2),
      columnCount: 4,
      getItemKey: (g) => g.id,
      getSlotKey: (s) => s.id,
    });

    expect(fourCol.map((e) => e.key)).toEqual([
      "gif-1",
      "gif-2",
      "sp-1",
      "gif-3",
      "gif-4",
      "sp-2",
      "gif-5",
      "gif-6",
      "sp-3",
    ]);
  });

  it("appends remaining unused slots for short or empty item sets when appendRemaining is true", () => {
    const short = interleaveSlots(["x"], {
      slots: ["s1", "s2"],
      every: 4,
      appendRemaining: true,
      getItemKey: (x) => x,
      getSlotKey: (s) => s,
    });
    expect(short.map((e) => e.key)).toEqual(["x", "s1", "s2"]);

    const empty = interleaveSlots([], {
      slots: ["s1", "s2"],
      every: 4,
      appendRemaining: true,
      getSlotKey: (s) => s,
    });
    expect(empty.map((e) => e.key)).toEqual(["s1", "s2"]);
  });

  it("supports repeating slots cyclically with unique emission indices", () => {
    const entries = interleaveSlots(["1", "2", "3", "4", "5", "6"], {
      slots: ["A", "B"],
      every: 2,
      repeat: true,
      getItemKey: (x) => x,
      getSlotKey: (s, slotIndex, sourceIndex) => `${s}-${slotIndex}-${sourceIndex}`,
    });

    expect(entries.map((e) => e.key)).toEqual([
      "1",
      "2",
      "A-0-0",
      "3",
      "4",
      "B-1-1",
      "5",
      "6",
      "A-2-0",
    ]);
  });

  it("supports custom startAfter including startAfter: 0", () => {
    const leading = interleaveSlots(["a", "b", "c", "d"], {
      slots: ["s1", "s2", "s3"],
      startAfter: 0,
      every: 2,
      getItemKey: (x) => x,
      getSlotKey: (s) => s,
    });
    expect(leading.map((e) => e.key)).toEqual(["s1", "a", "b", "s2", "c", "d", "s3"]);

    const offset = interleaveSlots(["a", "b", "c", "d", "e", "f"], {
      slots: ["s1", "s2"],
      startAfter: 1,
      every: 3,
      getItemKey: (x) => x,
      getSlotKey: (s) => s,
    });
    expect(offset.map((e) => e.key)).toEqual(["a", "s1", "b", "c", "d", "s2", "e", "f"]);

    // Fractional / negative startAfter values normalize to 0 consistently
    for (const rawStartAfter of [0.5, -1]) {
      const normalizedLeading = interleaveSlots(["a", "b", "c", "d"], {
        slots: ["s1", "s2", "s3"],
        startAfter: rawStartAfter,
        every: 2,
        getItemKey: (x) => x,
        getSlotKey: (s) => s,
      });
      expect(normalizedLeading.map((e) => e.key)).toEqual([
        "s1",
        "a",
        "b",
        "s2",
        "c",
        "d",
        "s3",
      ]);
    }
  });

  it("deduplicates content items by key or by reference when dedupe is true", () => {
    const byKey = interleaveSlots(
      [{ id: "a" }, { id: "b" }, { id: "a" }, { id: "c" }, { id: "b" }],
      {
        dedupe: true,
        getItemKey: (item) => item.id,
      }
    );
    expect(byKey.map((e) => e.key)).toEqual(["a", "b", "c"]);

    const objA = { v: 1 };
    const objB = { v: 2 };
    const byRef = interleaveSlots([objA, objB, objA], { dedupe: true });
    expect(byRef).toHaveLength(2);
    expect(byRef[0]?.kind === "item" && byRef[0].item).toBe(objA);
    expect(byRef[1]?.kind === "item" && byRef[1].item).toBe(objB);
  });

  it("supports array return from injectSlot and safely ignores non-positive every", () => {
    const multi = interleaveSlots(["a", "b"], {
      slots: ["ignored"],
      every: 0,
      getItemKey: (x) => x,
      getSlotKey: (s, i) => `${s}-${i}`,
      injectSlot: ({ itemCount }) => (itemCount === 1 ? ["p1", "p2"] : undefined),
    });
    expect(multi.map((e) => e.key)).toEqual(["a", "p1-0", "p2-1", "b"]);
  });

  it("supports array-valued slot payloads when wrapped as a batch and rejects ambiguous unwrapped arrays at compile time", () => {
    const entries = interleaveSlots<string, readonly string[]>(["item"], {
      getItemKey: (x) => x,
      getSlotKey: (slot) => slot.join("+"),
      injectSlot: () => [["red", "blue"]],
    });

    expect(entries).toHaveLength(2);
    expect(entries[1]?.kind).toBe("slot");
    if (entries[1]?.kind === "slot") {
      expect(entries[1].slot).toEqual(["red", "blue"]);
      expect(entries[1].key).toBe("red+blue");
    }

    // Compile-time check: unwrapped array-valued slot is rejected
    interleaveSlots<string, readonly string[]>(["item"], {
      // @ts-expect-error array-valued slots must be wrapped in an outer batch array
      injectSlot: () => ["red", "blue"],
    });
  });
});
