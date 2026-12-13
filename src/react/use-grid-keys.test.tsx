import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Suspense, startTransition, useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MasonryEntry, MasonryLayout } from "../core";
import { findNextGridCell, useGridKeys } from "./use-grid-keys";
import type { UseGridKeysOptions } from "./use-grid-keys";
import { VirtualMasonry } from "./virtual-masonry";

interface CellSpec {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

const makeRect = (spec: CellSpec): DOMRect => ({
  left: spec.left,
  top: spec.top,
  right: spec.left + spec.width,
  bottom: spec.top + spec.height,
  width: spec.width,
  height: spec.height,
  x: spec.left,
  y: spec.top,
  toJSON: () => ({}),
});

/**
 * Staggered 2-column masonry layout in column-major DOM order (matching VirtualMasonry):
 *
 *   Col 0 (x: 0..200)        Col 1 (x: 210..410)
 *   ┌──────────────────┐     ┌──────────────────┐
 *   │ a (0..100)       │     │ b (0..180)       │
 *   └──────────────────┘     │                  │
 *   ┌──────────────────┐     └──────────────────┘
 *   │ c (110..310)     │     ┌──────────────────┐
 *   │                  │     │ d (190..290)     │
 *   └──────────────────┘     └──────────────────┘
 *   ┌──────────────────┐     ┌──────────────────┐
 *   │ e (320..420)     │     │ f (300..440)     │
 *   └──────────────────┘     └──────────────────┘
 */
const STAGGERED_CELLS: CellSpec[] = [
  // Column 0 first in DOM (column-major!)
  { id: "a", left: 0, top: 0, width: 200, height: 100 },
  { id: "c", left: 0, top: 110, width: 200, height: 200 },
  { id: "e", left: 0, top: 320, width: 200, height: 100 },
  // Column 1 second in DOM
  { id: "b", left: 210, top: 0, width: 200, height: 180 },
  { id: "d", left: 210, top: 190, width: 200, height: 100 },
  { id: "f", left: 210, top: 300, width: 200, height: 140 },
];

const GridHarness = ({
  cells = STAGGERED_CELLS,
  hookOptions,
}: {
  cells?: CellSpec[];
  hookOptions?: Omit<UseGridKeysOptions, "gridRef">;
}) => {
  const gridRef = useRef<HTMLDivElement>(null);
  useGridKeys({ gridRef, ...hookOptions });

  return (
    <div>
      <input data-testid="search-input" type="text" />
      <textarea data-testid="notes-area" />
      <select data-testid="sort-select">
        <option value="top">Top</option>
      </select>
      <div data-testid="rich-editor" contentEditable suppressContentEditableWarning>
        Edit me
      </div>
      <div ref={gridRef} data-testid="grid">
        {cells.map((cell) => (
          <button
            key={cell.id}
            type="button"
            data-grid-cell=""
            data-testid={`cell-${cell.id}`}
            ref={(node) => {
              if (node) {
                node.getBoundingClientRect = () => makeRect(cell);
                node.scrollIntoView = vi.fn();
              }
            }}
          >
            {cell.id}
          </button>
        ))}
      </div>
    </div>
  );
};

describe("useGridKeys", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("navigates spatially across uneven masonry cards with Arrow keys", () => {
    const onFocusChange = vi.fn();
    const { getByTestId } = render(
      <GridHarness hookOptions={{ onFocusChange }} />
    );

    const a = getByTestId("cell-a");
    const b = getByTestId("cell-b");
    const c = getByTestId("cell-c");
    const d = getByTestId("cell-d");
    const e = getByTestId("cell-e");
    const f = getByTestId("cell-f");

    a.focus();
    expect(document.activeElement).toBe(a);

    fireEvent.keyDown(a, { key: "ArrowRight" });
    expect(document.activeElement).toBe(b);
    expect(onFocusChange).toHaveBeenLastCalledWith(b, "right");

    fireEvent.keyDown(b, { key: "ArrowDown" });
    expect(document.activeElement).toBe(d);

    fireEvent.keyDown(d, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(c);

    fireEvent.keyDown(c, { key: "ArrowDown" });
    expect(document.activeElement).toBe(e);

    fireEvent.keyDown(e, { key: "ArrowRight" });
    expect(document.activeElement).toBe(f);

    fireEvent.keyDown(f, { key: "ArrowUp" });
    expect(document.activeElement).toBe(d);
  });

  it("jumps to spatial first cell on Home and spatial last cell on End despite column-major DOM order", () => {
    const onFocusChange = vi.fn();
    const { getByTestId } = render(
      <GridHarness hookOptions={{ onFocusChange }} />
    );

    const d = getByTestId("cell-d");
    const a = getByTestId("cell-a");
    const e = getByTestId("cell-e");

    d.focus();
    fireEvent.keyDown(d, { key: "Home" });
    expect(document.activeElement).toBe(a);
    expect(onFocusChange).toHaveBeenLastCalledWith(a, "home");

    // Spatially bottom-most top is 'e' (top: 320 vs 'f' top: 300)
    fireEvent.keyDown(a, { key: "End" });
    expect(document.activeElement).toBe(e);
    expect(onFocusChange).toHaveBeenLastCalledWith(e, "end");
  });

  it("invokes onActivate on Enter when a cell is focused and ignores Enter outside cells", () => {
    const onActivate = vi.fn();
    const { getByTestId } = render(
      <GridHarness hookOptions={{ onActivate }} />
    );

    // Outside grid: Enter does not fire onActivate
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onActivate).not.toHaveBeenCalled();

    const c = getByTestId("cell-c");
    c.focus();
    fireEvent.keyDown(c, { key: "Enter" });
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onActivate.mock.calls[0]?.[0]).toBe(c);
  });

