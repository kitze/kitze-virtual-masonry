import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_GAP,
  appendMasonryLayout,
  clampAspectRatio,
  computeColumnCount,
  computeColumnMetrics,
  computeColumnWidth,
  computeMasonryLayout,
  getVisibleColumns,
  heightFromAspectRatio,
  visibleSlice,
} from "./index";
import type { MasonryLayout, PlacedItem } from "./index";

const columnIds = (layout: MasonryLayout<{ id: string }>) =>
  layout.columns.map((column) => column.map(({ item }) => item.id));

describe("computeMasonryLayout (ported & extended)", () => {
  it("appends the next page into existing short columns without resetting them", () => {
    const page = [
      { height: 400, id: "a" },
      { height: 80, id: "b" },
      { height: 90, id: "c" },
    ];
    const before = computeMasonryLayout(page, {
      columnCount: 2,
      columnWidth: 200,
      gap: DEFAULT_GAP,
      getItemHeight: (item) => item.height,
    });
    const after = computeMasonryLayout([...page, { height: 100, id: "d" }], {
      columnCount: 2,
      columnWidth: 200,
      gap: DEFAULT_GAP,
      getItemHeight: (item) => item.height,
    });

    expect(columnIds(before)).toEqual([["a"], ["b", "c"]]);
    expect(columnIds(after)).toEqual([["a"], ["b", "c", "d"]]);

    // Existing cards keep identical coordinates
    expect(after.columns[0]?.[0]).toEqual(before.columns[0]?.[0]);
    expect(after.columns[1]?.[0]).toEqual(before.columns[1]?.[0]);
    expect(after.columns[1]?.[1]).toEqual(before.columns[1]?.[1]);
  });

  it("renders only tiles that intersect the viewport window", () => {
    const items = Array.from({ length: 1000 }, (_, index) => ({
      height: 100,
      id: String(index),
    }));
    const layout = computeMasonryLayout(items, {
      columnCount: 4,
      columnWidth: 200,
      gap: 8,
      getItemHeight: (item) => item.height,
    });

    // 250 items per column: 250 * 100 + 249 * 8 = 26992 (no trailing phantom gap)
    expect(layout.height).toBe(250 * 100 + 249 * 8);
    expect(layout.columnHeights).toEqual([26992, 26992, 26992, 26992]);

    const windowSlice = visibleSlice(layout.columns[0] ?? [], 1000, 1500);
    expect(windowSlice.length).toBeLessThan(10);
    expect(windowSlice[0]?.top).toBeLessThanOrEqual(1000);
    expect(windowSlice.at(-1)?.top).toBeLessThanOrEqual(1500);
  });

  it("preserves exact placement of every card across multi-page infinite scroll appends", () => {
    const heights = [120, 340, 95, 210, 180, 75, 420, 150, 260, 110, 195, 310];
    const allItems = Array.from({ length: 120 }, (_, i) => ({
      id: `item-${i}`,
      height: heights[i % heights.length]!,
    }));

    const page1 = allItems.slice(0, 25);
    const page2 = allItems.slice(0, 60);
    const page3 = allItems.slice(0, 120);

    const opts = {
      columnCount: 3,
      columnWidth: 240,
      gap: 12,
      getItemHeight: (item: { height: number }) => item.height,
    };

    const l1 = computeMasonryLayout(page1, opts);
    const l2 = computeMasonryLayout(page2, opts);
    const l3 = computeMasonryLayout(page3, opts);

    const toMap = (layout: MasonryLayout<{ id: string; height: number }>) => {
      const map = new Map<string, PlacedItem<{ id: string; height: number }>>();
      for (const col of layout.columns) {
        for (const placed of col) {
          map.set(placed.item.id, placed);
        }
      }
      return map;
    };

    const m1 = toMap(l1);
    const m2 = toMap(l2);
    const m3 = toMap(l3);

    for (const [id, placed] of m1) {
      expect(m2.get(id)).toEqual(placed);
      expect(m3.get(id)).toEqual(placed);
    }
    for (const [id, placed] of m2) {
      expect(m3.get(id)).toEqual(placed);
    }
  });

  it("supports O(delta) incremental appends via `previous` without re-measuring earlier items", () => {
    const initial = [
      { id: "a", height: 200 },
      { id: "b", height: 100 },
      { id: "c", height: 150 },
    ];
    const measure1 = vi.fn((item: { height: number }) => item.height);
    const layout1 = computeMasonryLayout(initial, {
      columnCount: 2,
      columnWidth: 180,
      gap: 8,
      getItemHeight: measure1,
    });
    expect(measure1).toHaveBeenCalledTimes(3);

    // Same items -> returns identical reference with 0 measurements
    const measureUnchanged = vi.fn((item: { height: number }) => item.height);
    const unchanged = computeMasonryLayout([...initial], {
      columnCount: 2,
      columnWidth: 180,
      gap: 8,
      getItemHeight: measureUnchanged,
      previous: layout1,
    });
    expect(unchanged).toBe(layout1);
    expect(measureUnchanged).not.toHaveBeenCalled();

    // Appended items -> measures ONLY the 2 new items
    const appended = [...initial, { id: "d", height: 120 }, { id: "e", height: 90 }];
    const measureDelta = vi.fn((item: { height: number }) => item.height);
    const layout2 = computeMasonryLayout(appended, {
      columnCount: 2,
      columnWidth: 180,
      gap: 8,
      getItemHeight: measureDelta,
      previous: layout1,
    });
    expect(measureDelta).toHaveBeenCalledTimes(2);

    const full = computeMasonryLayout(appended, {
      columnCount: 2,
      columnWidth: 180,
      gap: 8,
      getItemHeight: (item) => item.height,
    });
    expect(layout2).toEqual(full);
  });

  it("falls back cleanly from `previous` when geometry or prefix changes", () => {
    const items = [
      { id: "a", height: 100 },
      { id: "b", height: 200 },
    ];
    const prev = computeMasonryLayout(items, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      getItemHeight: (item) => item.height,
    });

    // Changed columnCount -> full recompute
    const resized = computeMasonryLayout(items, {
      columnCount: 3,
      columnWidth: 200,
      gap: 8,
      getItemHeight: (item) => item.height,
      previous: prev,
    });
    expect(resized.columnCount).toBe(3);

    // Replaced first item -> full recompute
    const mutated = [{ id: "z", height: 500 }, items[1]!];
    const recomputed = computeMasonryLayout(mutated, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      getItemHeight: (item) => item.height,
      previous: prev,
    });
    expect(recomputed.height).toBe(500);
    expect(recomputed.columns[0]?.[0]?.item.id).toBe("z");
  });

  it("supports custom `isSameItem` comparator with `previous`", () => {
    const page1 = [
      { id: "1", height: 100 },
      { id: "2", height: 150 },
    ];
    const layout1 = computeMasonryLayout(page1, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      getItemHeight: (item) => item.height,
    });

    // Cloned objects with matching IDs + one new item
    const page2 = [
      { id: "1", height: 100 },
      { id: "2", height: 150 },
      { id: "3", height: 80 },
    ];
    const getItemHeight = vi.fn((item: { height: number }) => item.height);
    const layout2 = computeMasonryLayout(page2, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      getItemHeight,
      previous: layout1,
      isSameItem: (a, b) => a.id === b.id,
    });

    expect(getItemHeight).toHaveBeenCalledTimes(1);
    expect(layout2.itemCount).toBe(3);
  });

  it("refreshes item references on prefix reuse without mutating previous layout", () => {
    const page1 = [
      { id: "1", title: "Old 1", height: 100 },
      { id: "2", title: "Old 2", height: 150 },
    ];
    const layout1 = computeMasonryLayout(page1, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      getItemHeight: (item) => item.height,
    });

    // Same-length replacement with custom comparator
    const updated1 = [
      { id: "1", title: "Updated 1", height: 100 },
      { id: "2", title: "Updated 2", height: 150 },
    ];
    const measureSameLen = vi.fn((item: { height: number }) => item.height);
    const sameLenLayout = computeMasonryLayout(updated1, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      getItemHeight: measureSameLen,
      previous: layout1,
      isSameItem: (a, b) => a.id === b.id,
    });

    expect(measureSameLen).not.toHaveBeenCalled();
    expect(sameLenLayout).not.toBe(layout1);
    expect(sameLenLayout.columns[0]?.[0]?.item).toBe(updated1[0]);
    expect(sameLenLayout.columns[1]?.[0]?.item).toBe(updated1[1]);
    // Previous layout remains untouched
    expect(layout1.columns[0]?.[0]?.item).toBe(page1[0]);
    expect(layout1.columns[1]?.[0]?.item).toBe(page1[1]);

    // Append with replaced prefix items
    const appended = [
      { id: "1", title: "Newest 1", height: 100 },
      { id: "2", title: "Newest 2", height: 150 },
      { id: "3", title: "Item 3", height: 80 },
    ];
    const measureAppend = vi.fn((item: { height: number }) => item.height);
    const appendedLayout = computeMasonryLayout(appended, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      getItemHeight: measureAppend,
      previous: layout1,
      isSameItem: (a, b) => a.id === b.id,
    });

    expect(measureAppend).toHaveBeenCalledTimes(1);
    expect(appendedLayout.columns[0]?.[0]?.item).toBe(appended[0]);
    expect(appendedLayout.columns[1]?.[0]?.item).toBe(appended[1]);
    expect(appendedLayout.columns[0]?.[1]?.item).toBe(appended[2]);
    expect(layout1.columns[0]?.[0]?.item).toBe(page1[0]);
  });

  it("invalidates cached prefix when measurementKey changes and propagates it on append", () => {
    const items = [
      { id: "a", height: 100 },
      { id: "b", height: 200 },
      { id: "c", height: 100 },
    ];

    const first = computeMasonryLayout(items, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      measurementKey: "compact",
      getItemHeight: (item) => item.height,
    });
    // col 0: a(100), c(100) -> 208; col 1: b(200)
    expect(columnIds(first)).toEqual([["a", "c"], ["b"]]);
    expect(first.measurementKey).toBe("compact");

    // Matching measurementKey reuses layout with 0 calls
    const reuseMeasure = vi.fn((item: { height: number }) => item.height);
    const reused = computeMasonryLayout(items, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      measurementKey: "compact",
      previous: first,
      getItemHeight: reuseMeasure,
    });
    expect(reused).toBe(first);
    expect(reuseMeasure).not.toHaveBeenCalled();

    // Changed measurementKey recomputes even with identical item references,
    // altering subsequent column assignments
    const expanded = computeMasonryLayout(items, {
      columnCount: 2,
      columnWidth: 200,
      gap: 8,
      measurementKey: "expanded",
      previous: first,
      getItemHeight: (item) => (item.id === "a" ? 300 : item.height),
    });
    // Now a is 300 (> b's 200), so c moves to col 1!
    expect(columnIds(expanded)).toEqual([["a"], ["b", "c"]]);
    expect(expanded.measurementKey).toBe("expanded");

    // appendMasonryLayout preserves measurementKey
    const appended = appendMasonryLayout(
      expanded,
      [{ id: "d", height: 50 }],
      (item) => item.height
    );
    expect(appended.measurementKey).toBe("expanded");
  });

  it("appendMasonryLayout matches full layout and leaves previous immutable", () => {
    const page1 = [
      { id: "a", height: 300 },
      { id: "b", height: 120 },
      { id: "c", height: 140 },
    ];
    const page2 = [
      { id: "d", height: 220 },
      { id: "e", height: 90 },
    ];

    const layout1 = computeMasonryLayout(page1, {
      columnCount: 2,
      columnWidth: 160,
      gap: 10,
      getItemHeight: (item) => item.height,
    });
    const snapshotBefore = structuredClone(layout1);

    const appended = appendMasonryLayout(layout1, page2, (item) => item.height);
    const full = computeMasonryLayout([...page1, ...page2], {
      columnCount: 2,
      columnWidth: 160,
      gap: 10,
      getItemHeight: (item) => item.height,
    });

    expect(appended).toEqual(full);
    expect(layout1).toEqual(snapshotBefore);
    expect(appendMasonryLayout(layout1, [], (item) => item.height)).toBe(layout1);
  });

  it("handles edge cases: empty list, invalid heights, zero gap, tie breaking, and left offsets", () => {
    const empty = computeMasonryLayout([], {
      columnCount: 3,
      columnWidth: 200,
      gap: 16,
      getItemHeight: () => 100,
    });
    expect(empty.height).toBe(0);
    expect(empty.itemCount).toBe(0);
    expect(empty.columns).toEqual([[], [], []]);
    expect(empty.columnHeights).toEqual([0, 0, 0]);

    const weird = computeMasonryLayout(
      [
        { h: -50 },
        { h: Number.NaN },
        { h: Number.POSITIVE_INFINITY },
        { h: 100 },
      ],
      {
        columnCount: 2,
        columnWidth: 150,
        gap: 10,
        getItemHeight: (item) => item.h,
      }
    );
    expect(weird.columns[0]?.[0]?.left).toBe(0);
    expect(weird.columns[1]?.[0]?.left).toBe(160);
    expect(weird.columns[0]?.[0]?.height).toBe(0);
    expect(weird.columns[1]?.[0]?.height).toBe(0);
    expect(weird.height).toBe(110);
  });
});

