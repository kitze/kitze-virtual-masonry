"use client";

import { useEffect, useState } from "react";
import type { RefObject } from "react";

export type ElementOrRef<T extends HTMLElement = HTMLElement> =
  | T
  | RefObject<T | null>
  | null
  | undefined;

export interface WindowRange {
  readonly start: number;
  readonly end: number;
}

export interface UseWindowRangeOptions {
  /**
   * Extra viewport heights rendered above and below the visible area.
   * Default: `1.5`.
   */
  overscan?: number;
  /**
   * Explicit custom scroll container element.
   * Pass `null` to force `window` scrolling without ancestor auto-detection.
   */
  scrollElement?: HTMLElement | null;
  /** Ref to an explicit custom scroll container element. */
  containerRef?: RefObject<HTMLElement | null>;
  /**
   * Auto-detect the nearest scrollable ancestor (`overflow-y: auto | scroll | overlay`)
   * when neither `scrollElement` nor `containerRef` is provided. Default: `true`.
   */
  detectScrollParent?: boolean;
  /**
   * Minimum scroll delta (as a fraction of viewport height) required before
   * committing a state update during scroll/resize. Set `0` to update every RAF.
   * Default: `0.25`.
   */
  threshold?: number;
  /**
   * Initial visible range used during SSR and before the first browser measurement.
   * Default: `{ start: 0, end: 2000 }`.
   */
  initialRange?: WindowRange;
  /** Enable or disable scroll/resize tracking (default: `true`). */
  enabled?: boolean;
}

export const DEFAULT_OVERSCAN = 1.5;
export const DEFAULT_INITIAL_RANGE: WindowRange = { start: 0, end: 2000 };

export const resolveElement = <T extends HTMLElement>(
  target: ElementOrRef<T>
): T | null => {
  if (!target) {
    return null;
  }
  if (typeof target === "object" && "current" in target) {
    return target.current;
  }
  return target;
};

const findScrollParent = (element: HTMLElement): HTMLElement | null => {
  if (typeof getComputedStyle !== "function") {
    return null;
  }
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (
      overflowY === "auto" ||
      overflowY === "scroll" ||
      overflowY === "overlay"
    ) {
      return node;
    }
  }
  return null;
};

/**
 * Tracks the vertical slice `[start, end]` of `element` (in `element`'s own
 * coordinate space) visible inside `window` or a custom scroll container,
 * expanded by `overscan` viewport heights on each side.
 *
 * Updates are coalesced to at most one per animation frame via
 * `requestAnimationFrame`, with `ResizeObserver` support and full SSR safety.
 */
export const useWindowRange = (
  element: ElementOrRef<HTMLElement>,
  options?: number | UseWindowRangeOptions
): WindowRange => {
  const normalized: UseWindowRangeOptions =
    typeof options === "number" ? { overscan: options } : (options ?? {});

  const overscan =
    typeof normalized.overscan === "number" && Number.isFinite(normalized.overscan)
      ? Math.max(0, normalized.overscan)
      : DEFAULT_OVERSCAN;
  const threshold =
    typeof normalized.threshold === "number" && Number.isFinite(normalized.threshold)
      ? Math.max(0, normalized.threshold)
      : 0.25;
  const detectScrollParent = normalized.detectScrollParent ?? true;
  const enabled = normalized.enabled ?? true;
  const scrollElement = normalized.scrollElement;
  const containerRef = normalized.containerRef;

  const [range, setRange] = useState<WindowRange>(
    () => normalized.initialRange ?? DEFAULT_INITIAL_RANGE
  );

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      return;
    }

    const targetElement = resolveElement(element);
    if (!targetElement) {
      return;
    }

    let container: HTMLElement | null = null;
    if (scrollElement !== undefined) {
      container = scrollElement;
    } else if (containerRef !== undefined) {
      container = containerRef.current;
    } else if (detectScrollParent) {
      container = findScrollParent(targetElement);
    }

    const scrollTarget: HTMLElement | Window = container ?? window;
    let frameId = 0;

    const measure = (force: boolean) => {
      const viewportTop = container ? container.getBoundingClientRect().top : 0;
      const viewportHeight = container
        ? container.clientHeight || container.getBoundingClientRect().height
        : window.innerHeight;
      const safeViewport = Math.max(0, viewportHeight);
      const offset = targetElement.getBoundingClientRect().top - viewportTop;
      const start = Math.max(0, -offset - safeViewport * overscan);
      const end = -offset + safeViewport * (1 + overscan);
      const minDelta = force ? 0 : safeViewport * threshold;

      setRange((previous) => {
        if (previous.start === start && previous.end === end) {
          return previous;
        }
        if (
          minDelta > 0 &&
          Math.abs(previous.start - start) < minDelta &&
          Math.abs(previous.end - end) < minDelta
        ) {
          return previous;
        }
        return { start, end };
      });
    };

    const schedule = () => {
      if (frameId !== 0) {
        return;
      }
      frameId = window.requestAnimationFrame(() => {
        frameId = 0;
        measure(false);
      });
    };

    measure(true);
    scrollTarget.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(schedule);
      resizeObserver.observe(targetElement);
      if (container && container !== targetElement) {
        resizeObserver.observe(container);
      }
    }

    return () => {
      scrollTarget.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      resizeObserver?.disconnect();
      if (frameId !== 0) {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, [
    element,
    overscan,
    threshold,
    detectScrollParent,
    enabled,
    scrollElement,
    containerRef,
  ]);

  return range;
};