  it("auto-focuses the first visible cell on arrow press when nothing is focused", () => {
    const shiftedCells: CellSpec[] = [
      { id: "above", left: 0, top: -150, width: 200, height: 100 }, // bottom = -50 (scrolled out)
      { id: "visible", left: 0, top: 80, width: 200, height: 100 }, // bottom = 180 (> 60)
    ];

    const { getByTestId } = render(
      <GridHarness
        cells={shiftedCells}
        hookOptions={{ viewportTopOffset: 60 }}
      />
    );

    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(document.activeElement).toBe(getByTestId("cell-visible"));
  });

  it("ignores keyboard events from editable elements (input, textarea, select, contenteditable)", () => {
    const onFocusChange = vi.fn();
    const { getByTestId } = render(
      <GridHarness hookOptions={{ onFocusChange, blurEditableOnEscape: true }} />
    );

    for (const id of ["search-input", "notes-area", "sort-select", "rich-editor"]) {
      const el = getByTestId(id);
      el.focus();
      fireEvent.keyDown(el, { key: "ArrowDown" });
      fireEvent.keyDown(el, { key: "Home" });
      fireEvent.keyDown(el, { key: "Enter" });
      expect(onFocusChange).not.toHaveBeenCalled();
    }

    // Optional Escape blur
    const input = getByTestId("search-input");
    input.focus();
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(document.activeElement).not.toBe(input);
  });

  it("ignores modifier keys, open dialogs, custom shouldIgnore, and out-of-scope events", () => {
    const onFocusChange = vi.fn();
    const { getByTestId } = render(
      <>
        <GridHarness
          hookOptions={{
            onFocusChange,
            shouldIgnore: (e) => e.shiftKey,
          }}
        />
      </>
    );

    const a = getByTestId("cell-a");
    a.focus();

    fireEvent.keyDown(a, { key: "ArrowRight", metaKey: true });
    fireEvent.keyDown(a, { key: "ArrowRight", ctrlKey: true });
    fireEvent.keyDown(a, { key: "ArrowRight", altKey: true });
    fireEvent.keyDown(a, { key: "ArrowRight", shiftKey: true });
    expect(onFocusChange).not.toHaveBeenCalled();

    // Open modal dialog blocks navigation
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.appendChild(dialog);
    try {
      fireEvent.keyDown(a, { key: "ArrowRight" });
      expect(onFocusChange).not.toHaveBeenCalled();
    } finally {
      dialog.remove();
    }
  });