describe("column & aspect-ratio helpers", () => {
  it("keeps extreme source dimensions from creating enormous or tiny tiles", () => {
    expect(clampAspectRatio(100, 1000)).toBe(0.7);
    expect(clampAspectRatio(1000, 100)).toBe(1.8);
    expect(clampAspectRatio(150, 100)).toBe(1.5);
  });

  it("handles invalid dimensions and custom bounds in clampAspectRatio", () => {
    expect(clampAspectRatio(0, 100)).toBe(1);
    expect(clampAspectRatio(100, 0)).toBe(1);
    expect(clampAspectRatio(-50, 100)).toBe(1);
    expect(clampAspectRatio(Number.NaN, 100, { fallback: 1.25 })).toBe(1.25);
    expect(clampAspectRatio(100, 1000, { min: 0.5, max: 2.5 })).toBe(0.5);
    expect(clampAspectRatio(1000, 100, { min: 0.5, max: 2.5 })).toBe(2.5);
  });

  it("computes heights with square artwork + fixed chrome growing 1:1 with column width", () => {
    // Mirrors sponsorTileHeight behavior: aspectRatio = 1 + fixed chrome height
    const chrome = 67;
    expect(heightFromAspectRatio(180, 1, chrome)).toBe(247);
    expect(
      heightFromAspectRatio(240, 1, chrome) - heightFromAspectRatio(180, 1, chrome)
    ).toBe(60);
    expect(heightFromAspectRatio(200, 2)).toBe(100);
    expect(heightFromAspectRatio(200, 0, 50)).toBe(250);
  });

  it("computes responsive column counts and widths accurately", () => {
    // Matches sponsored-grid.tsx math: Math.max(2, Math.floor((width + 8) / 188))
    expect(
      computeColumnCount(380, { minColumnWidth: 180, gap: 8, minColumns: 2 })
    ).toBe(2);
    expect(
      computeColumnCount(560, { minColumnWidth: 180, gap: 8, minColumns: 2 })
    ).toBe(3);
    expect(
      computeColumnCount(100, { minColumnWidth: 180, gap: 8, minColumns: 2 })
    ).toBe(2);
    expect(
      computeColumnCount(2000, {
        minColumnWidth: 180,
        gap: 8,
        minColumns: 2,
        maxColumns: 5,
      })
    ).toBe(5);
    expect(computeColumnCount(1200, { columns: 4 })).toBe(4);
    expect(computeColumnWidth(380, 2, 8)).toBe(186);

    const metrics = computeColumnMetrics({
      containerWidth: 800,
      minColumnWidth: 180,
      gap: 16,
    });
    expect(metrics.columnCount).toBe(4);
    expect(metrics.columnWidth).toBe((800 - 3 * 16) / 4);
    expect(metrics.gap).toBe(16);
  });
});

