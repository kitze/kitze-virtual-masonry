import { act, cleanup, render } from "@testing-library/react";
import { createRef, useRef } from "react";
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
});