  it("respects scope='grid' and enabled=false", () => {
    const onFocusChange = vi.fn();
    const { getByTestId, rerender } = render(
      <GridHarness hookOptions={{ scope: "grid", onFocusChange }} />
    );

    // Window keydown outside grid is ignored in scope='grid'
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(onFocusChange).not.toHaveBeenCalled();

    // Inside grid works
    const a = getByTestId("cell-a");
    a.focus();
    fireEvent.keyDown(a, { key: "ArrowRight" });
    expect(document.activeElement).toBe(getByTestId("cell-b"));

    // Disabled ignores even inside grid
    rerender(
      <GridHarness hookOptions={{ scope: "grid", enabled: false, onFocusChange }} />
    );
    fireEvent.keyDown(getByTestId("cell-b"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(getByTestId("cell-b"));
  });

  it("integrates seamlessly with <VirtualMasonry />", () => {
    const items = [
      { id: "m1", height: 100 },
      { id: "m2", height: 100 },
      { id: "m3", height: 100 },
      { id: "m4", height: 100 },
    ];
    const activated: string[] = [];

    const Integrated = () => {
      const gridRef = useRef<HTMLDivElement>(null);
      useGridKeys({
        gridRef,
        onActivate: (cell) => {
          activated.push(cell.dataset.itemId ?? "");
        },
      });

      return (
        <VirtualMasonry
          ref={gridRef}
          items={items}
          columns={2}
          gap={10}
          initialWidth={410}
          getItemKey={(item) => item.id}
          getItemHeight={(item) => item.height}
          renderItem={(item, ctx) => (
            <button
              type="button"
              data-grid-cell=""
              data-item-id={item.id}
              ref={(node) => {
                if (node) {
                  node.getBoundingClientRect = () =>
                    makeRect({
                      id: item.id,
                      left: ctx.left,
                      top: ctx.top,
                      width: ctx.width,
                      height: ctx.height,
                    });
                  node.scrollIntoView = vi.fn();
                }
              }}
            >
              {item.id}
            </button>
          )}
        />
      );
    };

    const { container } = render(<Integrated />);
    const m1 = container.querySelector<HTMLButtonElement>('[data-item-id="m1"]')!;
    const m2 = container.querySelector<HTMLButtonElement>('[data-item-id="m2"]')!;
    const m4 = container.querySelector<HTMLButtonElement>('[data-item-id="m4"]')!;

    m1.focus();
    fireEvent.keyDown(m1, { key: "ArrowRight" });
    expect(document.activeElement).toBe(m2);

    fireEvent.keyDown(m2, { key: "ArrowDown" });
    expect(document.activeElement).toBe(m4);

    fireEvent.keyDown(m4, { key: "Enter" });
    expect(activated).toEqual(["m4"]);
  });

  it("findNextGridCell returns null when no candidate exists in that direction", () => {
    const el1 = document.createElement("button");
    const el2 = document.createElement("button");
    el1.getBoundingClientRect = () =>
      makeRect({ id: "1", left: 0, top: 0, width: 100, height: 100 });
    el2.getBoundingClientRect = () =>
      makeRect({ id: "2", left: 110, top: 0, width: 100, height: 100 });

    expect(findNextGridCell([el1, el2], el1, "left")).toBeNull();
    expect(findNextGridCell([el1, el2], el1, "up")).toBeNull();
    expect(findNextGridCell([el1, el2], el1, "right")).toBe(el2);
  });

  it("handles nested interactive buttons inside cells, autoFocusOnArrow: false, and Home/End outside grid", () => {
    const onActivate = vi.fn();
    const onFocusChange = vi.fn();

    const NestedHarness = () => {
      const gridRef = useRef<HTMLDivElement>(null);
      useGridKeys({
        gridRef,
        autoFocusOnArrow: false,
        onActivate,
        onFocusChange,
      });

      return (
        <div ref={gridRef}>
          <div
            tabIndex={0}
            data-grid-cell=""
            data-testid="card-1"
            ref={(node) => {
              if (node) {
                node.getBoundingClientRect = () =>
                  makeRect({ id: "1", left: 0, top: 0, width: 200, height: 100 });
                node.scrollIntoView = vi.fn();
              }
            }}
          >
            <button type="button" data-testid="nested-like">
              Like
            </button>
          </div>
          <div
            tabIndex={0}
            data-grid-cell=""
            data-testid="card-2"
            ref={(node) => {
              if (node) {
                node.getBoundingClientRect = () =>
                  makeRect({ id: "2", left: 210, top: 0, width: 200, height: 100 });
                node.scrollIntoView = vi.fn();
              }
            }}
          >
            Card 2
          </div>
        </div>
      );
    };

    const { getByTestId } = render(<NestedHarness />);

    // autoFocusOnArrow: false and Home/End outside grid do not hijack focus
    fireEvent.keyDown(window, { key: "ArrowDown" });
    fireEvent.keyDown(window, { key: "Home" });
    fireEvent.keyDown(window, { key: "End" });
    expect(onFocusChange).not.toHaveBeenCalled();

    // Enter on nested button does NOT trigger card onActivate
    const nestedBtn = getByTestId("nested-like");
    nestedBtn.focus();
    fireEvent.keyDown(nestedBtn, { key: "Enter" });
    expect(onActivate).not.toHaveBeenCalled();

    // Arrow key from nested element still navigates to neighbor card
    fireEvent.keyDown(nestedBtn, { key: "ArrowRight" });
    expect(document.activeElement).toBe(getByTestId("card-2"));
  });

  it("handles scope='grid' after conditional mounting and keyed node replacement", () => {
    const onFocusChange = vi.fn();

    const ConditionalGrid = ({
      mounted,
      gridKey,
    }: {
      mounted: boolean;
      gridKey: string;
    }) => {
      const gridRef = useRef<HTMLDivElement>(null);
      useGridKeys({ gridRef, scope: "grid", onFocusChange });

      if (!mounted) {
        return <div data-testid="placeholder" />;
      }

      return (
        <div key={gridKey} ref={gridRef} data-testid={`grid-${gridKey}`}>
          <button
            type="button"
            data-grid-cell=""
            data-testid={`${gridKey}-1`}
            ref={(node) => {
              if (node) {
                node.getBoundingClientRect = () =>
                  makeRect({ id: "1", left: 0, top: 0, width: 100, height: 100 });
                node.scrollIntoView = vi.fn();
              }
            }}
          >
            1
          </button>
          <button
            type="button"
            data-grid-cell=""
            data-testid={`${gridKey}-2`}
            ref={(node) => {
              if (node) {
                node.getBoundingClientRect = () =>
                  makeRect({ id: "2", left: 110, top: 0, width: 100, height: 100 });
                node.scrollIntoView = vi.fn();
              }
            }}
          >
            2
          </button>
        </div>
      );
    };

    // Start unmounted
    const { rerender, getByTestId } = render(
      <ConditionalGrid mounted={false} gridKey="g1" />
    );

    // Mount later with same ref object
    rerender(<ConditionalGrid mounted={true} gridKey="g1" />);
    const g1Cell1 = getByTestId("g1-1");
    const g1Cell2 = getByTestId("g1-2");
    g1Cell1.focus();
    fireEvent.keyDown(g1Cell1, { key: "ArrowRight" });
    expect(document.activeElement).toBe(g1Cell2);

    // Replace grid DOM node via key while keeping ref object
    const oldGrid = getByTestId("grid-g1");
    rerender(<ConditionalGrid mounted={true} gridKey="g2" />);

    onFocusChange.mockClear();
    // Old detached grid must not react
    fireEvent.keyDown(oldGrid, { key: "ArrowRight" });
    expect(onFocusChange).not.toHaveBeenCalled();

    // New grid handles events
    const g2Cell1 = getByTestId("g2-1");
    const g2Cell2 = getByTestId("g2-2");
    g2Cell1.focus();
    fireEvent.keyDown(g2Cell1, { key: "ArrowRight" });
    expect(document.activeElement).toBe(g2Cell2);
    expect(onFocusChange).toHaveBeenCalledWith(g2Cell2, "right");
  });

  it("prevents multiple independent or nested grids from stealing keyboard focus", () => {
    const DualGrid = ({
      selectorA = "[data-grid-cell]",
      selectorB = "[data-grid-cell]",
    }: {
      selectorA?: string;
      selectorB?: string;
    }) => {
      const refA = useRef<HTMLDivElement>(null);
      const refB = useRef<HTMLDivElement>(null);
      useGridKeys({ gridRef: refA, cellSelector: selectorA });
      useGridKeys({ gridRef: refB, cellSelector: selectorB });

      const attrA = selectorA === "[data-grid-cell]" ? "data-grid-cell" : "data-cell-a";
      const attrB = selectorB === "[data-grid-cell]" ? "data-grid-cell" : "data-cell-b";

      return (
        <div>
          <div ref={refA} data-testid="grid-a">
            <button
              type="button"
              {...{ [attrA]: "" }}
              data-testid="a1"
              ref={(n) => {
                if (n) {
                  n.getBoundingClientRect = () =>
                    makeRect({ id: "a1", left: 0, top: 0, width: 100, height: 100 });
                  n.scrollIntoView = vi.fn();
                }
              }}
            >
              A1
            </button>
            <button
              type="button"
              {...{ [attrA]: "" }}
              data-testid="a2"
              ref={(n) => {
                if (n) {
                  n.getBoundingClientRect = () =>
                    makeRect({ id: "a2", left: 110, top: 0, width: 100, height: 100 });
                  n.scrollIntoView = vi.fn();
                }
              }}
            >
              A2
            </button>
          </div>
          <div ref={refB} data-testid="grid-b">
            <button
              type="button"
              {...{ [attrB]: "" }}
              data-testid="b1"
              ref={(n) => {
                if (n) {
                  n.getBoundingClientRect = () =>
                    makeRect({ id: "b1", left: 0, top: 200, width: 100, height: 100 });
                  n.scrollIntoView = vi.fn();
                }
              }}
            >
              B1
            </button>
            <button
              type="button"
              {...{ [attrB]: "" }}
              data-testid="b2"
              ref={(n) => {
                if (n) {
                  n.getBoundingClientRect = () =>
                    makeRect({ id: "b2", left: 110, top: 200, width: 100, height: 100 });
                  n.scrollIntoView = vi.fn();
                }
              }}
            >
              B2
            </button>
          </div>
        </div>
      );
    };

    // Same cellSelector
    const { getByTestId, unmount } = render(<DualGrid />);
    const b1 = getByTestId("b1");
    b1.focus();
    fireEvent.keyDown(b1, { key: "ArrowRight" });
    expect(document.activeElement).toBe(getByTestId("b2"));
    unmount();

    // Distinct cellSelectors
    const second = render(
      <DualGrid selectorA="[data-cell-a]" selectorB="[data-cell-b]" />
    );
    const b1Distinct = second.getByTestId("b1");
    b1Distinct.focus();
    fireEvent.keyDown(b1Distinct, { key: "ArrowRight" });
    expect(document.activeElement).toBe(second.getByTestId("b2"));
  });

  it("does not auto-focus off-screen grids above or below the viewport, but focuses partially visible cells", () => {
    const prevInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 500,
    });

    try {
      // All cells below viewport
      const onFocusBelow = vi.fn();
      const belowRender = render(
        <GridHarness
          cells={[
            { id: "low1", left: 0, top: 600, width: 200, height: 100 },
            { id: "low2", left: 0, top: 750, width: 200, height: 100 },
          ]}
          hookOptions={{ onFocusChange: onFocusBelow }}
        />
      );
      const belowEvent = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        cancelable: true,
      });
      window.dispatchEvent(belowEvent);
      expect(onFocusBelow).not.toHaveBeenCalled();
      expect(belowEvent.defaultPrevented).toBe(false);
      belowRender.unmount();

      // All cells above viewport
      const onFocusAbove = vi.fn();
      const aboveRender = render(
        <GridHarness
          cells={[
            { id: "high1", left: 0, top: -300, width: 200, height: 100 },
            { id: "high2", left: 0, top: -150, width: 200, height: 100 },
          ]}
          hookOptions={{ onFocusChange: onFocusAbove }}
        />
      );
      const aboveEvent = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        cancelable: true,
      });
      window.dispatchEvent(aboveEvent);
      expect(onFocusAbove).not.toHaveBeenCalled();
      expect(aboveEvent.defaultPrevented).toBe(false);
      aboveRender.unmount();

      // Partially visible cell at bottom edge (top=480, bottom=580 inside 0..500)
      const onFocusEdge = vi.fn();
      const edgeRender = render(
        <GridHarness
          cells={[
            { id: "off-top", left: 0, top: -100, width: 200, height: 100 },
            { id: "edge-bottom", left: 0, top: 480, width: 200, height: 100 },
          ]}
          hookOptions={{ onFocusChange: onFocusEdge }}
        />
      );
      fireEvent.keyDown(window, { key: "ArrowDown" });
      expect(document.activeElement).toBe(edgeRender.getByTestId("cell-edge-bottom"));
      expect(onFocusEdge).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: prevInnerHeight,
      });
    }
  });

  it("skips disabled/non-focusable matching cells and does not report failed focus attempts", () => {
    const onFocusChange = vi.fn();

    const DisabledHarness = () => {
      const gridRef = useRef<HTMLDivElement>(null);
      useGridKeys({ gridRef, onFocusChange });

      return (
        <div ref={gridRef}>
          <button
            type="button"
            data-grid-cell=""
            data-testid="enabled-1"
            ref={(n) => {
              if (n) {
                n.getBoundingClientRect = () =>
                  makeRect({ id: "1", left: 0, top: 0, width: 100, height: 100 });
                n.scrollIntoView = vi.fn();
              }
            }}
          >
            1
          </button>
          <button
            type="button"
            disabled
            data-grid-cell=""
            data-testid="disabled-mid"
            ref={(n) => {
              if (n) {
                n.getBoundingClientRect = () =>
                  makeRect({ id: "2", left: 110, top: 0, width: 100, height: 100 });
                n.scrollIntoView = vi.fn();
              }
            }}
          >
            Disabled
          </button>
          <button
            type="button"
            data-grid-cell=""
            data-testid="enabled-2"
            ref={(n) => {
              if (n) {
                n.getBoundingClientRect = () =>
                  makeRect({ id: "3", left: 220, top: 0, width: 100, height: 100 });
                n.scrollIntoView = vi.fn();
              }
            }}
          >
            3
          </button>
          <div
            data-grid-cell=""
            data-testid="non-focusable"
            ref={(n) => {
              if (n) {
                n.getBoundingClientRect = () =>
                  makeRect({ id: "4", left: 330, top: 0, width: 100, height: 100 });
                n.scrollIntoView = vi.fn();
              }
            }}
          >
            Static
          </div>
        </div>
      );
    };

    const { getByTestId } = render(<DisabledHarness />);
    const first = getByTestId("enabled-1");
    const third = getByTestId("enabled-2");

    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    // Skips disabled middle button directly to enabled-2
    expect(document.activeElement).toBe(third);
    expect(onFocusChange).toHaveBeenLastCalledWith(third, "right");

    // Pressing ArrowRight toward only a non-focusable div does not preventDefault or fire onFocusChange
    onFocusChange.mockClear();
    const ev = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    });
    third.dispatchEvent(ev);
    expect(onFocusChange).not.toHaveBeenCalled();
    expect(ev.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(third);
  });

  it("does not expose uncommitted callbacks during a suspended concurrent transition", () => {
    const committedActivate = vi.fn();
    const uncommittedActivate = vi.fn();
    let resolveSuspension!: () => void;
    let suspendedPromise: Promise<void> | null = null;

    const Suspender = ({ shouldSuspend }: { shouldSuspend: boolean }) => {
      if (shouldSuspend) {
        if (!suspendedPromise) {
          suspendedPromise = new Promise<void>((resolve) => {
            resolveSuspension = resolve;
          });
        }
        throw suspendedPromise;
      }
      return null;
    };

    const ConcurrentHarness = () => {
      const [pendingMode, setPendingMode] = useState(false);
      const gridRef = useRef<HTMLDivElement>(null);
      useGridKeys({
        gridRef,
        onActivate: pendingMode ? uncommittedActivate : committedActivate,
      });

      return (
        <div>
          <button
            type="button"
            data-testid="start-transition"
            onClick={() => {
              startTransition(() => {
                setPendingMode(true);
              });
            }}
          >
            Switch
          </button>
          <div ref={gridRef}>
            <button
              type="button"
              data-grid-cell=""
              data-testid="cell"
              ref={(n) => {
                if (n) {
                  n.getBoundingClientRect = () =>
                    makeRect({ id: "c", left: 0, top: 0, width: 100, height: 100 });
                  n.scrollIntoView = vi.fn();
                }
              }}
            >
              Cell
            </button>
          </div>
          <Suspense fallback={<span>Loading</span>}>
            <Suspender shouldSuspend={pendingMode} />
          </Suspense>
        </div>
      );
    };

    const { getByTestId } = render(<ConcurrentHarness />);
    const cell = getByTestId("cell");

    // Start a transition that suspends before committing
    act(() => {
      fireEvent.click(getByTestId("start-transition"));
    });

    // While suspended, pressing Enter must still call the committed callback
    cell.focus();
    fireEvent.keyDown(cell, { key: "Enter" });
    expect(committedActivate).toHaveBeenCalledTimes(1);
    expect(uncommittedActivate).not.toHaveBeenCalled();

    resolveSuspension?.();
  });

  it("navigates across virtualized boundaries with Home, End, and ArrowDown when layout is provided", async () => {
    let rafQueue: FrameRequestCallback[] = [];
    const flushRaf = () => {
      const q = rafQueue;
      rafQueue = [];
      for (const cb of q) cb(performance.now());
    };

    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const prevInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 250,
    });

    let scrollY = 0;
    let gridTop = 0;
    const gridRefObj: { current: HTMLDivElement | null } = { current: null };

    Object.defineProperty(window, "scrollY", {
      configurable: true,
      get: () => scrollY,
    });

    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation((arg: ScrollToOptions | number) => {
        const nextTop = typeof arg === "number" ? arg : (arg.top ?? 0);
        scrollY = nextTop;
        gridTop = -nextTop;
        if (gridRefObj.current) {
          gridRefObj.current.getBoundingClientRect = () =>
            makeRect({ id: "grid", left: 0, top: gridTop, width: 410, height: 15000 });
        }
        window.dispatchEvent(new Event("scroll"));
        flushRaf();
      });

    try {
      const items = Array.from({ length: 120 }, (_, i) => ({
        id: `v-${i}`,
        height: 100,
      }));
      const onFocusChange = vi.fn();

      const VirtualKeyboardHarness = () => {
        const gridRef = useRef<HTMLDivElement>(null);
        const [layout, setLayout] = useState<MasonryLayout<
          MasonryEntry<{ id: string; height: number }, never>
        > | null>(null);

        useGridKeys({
          gridRef,
          layout: layout ?? undefined,
          onFocusChange,
        });

        return (
          <VirtualMasonry
            ref={(node) => {
              gridRef.current = node;
              gridRefObj.current = node;
              if (node) {
                node.getBoundingClientRect = () =>
                  makeRect({ id: "grid", left: 0, top: gridTop, width: 410, height: 15000 });
              }
            }}
            items={items}
            columns={2}
            gap={10}
            initialWidth={410}
            overscan={0}
            onLayoutChange={setLayout}
            getItemKey={(item) => item.id}
            getItemHeight={(item) => item.height}
            renderItem={(item, ctx) => (
              <button
                type="button"
                data-grid-cell=""
                data-item-id={item.id}
                ref={(node) => {
                  if (node) {
                    node.getBoundingClientRect = () =>
                      makeRect({
                        id: item.id,
                        left: ctx.left,
                        top: gridTop + ctx.top,
                        width: ctx.width,
                        height: ctx.height,
                      });
                    node.scrollIntoView = vi.fn();
                  }
                }}
              >
                {item.id}
              </button>
            )}
          />
        );
      };

      const { container } = render(<VirtualKeyboardHarness />);

      // Initially v-0 is mounted and v-119 is NOT mounted
      const v0 = container.querySelector<HTMLButtonElement>('[data-item-id="v-0"]')!;
      expect(v0).not.toBeNull();
      expect(container.querySelector('[data-item-id="v-119"]')).toBeNull();

      v0.focus();

      // Press End -> scrolls to bottom and focuses the true last spatial item (v-119)
      await act(async () => {
        fireEvent.keyDown(v0, { key: "End" });
        await Promise.resolve();
      });

      expect(scrollToSpy).toHaveBeenCalled();
      const v119 = container.querySelector<HTMLButtonElement>('[data-item-id="v-119"]');
      expect(v119).not.toBeNull();
      expect(document.activeElement).toBe(v119);

      // Press Home -> scrolls back to top and focuses v-0
      await act(async () => {
        fireEvent.keyDown(v119!, { key: "Home" });
        await Promise.resolve();
      });

      const v0Again = container.querySelector<HTMLButtonElement>('[data-item-id="v-0"]');
      expect(v0Again).not.toBeNull();
      expect(document.activeElement).toBe(v0Again);

      // Repeated ArrowDown crosses virtualized boundary beyond the initial 250px viewport
      let currentEl: HTMLElement = v0Again!;
      for (let step = 0; step < 5; step += 1) {
        await act(async () => {
          fireEvent.keyDown(currentEl, { key: "ArrowDown" });
          await Promise.resolve();
        });
        currentEl = document.activeElement as HTMLElement;
      }
      // Column 0 items are even indices: 0 -> 2 -> 4 -> 6 -> 8 -> 10
      expect(currentEl.dataset.itemId).toBe("v-10");
    } finally {
      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: prevInnerHeight,
      });
    }
  });
});
