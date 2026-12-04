"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

import { resolveElement } from "./use-window-range";
import type { ElementOrRef } from "./use-window-range";

export type GridDirection = "up" | "down" | "left" | "right";
export type GridNavigationTrigger = GridDirection | "home" | "end" | "initial";

export interface UseGridKeysOptions {
  /** Ref to the grid container element (or the element directly). */
  gridRef: ElementOrRef<HTMLElement>;
  /** CSS selector matching focusable cells inside `gridRef` (default: `"[data-grid-cell]"`). */
  cellSelector?: string;
  /** Enable or disable keyboard navigation (default: `true`). */
  enabled?: boolean;
  /**
   * Event listener scope:
   * - `"window"` (default): listens on `window` so arrow keys can enter the grid from anywhere.
   * - `"grid"`: only handles `keydown` events inside the grid container.
   */
  scope?: "window" | "grid";
  /**
   * When `true` (default), pressing an arrow key while no grid cell is focused
   * focuses the first visible cell in the grid.
   */
  autoFocusOnArrow?: boolean;
  /**
   * Ignore navigation when a modal dialog is open (`[role="dialog"][aria-modal="true"]`,
   * `[data-state="open"][role="dialog"]`, or `dialog[open]`). Default: `true`.
   */
  ignoreWhenDialogOpen?: boolean;
  /** Optional custom guard; return `true` to ignore the keyboard event. */
  shouldIgnore?: (event: KeyboardEvent) => boolean;
  /** Scroll behavior passed to `scrollIntoView` (default: `"smooth"`). */
  scrollBehavior?: ScrollBehavior;
  /**
   * Sticky top offset in px used when finding the first visible cell (default: `0`).
   */
  viewportTopOffset?: number;
  /** Optional custom scroll container ref used to determine the visible top edge. */
  scrollContainerRef?: RefObject<HTMLElement | null>;
  /**
   * Invoked when `Enter` is pressed on a directly focused grid cell.
   * When omitted, native browser `Enter` behavior on links and buttons runs untouched.
   */
  onActivate?: (cell: HTMLElement, event: KeyboardEvent) => void;
  /** Invoked whenever `useGridKeys` moves focus to a cell. */
  onFocusChange?: (cell: HTMLElement, trigger: GridNavigationTrigger) => void;
  /**
   * When `true`, pressing `Escape` inside an editable target blurs it.
   * Default: `false`.
   */
  blurEditableOnEscape?: boolean;
}

const EDITABLE_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);

const DIRECTIONS: Record<string, GridDirection> = {
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  arrowup: "up",
};

const OPEN_DIALOG_SELECTOR =
  '[role="dialog"][aria-modal="true"], [data-state="open"][role="dialog"], dialog[open]';

export const isEditableTarget = (element: HTMLElement | null): boolean => {
  if (!element) {
    return false;
  }
  if (EDITABLE_TAGS.has(element.tagName)) {
    return true;
  }
  if (element.isContentEditable) {
    return true;
  }
  const attr = element.getAttribute("contenteditable");
  if (attr !== null && attr.toLowerCase() !== "false") {
    return true;
  }
  return Boolean(
    element.closest?.('[contenteditable]:not([contenteditable="false"])')
  );
};

const hasOpenDialog = (): boolean =>
  typeof document !== "undefined" &&
  document.querySelector(OPEN_DIALOG_SELECTOR) !== null;

const overlapGap = (a: DOMRect, b: DOMRect, axis: "x" | "y"): number =>
  axis === "x"
    ? Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right))
    : Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));

/**
 * Spatial cell finder: selects the nearest cell in `direction`, strongly
 * preferring cells that overlap `current` on the perpendicular axis.
 *
 * Works for arbitrary masonry heights, column spans, and interleaved slots
 * because it uses live bounding-box geometry rather than array indices.
 */
export const findNextGridCell = (
  cells: readonly HTMLElement[],
  current: HTMLElement,
  direction: GridDirection
): HTMLElement | null => {
  const from = current.getBoundingClientRect();
  let best: { cell: HTMLElement; score: number } | null = null;

  for (const cell of cells) {
    if (cell === current) {
      continue;
    }

    const rect = cell.getBoundingClientRect();
    const primary =
      direction === "down"
        ? rect.top - from.bottom
        : direction === "up"
          ? from.top - rect.bottom
          : direction === "right"
            ? rect.left - from.right
            : from.left - rect.right;

    if (primary < -1) {
      continue;
    }

    const horizontal = direction === "left" || direction === "right";
    const secondary = overlapGap(from, rect, horizontal ? "y" : "x");
    const drift = horizontal
      ? Math.abs(rect.top - from.top)
      : Math.abs(rect.left - from.left);
    const score = primary + secondary * 4 + drift * 0.01;

    if (!best || score < best.score) {
      best = { cell, score };
    }
  }

  return best?.cell ?? null;
};

