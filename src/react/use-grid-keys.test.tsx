import { cleanup, fireEvent, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
});
