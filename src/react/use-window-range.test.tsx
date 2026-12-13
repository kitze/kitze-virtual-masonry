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

  it("ignores html/body document scrolling and tracks window scroll when html has overflow-y: scroll", () => {
    const prevHtmlOverflowY = document.documentElement.style.overflowY;
    const prevBodyOverflowY = document.body.style.overflowY;
    document.documentElement.style.overflowY = "scroll";
    document.body.style.overflowY = "scroll";

    try {
      let gridTop = 0;
      let latest: WindowRange = { start: 0, end: 0 };

      const Harness = () => {
        const ref = useRef<HTMLDivElement>(null);
        latest = useWindowRange(ref, { overscan: 0 });
        return (
          <div
            ref={(node) => {
              ref.current = node;
              if (node) {
                node.getBoundingClientRect = () => mockRect(gridTop, 10000);
              }
            }}
          />
        );
      };

      render(<Harness />);
      expect(latest).toEqual({ start: 0, end: 800 });

      gridTop = -2400;
      act(() => {
        window.dispatchEvent(new Event("scroll"));
        flushRaf();
      });
      expect(latest).toEqual({ start: 2400, end: 3200 });
    } finally {
      document.documentElement.style.overflowY = prevHtmlOverflowY;
      document.body.style.overflowY = prevBodyOverflowY;
    }
  });

  it("never lets scroll threshold leave visible viewport portions unrendered on small scrolls", () => {
    let gridTop = 0;
    let latest: WindowRange = { start: 0, end: 0 };

    const Harness = ({ overscan }: { overscan: number }) => {
      const ref = useRef<HTMLDivElement>(null);
      latest = useWindowRange(ref, { overscan }); // default threshold: 0.25 (200px)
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

    // overscan = 0: initial [0, 800]
    const { rerender } = render(<Harness overscan={0} />);
    expect(latest).toEqual({ start: 0, end: 800 });

    // Downward scroll of 150px (< 200px threshold) exposes [800, 950] -> must update!
    gridTop = -150;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest.start).toBeLessThanOrEqual(150);
    expect(latest.end).toBeGreaterThanOrEqual(950);
    expect(latest).toEqual({ start: 150, end: 950 });

    // Upward scroll of 50px (< 200px threshold) exposes [100, 150] -> must update!
    gridTop = -100;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest.start).toBeLessThanOrEqual(100);
    expect(latest.end).toBeGreaterThanOrEqual(900);
    expect(latest).toEqual({ start: 100, end: 900 });

    // overscan = 0.1 (80px < 200px threshold): initial at gridTop=-500 -> [420, 1380]
    gridTop = -500;
    rerender(<Harness overscan={0.1} />);
    expect(latest).toEqual({ start: 420, end: 1380 });

    // Scroll down 120px (< 200px threshold, > 80px overscan): visible is [620, 1420] -> must update!
    gridTop = -620;
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest.start).toBeLessThanOrEqual(620);
    expect(latest.end).toBeGreaterThanOrEqual(1420);
  });

  it("re-attaches when ref targets mount conditionally or DOM nodes are replaced", () => {
    let gridTop = 0;
    let latest: WindowRange = { start: 0, end: 0 };

    const ConditionalHarness = ({
      mounted,
      targetKey,
      scrollerKey,
    }: {
      mounted: boolean;
      targetKey: string;
      scrollerKey: string;
    }) => {
      const scrollerRef = useRef<HTMLDivElement>(null);
      const gridRef = useRef<HTMLDivElement>(null);
      latest = useWindowRange(gridRef, {
        overscan: 0,
        containerRef: scrollerRef,
      });

      return (
        <div
          key={scrollerKey}
          data-testid={`scroller-${scrollerKey}`}
          ref={(node) => {
            scrollerRef.current = node;
            if (node) {
              Object.defineProperty(node, "clientHeight", {
                configurable: true,
                value: 400,
              });
              node.getBoundingClientRect = () => mockRect(0, 400);
            }
          }}
        >
          {mounted ? (
            <div
              key={targetKey}
              data-testid={`grid-${targetKey}`}
              ref={(node) => {
                gridRef.current = node;
                if (node) {
                  node.getBoundingClientRect = () => mockRect(gridTop, 4000);
                }
              }}
            />
          ) : null}
        </div>
      );
    };

    // Initially unmounted target
    const { rerender, getByTestId } = render(
      <ConditionalHarness mounted={false} targetKey="t1" scrollerKey="s1" />
    );
    expect(latest).toEqual({ start: 0, end: 2000 });

    // Mount target later with the same ref object
    rerender(
      <ConditionalHarness mounted={true} targetKey="t1" scrollerKey="s1" />
    );
    expect(latest).toEqual({ start: 0, end: 400 });

    // Replace target node while keeping ref object
    gridTop = -600;
    rerender(
      <ConditionalHarness mounted={true} targetKey="t2" scrollerKey="s1" />
    );
    expect(latest).toEqual({ start: 600, end: 1000 });

    // Replace scroll container node while keeping containerRef object
    const oldScroller = getByTestId("scroller-s1");
    rerender(
      <ConditionalHarness mounted={true} targetKey="t2" scrollerKey="s2" />
    );

    // Events on old detached scroller are ignored
    gridTop = -1200;
    act(() => {
      oldScroller.dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest).toEqual({ start: 600, end: 1000 });

    // Events on new scroller update range
    act(() => {
      getByTestId("scroller-s2").dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest).toEqual({ start: 1200, end: 1600 });
  });

  it("accounts for scroll container and target clientTop borders", () => {
    let latest: WindowRange = { start: 0, end: 0 };

    const BorderedHarness = () => {
      const scrollRef = useRef<HTMLDivElement>(null);
      const gridRef = useRef<HTMLDivElement>(null);
      latest = useWindowRange(gridRef, {
        overscan: 0,
        containerRef: scrollRef,
      });

      return (
        <div
          ref={(node) => {
            scrollRef.current = node;
            if (node) {
              Object.defineProperty(node, "clientHeight", {
                configurable: true,
                value: 400,
              });
              Object.defineProperty(node, "clientTop", {
                configurable: true,
                value: 10,
              });
              // Outer border top at 100 -> inner client viewport spans [110, 510]
              node.getBoundingClientRect = () => mockRect(100, 420);
            }
          }}
        >
          <div
            ref={(node) => {
              gridRef.current = node;
              if (node) {
                Object.defineProperty(node, "clientTop", {
                  configurable: true,
                  value: 0,
                });
                // Starts at inner client top 110 -> offset = 0
                node.getBoundingClientRect = () => mockRect(110, 4000);
              }
            }}
          />
        </div>
      );
    };

    render(<BorderedHarness />);
    // Without clientTop adjustment, offset would be +10 -> end=390 (omitting bottom 10px!)
    expect(latest).toEqual({ start: 0, end: 400 });
  });

  it("measures self-scrolling elements using scrollTop instead of zero offset", () => {
    let scrollTop = 0;
    let latest: WindowRange = { start: 0, end: 0 };

    const SelfScrollHarness = () => {
      const selfRef = useRef<HTMLDivElement>(null);
      latest = useWindowRange(selfRef, {
        overscan: 0,
        containerRef: selfRef,
      });

      return (
        <div
          data-testid="self-scroller"
          ref={(node) => {
            selfRef.current = node;
            if (node) {
              Object.defineProperty(node, "clientHeight", {
                configurable: true,
                value: 400,
              });
              Object.defineProperty(node, "scrollTop", {
                configurable: true,
                get: () => scrollTop,
              });
              node.getBoundingClientRect = () => mockRect(50, 400);
            }
          }}
        />
      );
    };

    const { getByTestId } = render(<SelfScrollHarness />);
    expect(latest).toEqual({ start: 0, end: 400 });

    scrollTop = 1000;
    act(() => {
      getByTestId("self-scroller").dispatchEvent(new Event("scroll"));
      flushRaf();
    });
    expect(latest).toEqual({ start: 1000, end: 1400 });
  });
});