const sortCellsSpatially = (cells: readonly HTMLElement[]): HTMLElement[] => {
  const withRects = cells.map((cell) => ({
    cell,
    rect: cell.getBoundingClientRect(),
  }));
  withRects.sort(
    (a, b) =>
      Math.round(a.rect.top) - Math.round(b.rect.top) ||
      a.rect.left - b.rect.left
  );
  return withRects.map((entry) => entry.cell);
};

const findFirstVisibleCell = (
  sortedCells: readonly HTMLElement[],
  topBoundary: number
): HTMLElement | null =>
  sortedCells.find((cell) => cell.getBoundingClientRect().bottom > topBoundary) ??
  sortedCells[0] ??
  null;

const focusCell = (cell: HTMLElement, scrollBehavior: ScrollBehavior): void => {
  cell.focus({ preventScroll: true });
  cell.scrollIntoView?.({
    behavior: scrollBehavior,
    block: "nearest",
    inline: "nearest",
  });
};

/**
 * Spatial keyboard navigation hook for masonry and standard grids.
 *
 * Supports `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Home`, `End`,
 * and `Enter` (with optional `onActivate`), while safely ignoring editable
 * targets (`input`, `textarea`, `select`, `contenteditable`) and open dialogs.
 */
export const useGridKeys = ({
  gridRef,
  cellSelector = "[data-grid-cell]",
  enabled = true,
  scope = "window",
  autoFocusOnArrow = true,
  ignoreWhenDialogOpen = true,
  shouldIgnore,
  scrollBehavior = "smooth",
  viewportTopOffset = 0,
  scrollContainerRef,
  onActivate,
  onFocusChange,
  blurEditableOnEscape = false,
}: UseGridKeysOptions): void => {
  const callbacksRef = useRef({
    shouldIgnore,
    onActivate,
    onFocusChange,
  });
  callbacksRef.current = {
    shouldIgnore,
    onActivate,
    onFocusChange,
  };

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      return;
    }

    const grid = resolveElement(gridRef);
    const listenTarget: EventTarget | null =
      scope === "grid" ? grid : window;
    if (!listenTarget) {
      return;
    }

    const onKeyDown = (rawEvent: Event) => {
      const event = rawEvent as KeyboardEvent;
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }

      if (ignoreWhenDialogOpen && hasOpenDialog()) {
        return;
      }

      if (callbacksRef.current.shouldIgnore?.(event)) {
        return;
      }

      const target =
        event.target instanceof HTMLElement
          ? event.target
          : document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;

      if (isEditableTarget(target)) {
        if (blurEditableOnEscape && event.key === "Escape") {
          target?.blur();
        }
        return;
      }

      const activeGrid = resolveElement(gridRef);
      if (!activeGrid) {
        return;
      }

      const cells = Array.from(
        activeGrid.querySelectorAll<HTMLElement>(cellSelector)
      );
      if (cells.length === 0) {
        return;
      }

      const matchedCell = target?.closest<HTMLElement>(cellSelector) ?? null;
      const current =
        matchedCell && cells.includes(matchedCell) ? matchedCell : null;

      const keyLower = event.key.toLowerCase();

      if (keyLower === "enter") {
        if (current && target === current && callbacksRef.current.onActivate) {
          event.preventDefault();
          callbacksRef.current.onActivate(current, event);
        }
        return;
      }

      if (keyLower === "home" || keyLower === "end") {
        const insideGrid =
          current !== null || (target !== null && activeGrid.contains(target));
        if (!insideGrid) {
          return;
        }
        const sorted = sortCellsSpatially(cells);
        const destination =
          keyLower === "home" ? sorted[0] : sorted[sorted.length - 1];
        if (destination) {
          event.preventDefault();
          focusCell(destination, scrollBehavior);
          callbacksRef.current.onFocusChange?.(
            destination,
            keyLower === "home" ? "home" : "end"
          );
        }
        return;
      }

      const direction = DIRECTIONS[keyLower];
      if (!direction) {
        return;
      }

      let next: HTMLElement | null = null;
      let trigger: GridNavigationTrigger = direction;

      if (current) {
        next = findNextGridCell(cells, current, direction);
      } else if (autoFocusOnArrow) {
        const containerTop =
          scrollContainerRef?.current?.getBoundingClientRect().top ?? 0;
        const sorted = sortCellsSpatially(cells);
        next = findFirstVisibleCell(sorted, containerTop + viewportTopOffset);
        trigger = "initial";
      }

      if (next) {
        event.preventDefault();
        focusCell(next, scrollBehavior);
        callbacksRef.current.onFocusChange?.(next, trigger);
      }
    };

    listenTarget.addEventListener("keydown", onKeyDown);
    return () => {
      listenTarget.removeEventListener("keydown", onKeyDown);
    };
  }, [
    gridRef,
    cellSelector,
    enabled,
    scope,
    autoFocusOnArrow,
    ignoreWhenDialogOpen,
    scrollBehavior,
    viewportTopOffset,
    scrollContainerRef,
    blurEditableOnEscape,
  ]);
};