describe("visibleSlice & getVisibleColumns binary search edge cases", () => {
  it("handles empty inputs, inverted ranges, and out-of-bounds ranges", () => {
    expect(visibleSlice([], 0, 1000)).toEqual([]);

    const column = [
      { id: "a", top: 0, height: 100 },
      { id: "b", top: 108, height: 100 },
      { id: "c", top: 216, height: 100 },
    ];

    expect(visibleSlice(column, 500, 200)).toEqual([]);
    expect(visibleSlice(column, -500, -1)).toEqual([]);
    expect(visibleSlice(column, 317, 1000)).toEqual([]);
    expect(visibleSlice(column, -100, 1000)).toEqual(column);
  });

  it("handles exact boundary touching (inclusive interval intersection)", () => {
    const column = [
      { id: "a", top: 0, height: 100 },
      { id: "b", top: 108, height: 100 },
      { id: "c", top: 216, height: 100 },
    ];

    // Touching bottom of 'a' (100) and top of 'b' (108)
    expect(visibleSlice(column, 100, 108).map((x) => x.id)).toEqual(["a", "b"]);
    // Strictly inside gap (101..107)
    expect(visibleSlice(column, 101, 107)).toEqual([]);
    // Touching top of 'c' (216)
    expect(visibleSlice(column, 209, 216).map((x) => x.id)).toEqual(["c"]);
    // Touching bottom of 'c' (316)
    expect(visibleSlice(column, 316, 400).map((x) => x.id)).toEqual(["c"]);
  });

  it("includes tall tiles that completely span across the viewport", () => {
    const column = [
      { id: "short", top: 0, height: 100 },
      { id: "giant", top: 108, height: 4000 },
      { id: "after", top: 4116, height: 100 },
    ];

    expect(visibleSlice(column, 1000, 1500).map((x) => x.id)).toEqual(["giant"]);
  });

  it("handles zero-height items and zero gap", () => {
    const column = [
      { id: "z1", top: 0, height: 0 },
      { id: "z2", top: 0, height: 0 },
      { id: "a", top: 0, height: 50 },
      { id: "b", top: 50, height: 0 },
    ];
    expect(visibleSlice(column, 0, 0).map((x) => x.id)).toEqual(["z1", "z2", "a"]);
    expect(visibleSlice(column, 50, 50).map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("matches linear scan oracle across hundreds of random windows", () => {
    const items = Array.from({ length: 300 }, (_, i) => ({
      id: i,
      height: 30 + ((i * 73) % 350),
    }));
    const layout = computeMasonryLayout(items, {
      columnCount: 3,
      columnWidth: 200,
      gap: 8,
      getItemHeight: (item) => item.height,
    });

    const column = layout.columns[0]!;
    const maxY = layout.height;

    let seed = 42;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };

    for (let trial = 0; trial < 200; trial += 1) {
      const start = Math.floor(nextRand() * (maxY + 400)) - 200;
      const span = Math.floor(nextRand() * 2000);
      const end = start + span;

      const expected = column.filter(
        (entry) => entry.top + entry.height >= start && entry.top <= end
      );
      const actual = visibleSlice(column, start, end);
      expect(actual).toEqual(expected);
    }

    const allVisible = getVisibleColumns(layout, 500, 1200);
    expect(allVisible).toHaveLength(3);
    for (let c = 0; c < 3; c += 1) {
      expect(allVisible[c]).toEqual(visibleSlice(layout.columns[c]!, 500, 1200));
    }
  });

  it("handles overlapping caller-supplied spans sorted by top accurately", () => {
    const overlapping = [
      { id: "tall", top: 0, height: 100 },
      { id: "tiny", top: 10, height: 1 },
    ];
    expect(visibleSlice(overlapping, 50, 60).map((x) => x.id)).toEqual(["tall"]);

    // Randomized overlapping spans oracle
    let seed = 99;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };
    const spans = Array.from({ length: 80 }, (_, id) => ({
      id,
      top: Math.floor(nextRand() * 1000),
      height: Math.floor(nextRand() * 400),
    })).sort((a, b) => a.top - b.top);

    for (let trial = 0; trial < 100; trial += 1) {
      const start = Math.floor(nextRand() * 1400) - 100;
      const end = start + Math.floor(nextRand() * 300);
      const expected = spans.filter(
        (s) => s.top + s.height >= start && s.top <= end
      );
      expect(visibleSlice(spans, start, end)).toEqual(expected);
    }
  });
});
