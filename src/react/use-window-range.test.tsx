import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

import { useWindowRange } from "./use-window-range";
import type { UseWindowRangeOptions, WindowRange } from "./use-window-range";

const mockRect = (top: number, height = 1000): DOMRect => ({
  top,
  bottom: top + height,
  left: 0,
  right: 800,
  width: 800,
  height,
  x: 0,
  y: top,
  toJSON: () => ({}),
});

describe("useWindowRange", () => {
  let rafQueue: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let rafSpy: MockInstance<(callback: FrameRequestCallback) => number>;
  let cafSpy: MockInstance<(handle: number) => void>;

  const flushRaf = () => {
    const pending = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of pending) {
      cb(performance.now());
    }
  };

  beforeEach(() => {
    rafQueue = new Map();
    nextRafId = 1;
    rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        const id = nextRafId;
        nextRafId += 1;
        rafQueue.set(id, cb);
        return id;
      });
    cafSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id) => {
        rafQueue.delete(id);
      });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 800,
    });
  });

  afterEach(() => {
    cleanup();
    rafSpy.mockRestore();
    cafSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it("measures initial window range and updates on scroll with RAF coalescing", () => {
    let gridTop = 0;
    let latest: WindowRange = { start: 0, end: 0 };

    const Harness = ({ options }: { options?: UseWindowRangeOptions }) => {
      const ref = useRef<HTMLDivElement>(null);
      latest = useWindowRange(ref, options);
      return (
        <div
          ref={(node) => {
            ref.current = node;
            if (node) {
              node.getBoundingClientRect = () => mockRect(gridTop, 5000);
            }
          }}
        />
      );
    };

    const { unmount } = render(<Harness options={{ overscan: 1 }} />);
    // viewport=800, overscan=1, offset=0 -> start=0, end=1600
    expect(latest).toEqual({ start: 0, end: 1600 });

    // Burst 5 scroll events before next animation frame -> only 1 RAF scheduled
    gridTop = -1200;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
    });
    expect(rafSpy).toHaveBeenCalledTimes(1);

    act(() => {
      flushRaf();
    });
    // offset = -1200 -> start = 1200 - 800 = 400, end = 1200 + 1600 = 2800
    expect(latest).toEqual({ start: 400, end: 2800 });

    // Small sub-threshold scroll (< 800 * 0.25 = 200px) is ignored
    const beforeJitter = latest;
    gridTop = -1250;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest).toBe(beforeJitter);

    // Unmount cancels any pending RAF
    gridTop = -2500;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(rafQueue.size).toBe(1);
    unmount();
    expect(cafSpy).toHaveBeenCalled();
    expect(rafQueue.size).toBe(0);
  });

  it("supports a custom scroll container via containerRef", () => {
    let containerTop = 100;
    let gridTop = 100;
    let latest: WindowRange = { start: 0, end: 0 };

    const Harness = () => {
      const scrollRef = useRef<HTMLDivElement>(null);
      const gridRef = useRef<HTMLDivElement>(null);
      latest = useWindowRange(gridRef, {
        overscan: 0.5,
        containerRef: scrollRef,
      });

      return (
        <div
          data-testid="scroller"
          ref={(node) => {
            scrollRef.current = node;
            if (node) {
              Object.defineProperty(node, "clientHeight", {
                configurable: true,
                value: 400,
              });
              node.getBoundingClientRect = () => mockRect(containerTop, 400);
            }
          }}
        >
          <div
            ref={(node) => {
              gridRef.current = node;
              if (node) {
                node.getBoundingClientRect = () => mockRect(gridTop, 4000);
              }
            }}
          />
        </div>
      );
    };

    const { getByTestId } = render(<Harness />);
    // viewport = 400, overscan = 0.5, offset = 0 -> start = 0, end = 600
    expect(latest).toEqual({ start: 0, end: 600 });

    // Scrolling the custom container updates range
    gridTop = -500; // offset = -500 - 100 = -600
    act(() => {
      getByTestId("scroller").dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    // start = 600 - 200 = 400, end = 600 + 600 = 1200
    expect(latest).toEqual({ start: 400, end: 1200 });
  });

  it("auto-detects nearest scrollable ancestor when scrollElement is omitted", () => {
    let gridTop = 50;
    let latest: WindowRange = { start: 0, end: 0 };

    const Harness = () => {
      const gridRef = useRef<HTMLDivElement>(null);
      latest = useWindowRange(gridRef, { overscan: 0 });
      return (
        <div
          data-testid="auto-scroller"
          style={{ overflowY: "auto" }}
          ref={(node) => {
            if (node) {
              Object.defineProperty(node, "clientHeight", {
                configurable: true,
                value: 500,
              });
              node.getBoundingClientRect = () => mockRect(50, 500);
            }
          }}
        >
          <div
            ref={(node) => {
              gridRef.current = node;
              if (node) {
                node.getBoundingClientRect = () => mockRect(gridTop, 3000);
              }
            }}
          />
        </div>
      );
    };

    const { getByTestId } = render(<Harness />);
    expect(latest).toEqual({ start: 0, end: 500 });

    gridTop = -450; // offset = -500
    act(() => {
      getByTestId("auto-scroller").dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest).toEqual({ start: 500, end: 1000 });
  });

  it("responds to ResizeObserver notifications", () => {
    let observerCallback: ResizeObserverCallback | null = null;
    const disconnect = vi.fn();
    const observe = vi.fn();

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        observerCallback = cb;
      }
      observe = observe;
      unobserve = vi.fn();
      disconnect = disconnect;
    }

    const originalRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      let latest: WindowRange = { start: 0, end: 0 };
      const Harness = () => {
        const ref = useRef<HTMLDivElement>(null);
        latest = useWindowRange(ref, { overscan: 1 });
        return (
          <div
            ref={(node) => {
              ref.current = node;
              if (node) {
                node.getBoundingClientRect = () => mockRect(0, 3000);
              }
            }}
          />
        );
      };

      const { unmount } = render(<Harness />);
      expect(observe).toHaveBeenCalled();
      expect(latest).toEqual({ start: 0, end: 1600 });

      Object.defineProperty(window, "innerHeight", {
        configurable: true,
        writable: true,
        value: 1200,
      });

      act(() => {
        observerCallback?.([], {} as ResizeObserver);
        flushRaf();
      });

      expect(latest).toEqual({ start: 0, end: 2400 });
      unmount();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      globalThis.ResizeObserver = originalRO;
    }
  });

  it("is SSR-safe and returns initialRange during server rendering", () => {
    const ServerComponent = () => {
      const range = useWindowRange(null, {
        initialRange: { start: 0, end: 1500 },
      });
      return <span>{`${range.start}-${range.end}`}</span>;
    };

    const html = renderToString(<ServerComponent />);
    expect(html).toContain("0-1500");
  });

  it("supports positional overscan, scrollElement: null override, threshold: 0, and enabled: false", () => {
    let gridTop = 0;
    let latest: WindowRange = { start: 0, end: 0 };

    const Harness = ({
      opts,
    }: {
      opts: number | UseWindowRangeOptions;
    }) => {
      const gridRef = useRef<HTMLDivElement>(null);
      latest = useWindowRange(gridRef, opts);
      return (
        <div
          style={{ overflowY: "auto" }}
          ref={(node) => {
            if (node) {
              Object.defineProperty(node, "clientHeight", {
                configurable: true,
                value: 200,
              });
              node.getBoundingClientRect = () => mockRect(0, 200);
            }
          }}
        >
          <div
            ref={(node) => {
              gridRef.current = node;
              if (node) {
                node.getBoundingClientRect = () => mockRect(gridTop, 4000);
              }
            }}
          />
        </div>
      );
    };

    // scrollElement: null forces window (innerHeight=800), ignoring the 200px overflowY parent
    const { rerender } = render(
      <Harness opts={{ overscan: 0.5, scrollElement: null, threshold: 0 }} />
    );
    expect(latest).toEqual({ start: 0, end: 1200 });

    // With threshold: 0, even a 10px scroll updates on RAF
    gridTop = -10;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest).toEqual({ start: 0, end: 1210 });

    // Positional numeric overscan signature (auto-detects 200px overflow parent)
    gridTop = 0;
    rerender(<Harness opts={1} />);
    expect(latest).toEqual({ start: 0, end: 400 });

    // enabled: false stops reacting to scroll
    rerender(<Harness opts={{ overscan: 0, scrollElement: null, enabled: false }} />);
    const frozen = latest;
    gridTop = -2000;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest).toBe(frozen);
  });
});
