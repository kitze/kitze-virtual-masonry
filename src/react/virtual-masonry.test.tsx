import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { StrictMode, createRef, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { VirtualMasonry } from "./virtual-masonry";

interface CardItem {
  id: string;
  height: number;
  width?: number;
}

const makeRect = (top: number, width: number, height: number): DOMRect => ({
  top,
  bottom: top + height,
  left: 0,
  right: width,
  width,
  height,
  x: 0,
  y: top,
  toJSON: () => ({}),
});

describe("<VirtualMasonry />", () => {
  let rafQueue: FrameRequestCallback[];
  let roCallbacks: ResizeObserverCallback[];
  let originalRO: typeof ResizeObserver | undefined;

  const flushRaf = () => {
    const queue = rafQueue;
    rafQueue = [];
    for (const cb of queue) {
      cb(performance.now());
    }
  };

  beforeEach(() => {
    rafQueue = [];
    roCallbacks = [];
    originalRO = globalThis.ResizeObserver;

    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 600,
    });

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    cleanup();
    globalThis.ResizeObserver = originalRO as typeof ResizeObserver;
    vi.restoreAllMocks();
  });

  it("virtualizes large lists so only viewport + overscan tiles are mounted in the DOM", () => {
    const items: CardItem[] = Array.from({ length: 400 }, (_, i) => ({
      id: `card-${i}`,
      height: 150,
    }));

    const { container } = render(
      <VirtualMasonry
        items={items}
        columns={4}
        gap={8}
        initialWidth={824}
        overscan={0.5}
        getItemKey={(item) => item.id}
        getItemHeight={(item) => item.height}
        renderItem={(item) => <article data-card-id={item.id}>{item.id}</article>}
      />
    );

    const grid = container.querySelector<HTMLDivElement>("[data-masonry-grid]")!;
    // 100 items per column * 150 + 99 * 8 = 15792
    expect(grid.style.height).toBe("15792px");
    expect(grid.dataset.masonryColumns).toBe("4");

    // Viewport 600, overscan 0.5 -> [0, 900] -> ~6-7 rows * 4 cols = ~24-28 tiles, far less than 400
    const mounted = container.querySelectorAll("[data-masonry-tile]");
    expect(mounted.length).toBeGreaterThan(0);
    expect(mounted.length).toBeLessThan(40);
  });

  it("mounts newly visible items and unmounts off-screen items on scroll", () => {
    const items: CardItem[] = Array.from({ length: 200 }, (_, i) => ({
      id: `item-${i}`,
      height: 200,
    }));

    let gridTop = 0;
    const gridRef = createRef<HTMLDivElement>();

    const { container } = render(
      <VirtualMasonry
        ref={gridRef}
        items={items}
        columns={2}
        gap={10}
        initialWidth={500}
        overscan={0}
        getItemKey={(item) => item.id}
        getItemHeight={(item) => item.height}
        renderItem={(item) => <div data-item={item.id}>{item.id}</div>}
      />
    );

    expect(gridRef.current).toBeInstanceOf(HTMLDivElement);
    expect(container.querySelector('[data-item="item-0"]')).not.toBeNull();
    expect(container.querySelector('[data-item="item-100"]')).toBeNull();

    // Simulate scrolling down ~10,500px (item-100 is at row 50 -> top = 50 * 210 = 10500)
    gridTop = -10500;
    gridRef.current!.getBoundingClientRect = () => makeRect(gridTop, 500, 21000);

    act(() => {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    });

    expect(container.querySelector('[data-item="item-0"]')).toBeNull();
    expect(container.querySelector('[data-item="item-100"]')).not.toBeNull();
  });

  it("recalculates responsive columns when ResizeObserver reports a new width", () => {
    const items: CardItem[] = Array.from({ length: 8 }, (_, i) => ({
      id: `i-${i}`,
      height: 100,
    }));
    const onLayoutChange = vi.fn();

    const { container } = render(
      <VirtualMasonry
        items={items}
        minColumnWidth={200}
        gap={10}
        initialWidth={410}
        getItemKey={(item) => item.id}
        getItemHeight={(item) => item.height}
        renderItem={(item) => <div>{item.id}</div>}
        onLayoutChange={onLayoutChange}
      />
    );

    const grid = container.querySelector<HTMLDivElement>("[data-masonry-grid]")!;
    expect(grid.dataset.masonryColumns).toBe("2");

    // Simulate container widening to 830px -> fits 4 columns of 200px with 10px gap
    act(() => {
      for (const cb of roCallbacks) {
        cb(
          [
            {
              contentRect: { width: 830, height: 400 },
              target: grid,
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver
        );
      }
    });

    expect(grid.dataset.masonryColumns).toBe("4");
    expect(onLayoutChange).toHaveBeenCalled();
  });

  it("supports interleaved slots, injectSlot, and dedupeItems", () => {
    const items: CardItem[] = [
      { id: "a", height: 100 },
      { id: "b", height: 100 },
      { id: "a", height: 100 }, // duplicate
      { id: "c", height: 100 },
      { id: "d", height: 100 },
    ];
    const slots = [{ id: "sponsor-1", label: "Sponsored" }];

    const { container } = render(
      <VirtualMasonry
        items={items}
        columns={2}
        gap={8}
        initialWidth={408}
        dedupeItems
        getItemKey={(item) => item.id}
        getItemHeight={(item) => item.height}
        renderItem={(item) => <div data-kind="card">{item.id}</div>}
        slots={slots}
        slotEvery={2}
        getSlotKey={(slot) => slot.id}
        getSlotHeight={() => 180}
        injectSlot={({ itemCount }) =>
          itemCount === 4 ? { id: "promo-end", label: "Advertise here" } : null
        }
        renderSlot={(slot) => <aside data-slot={slot.id}>{slot.label}</aside>}
      />
    );

    // 4 unique items + 1 managed sponsor + 1 injected promo = 6 tiles
    expect(container.querySelectorAll('[data-masonry-kind="item"]')).toHaveLength(4);
    expect(container.querySelectorAll('[data-masonry-kind="slot"]')).toHaveLength(2);
    expect(container.querySelector('[data-slot="sponsor-1"]')?.textContent).toBe(
      "Sponsored"
    );
    expect(container.querySelector('[data-slot="promo-end"]')?.textContent).toBe(
      "Advertise here"
    );
  });

  it("supports getItemAspectRatio + itemExtraHeight and preserves existing positions on append", () => {
    const page1: CardItem[] = [
      { id: "1", height: 0, width: 2 },
      { id: "2", height: 0, width: 1 },
      { id: "3", height: 0, width: 1 },
    ];

    const { container, rerender } = render(
      <VirtualMasonry
        items={page1}
        columns={2}
        gap={10}
        initialWidth={410}
        getItemKey={(item) => item.id}
        getItemAspectRatio={(item) => item.width ?? 1}
        itemExtraHeight={40}
        renderItem={(item) => <div data-card={item.id}>{item.id}</div>}
      />
    );

    // columnWidth = (410 - 10) / 2 = 200
    // item 1: ratio 2 -> height 100 + 40 = 140
    // item 2: ratio 1 -> height 200 + 40 = 240
    // item 3: placed in col 0 (140 < 240) at top 150
    const getPos = (id: string) => {
      const tile = container
        .querySelector(`[data-card="${id}"]`)!
        .closest<HTMLDivElement>("[data-masonry-tile]")!;
      return {
        top: tile.style.top,
        left: tile.style.left,
        height: tile.style.height,
        width: tile.style.width,
      };
    };

    const pos1Before = getPos("1");
    const pos2Before = getPos("2");
    const pos3Before = getPos("3");
    expect(pos1Before).toEqual({ top: "0px", left: "0px", height: "140px", width: "200px" });
    expect(pos2Before).toEqual({ top: "0px", left: "210px", height: "240px", width: "200px" });
    expect(pos3Before).toEqual({ top: "150px", left: "0px", height: "240px", width: "200px" });

    // Append page 2
    rerender(
      <VirtualMasonry
        items={[...page1, { id: "4", height: 0, width: 1 }]}
        columns={2}
        gap={10}
        initialWidth={410}
        getItemKey={(item) => item.id}
        getItemAspectRatio={(item) => item.width ?? 1}
        itemExtraHeight={40}
        renderItem={(item) => <div data-card={item.id}>{item.id}</div>}
      />
    );

    expect(getPos("1")).toEqual(pos1Before);
    expect(getPos("2")).toEqual(pos2Before);
    expect(getPos("3")).toEqual(pos3Before);
    // item 4 lands in col 1 (240 < 390) at top 250
    expect(getPos("4")).toEqual({ top: "250px", left: "210px", height: "240px", width: "200px" });
  });

  it("virtualizes inside a custom scrollContainerRef", () => {
    const items = Array.from({ length: 100 }, (_, i) => ({
      id: `c-${i}`,
      height: 150,
    }));

    const ContainerHarness = () => {
      const scrollerRef = useRef<HTMLDivElement>(null);
      return (
        <div
          ref={(node) => {
            scrollerRef.current = node;
            if (node) {
              Object.defineProperty(node, "clientHeight", {
                configurable: true,
                value: 300,
              });
              node.getBoundingClientRect = () => makeRect(0, 420, 300);
            }
          }}
          style={{ height: 300, overflowY: "auto" }}
        >
          <VirtualMasonry
            items={items}
            columns={2}
            gap={10}
            initialWidth={410}
            overscan={0}
            scrollContainerRef={scrollerRef}
            getItemKey={(item) => item.id}
            getItemHeight={(item) => item.height}
            renderItem={(item) => <div data-cid={item.id}>{item.id}</div>}
          />
        </div>
      );
    };

    const { container } = render(<ContainerHarness />);
    // Viewport 300px, overscan 0 -> only rows intersecting [0, 300] (2 rows * 2 cols = 4 items)
    expect(container.querySelectorAll("[data-masonry-tile]").length).toBeLessThanOrEqual(6);
    expect(container.querySelector('[data-cid="c-0"]')).not.toBeNull();
    expect(container.querySelector('[data-cid="c-50"]')).toBeNull();
  });

  it("renders SSR initial fallback cleanly without browser APIs", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      id: `ssr-${i}`,
      height: 120,
    }));

    const html = renderToStaticMarkup(
      <VirtualMasonry
        items={items}
        initialWidth={620}
        initialColumns={3}
        initialRange={{ start: 0, end: 500 }}
        gap={10}
        getItemKey={(item) => item.id}
        getItemHeight={(item) => item.height}
        renderItem={(item) => <span>{item.id}</span>}
      />
    );

    expect(html).toContain('data-masonry-columns="3"');
    expect(html).toContain("ssr-0");
    expect(html).toContain("position:relative");
  });

  it("handles empty lists, callback ref, containerProps, repeatSlots, appendRemainingSlots, and memoizes visible tiles during scroll", () => {
    let capturedNode: HTMLDivElement | null = null;
    const { container: emptyContainer } = render(
      <VirtualMasonry
        ref={(node) => {
          capturedNode = node;
        }}
        items={[]}
        role="list"
        aria-label="Empty gallery"
        tileClassName="tile-box"
        containerProps={{ id: "masonry-root" }}
        renderItem={() => null}
      />
    );
    expect(capturedNode).toBeInstanceOf(HTMLDivElement);
    const root = emptyContainer.querySelector<HTMLDivElement>("#masonry-root")!;
    expect(root.getAttribute("role")).toBe("list");
    expect(root.getAttribute("aria-label")).toBe("Empty gallery");
    expect(root.style.height).toBe("0px");
    expect(emptyContainer.querySelectorAll("[data-masonry-tile]")).toHaveLength(0);

    // appendRemainingSlots + getSlotAspectRatio
    const { container: shortContainer } = render(
      <VirtualMasonry
        items={[{ id: "only-one", height: 100 }]}
        columns={2}
        gap={8}
        initialWidth={408}
        getItemKey={(item) => item.id}
        getItemHeight={(item) => item.height}
        renderItem={(item) => <div>{item.id}</div>}
        slots={[{ id: "s1" }, { id: "s2" }]}
        slotEvery={5}
        appendRemainingSlots
        getSlotKey={(slot) => slot.id}
        getSlotAspectRatio={() => 2}
        renderSlot={(slot) => <aside data-rem-slot={slot.id}>{slot.id}</aside>}
      />
    );
    expect(shortContainer.querySelectorAll("[data-rem-slot]")).toHaveLength(2);
    const slotTile = shortContainer
      .querySelector('[data-rem-slot="s1"]')!
      .closest<HTMLDivElement>("[data-masonry-tile]")!;
    // columnWidth = 200, ratio = 2 -> height = 100px
    expect(slotTile.style.height).toBe("100px");

    // Memoization during scroll: staying-visible item is NOT re-rendered on scroll
    const items = Array.from({ length: 100 }, (_, i) => ({
      id: `m-${i}`,
      height: 150,
    }));
    const renderCounts = new Map<string, number>();
    const renderItem = (item: { id: string }) => {
      renderCounts.set(item.id, (renderCounts.get(item.id) ?? 0) + 1);
      return <div data-mid={item.id}>{item.id}</div>;
    };
    const getItemKey = (item: { id: string }) => item.id;
    const getItemHeight = (item: { height: number }) => item.height;
    const gridRef = createRef<HTMLDivElement>();

    render(
      <VirtualMasonry
        ref={gridRef}
        items={items}
        columns={2}
        gap={10}
        initialWidth={410}
        overscan={1}
        getItemKey={getItemKey}
        getItemHeight={getItemHeight}
        renderItem={renderItem}
      />
    );

    // m-4 is at row 2 (top=320..470), stays inside both [0, 1200] and [0, 1450]
    expect(renderCounts.get("m-4")).toBe(1);

    gridRef.current!.getBoundingClientRect = () => makeRect(-250, 410, 8000);
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    });

    expect(renderCounts.get("m-4")).toBe(1);
  });

  it("does not infinite-loop when inline onLayoutChange updates parent state or inline getItemHeight changes identity", () => {
    const items: CardItem[] = [
      { id: "a", height: 100 },
      { id: "b", height: 150 },
      { id: "c", height: 120 },
    ];
    let notifyCount = 0;

    const Parent = () => {
      const [summary, setSummary] = useState<{ height: number } | null>(null);
      return (
        <div>
          <span data-testid="summary">{summary?.height ?? 0}</span>
          <VirtualMasonry
            items={items}
            columns={2}
            gap={10}
            initialWidth={410}
            getItemKey={(item) => item.id}
            getItemHeight={(item) => item.height}
            renderItem={(item) => <div>{item.id}</div>}
            onLayoutChange={(layout) => {
              notifyCount += 1;
              setSummary({ height: layout.height });
            }}
          />
        </div>
      );
    };

    const { getByTestId } = render(<Parent />);
    expect(getByTestId("summary").textContent).toBe("230");
    // Fires once on initial layout and settles without looping
    expect(notifyCount).toBe(1);
  });

  it("preserves React 19 callback-ref cleanup functions, legacy refs, object refs, replacement, unmount, and StrictMode", () => {
    const items = [{ id: "1", height: 100 }];

    // 1. Callback ref with cleanup function + ref replacement + unmount
    const cleanup1 = vi.fn();
    const cleanup2 = vi.fn();
    const ref1 = vi.fn((_node: HTMLDivElement | null) => cleanup1);
    const ref2 = vi.fn((_node: HTMLDivElement | null) => cleanup2);

    const { rerender, unmount } = render(
      <VirtualMasonry
        ref={ref1}
        items={items}
        columns={1}
        initialWidth={200}
        getItemHeight={(i) => i.height}
        renderItem={(i) => <div>{i.id}</div>}
      />
    );
    expect(ref1).toHaveBeenCalledTimes(1);
    expect(ref1.mock.calls[0]?.[0]).toBeInstanceOf(HTMLDivElement);
    expect(cleanup1).not.toHaveBeenCalled();

    // Replace callback ref -> cleanup1 invoked, ref1(null) NOT called, ref2 attached
    rerender(
      <VirtualMasonry
        ref={ref2}
        items={items}
        columns={1}
        initialWidth={200}
        getItemHeight={(i) => i.height}
        renderItem={(i) => <div>{i.id}</div>}
      />
    );
    expect(cleanup1).toHaveBeenCalledTimes(1);
    expect(ref1).toHaveBeenCalledTimes(1);
    expect(ref2).toHaveBeenCalledTimes(1);

    // Unmount -> cleanup2 invoked, ref2(null) NOT called
    unmount();
    expect(cleanup2).toHaveBeenCalledTimes(1);
    expect(ref2).toHaveBeenCalledTimes(1);

    // 2. Legacy callback ref without cleanup receives null on unmount
    const legacyRef = vi.fn((_node: HTMLDivElement | null) => {});
    const legacy = render(
      <VirtualMasonry
        ref={legacyRef}
        items={items}
        columns={1}
        initialWidth={200}
        getItemHeight={(i) => i.height}
        renderItem={(i) => <div>{i.id}</div>}
      />
    );
    expect(legacyRef).toHaveBeenLastCalledWith(expect.any(HTMLDivElement));
    legacy.unmount();
    expect(legacyRef).toHaveBeenLastCalledWith(null);

    // 3. Object ref clears .current to null on unmount
    const objRef = createRef<HTMLDivElement>();
    const obj = render(
      <VirtualMasonry
        ref={objRef}
        items={items}
        columns={1}
        initialWidth={200}
        getItemHeight={(i) => i.height}
        renderItem={(i) => <div>{i.id}</div>}
      />
    );
    expect(objRef.current).toBeInstanceOf(HTMLDivElement);
    obj.unmount();
    expect(objRef.current).toBeNull();

    // 4. React StrictMode mount -> cleanup -> remount invokes cleanup properly
    const strictCleanups = vi.fn();
    const strictMounts = vi.fn();
    const strict = render(
      <StrictMode>
        <VirtualMasonry
          ref={(node) => {
            strictMounts(node);
            return () => strictCleanups();
          }}
          items={items}
          columns={1}
          initialWidth={200}
          getItemHeight={(i) => i.height}
          renderItem={(i) => <div>{i.id}</div>}
        />
      </StrictMode>
    );
    expect(strictMounts).toHaveBeenCalledTimes(2);
    expect(strictCleanups).toHaveBeenCalledTimes(1);
    strict.unmount();
    expect(strictCleanups).toHaveBeenCalledTimes(2);
  });

  it("preserves tile DOM identity and React state when responsive column changes move a tile to a different column", () => {
    const items: CardItem[] = [
      { id: "a", height: 100 },
      { id: "b", height: 100 },
      { id: "c", height: 100 }, // moves from col 0 (2-col) to col 2 (3-col)!
      { id: "d", height: 100 },
    ];

    const StatefulCard = ({ id }: { id: string }) => {
      const [count, setCount] = useState(0);
      return (
        <button
          type="button"
          data-testid={`counter-${id}`}
          onClick={() => setCount((n) => n + 1)}
        >
          {`${id}:${count}`}
        </button>
      );
    };

    const { container, getByTestId } = render(
      <VirtualMasonry
        items={items}
        minColumnWidth={200}
        gap={10}
        initialWidth={410}
        getItemKey={(item) => item.id}
        getItemHeight={(item) => item.height}
        renderItem={(item) => <StatefulCard id={item.id} />}
      />
    );

    const grid = container.querySelector<HTMLDivElement>("[data-masonry-grid]")!;
    expect(grid.dataset.masonryColumns).toBe("2");

    const btnCBefore = getByTestId("counter-c");
    const tileCBefore = btnCBefore.closest<HTMLDivElement>("[data-masonry-tile]")!;
    expect(tileCBefore.dataset.masonryColumn).toBe("0");

    fireEvent.click(btnCBefore);
    expect(btnCBefore.textContent).toBe("c:1");

    // Widen container to 620px -> 3 columns, so card 'c' moves to column 2
    act(() => {
      for (const cb of roCallbacks) {
        cb(
          [
            {
              contentRect: { width: 620, height: 400 },
              target: grid,
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver
        );
      }
    });

    expect(grid.dataset.masonryColumns).toBe("3");
    const btnCAfter = getByTestId("counter-c");
    const tileCAfter = btnCAfter.closest<HTMLDivElement>("[data-masonry-tile]")!;
    expect(tileCAfter.dataset.masonryColumn).toBe("2");
    // Same DOM element and preserved React state!
    expect(btnCAfter).toBe(btnCBefore);
    expect(btnCAfter.textContent).toBe("c:1");
  });

  it("incrementally measures only appended items and preserves MasonryTile memoization on page append", () => {
    const page1: CardItem[] = Array.from({ length: 6 }, (_, i) => ({
      id: `p-${i}`,
      height: 100,
    }));
    const page2: CardItem[] = [
      ...page1,
      { id: "p-6", height: 120 },
      { id: "p-7", height: 140 },
    ];

    const getItemKey = (item: CardItem) => item.id;
    const getItemHeight = vi.fn((item: CardItem) => item.height);
    const renderCounts = new Map<string, number>();
    const renderItem = (item: CardItem) => {
      renderCounts.set(item.id, (renderCounts.get(item.id) ?? 0) + 1);
      return <div data-pid={item.id}>{item.id}</div>;
    };

    const { rerender } = render(
      <VirtualMasonry
        items={page1}
        columns={2}
        gap={8}
        initialWidth={408}
        getItemKey={getItemKey}
        getItemHeight={getItemHeight}
        renderItem={renderItem}
      />
    );

    expect(getItemHeight).toHaveBeenCalledTimes(6);
    expect(renderCounts.get("p-0")).toBe(1);
    expect(renderCounts.get("p-5")).toBe(1);

    getItemHeight.mockClear();

    rerender(
      <VirtualMasonry
        items={page2}
        columns={2}
        gap={8}
        initialWidth={408}
        getItemKey={getItemKey}
        getItemHeight={getItemHeight}
        renderItem={renderItem}
      />
    );

    // Only the 2 appended items were measured
    expect(getItemHeight).toHaveBeenCalledTimes(2);
    // Existing visible tiles kept their PlacedItem references and did NOT re-render
    expect(renderCounts.get("p-0")).toBe(1);
    expect(renderCounts.get("p-5")).toBe(1);
    expect(renderCounts.get("p-6")).toBe(1);
    expect(renderCounts.get("p-7")).toBe(1);
  });

  it("falls back to window resize listener when ResizeObserver is undefined and cleans up on unmount", () => {
    globalThis.ResizeObserver = undefined as unknown as typeof ResizeObserver;

    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    let currentWidth = 410;
    const gridRef = createRef<HTMLDivElement>();
    const items: CardItem[] = Array.from({ length: 6 }, (_, i) => ({
      id: `r-${i}`,
      height: 100,
    }));

    const { container, unmount } = render(
      <VirtualMasonry
        ref={(node) => {
          gridRef.current = node;
          if (node) {
            node.getBoundingClientRect = () => makeRect(0, currentWidth, 500);
          }
        }}
        items={items}
        minColumnWidth={200}
        gap={10}
        initialWidth={410}
        getItemKey={(i) => i.id}
        getItemHeight={(i) => i.height}
        renderItem={(i) => <div>{i.id}</div>}
      />
    );

    const grid = container.querySelector<HTMLDivElement>("[data-masonry-grid]")!;
    expect(grid.dataset.masonryColumns).toBe("2");

    currentWidth = 830;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(grid.dataset.masonryColumns).toBe("4");

    const resizeAdds = addSpy.mock.calls.filter(([type]) => type === "resize").length;
    unmount();
    const resizeRemoves = removeSpy.mock.calls.filter(([type]) => type === "resize").length;
    expect(resizeRemoves).toBeGreaterThanOrEqual(resizeAdds);
  });

  it("keeps a focused tile mounted when scrolling moves it outside the viewport range", () => {
    const items: CardItem[] = Array.from({ length: 100 }, (_, i) => ({
      id: `f-${i}`,
      height: 200,
    }));
    const gridRef = createRef<HTMLDivElement>();

    const { container } = render(
      <VirtualMasonry
        ref={gridRef}
        items={items}
        columns={2}
        gap={10}
        initialWidth={500}
        overscan={0}
        getItemKey={(i) => i.id}
        getItemHeight={(i) => i.height}
        renderItem={(i) => (
          <button type="button" data-focus-item={i.id}>
            {i.id}
          </button>
        )}
      />
    );

    const firstBtn = container.querySelector<HTMLButtonElement>('[data-focus-item="f-0"]')!;
    fireEvent.focus(firstBtn);

    // Scroll far down where f-0 is no longer in viewport
    gridRef.current!.getBoundingClientRect = () => makeRect(-10500, 500, 21000);
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    });

    // f-0 stays mounted because it has focus, while f-1 (unfocused) unmounted
    expect(container.querySelector('[data-focus-item="f-0"]')).not.toBeNull();
    expect(container.querySelector('[data-focus-item="f-1"]')).toBeNull();

    // Once focus leaves the grid, f-0 unmounts
    fireEvent.blur(firstBtn);
    expect(container.querySelector('[data-focus-item="f-0"]')).toBeNull();
  });
});
