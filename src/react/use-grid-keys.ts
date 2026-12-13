"use client";

import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import type { MasonryLayout, PlacedItem } from "../core";
import {
  findScrollParent,
  isRefObject,
  resolveElement,
  useIsomorphicLayoutEffect,
} from "./use-window-range";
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
  /**
   * Optional `MasonryLayout` for layout-aware virtualized keyboard navigation.
   * When provided (e.g., from `VirtualMasonry`'s `onLayoutChange`), `Home`,
   * `End`, and arrow keys can traverse across unmounted virtualized tiles by
   * scrolling the destination into view and focusing it once mounted.
   */
  layout?: MasonryLayout<unknown>;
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

interface BoxRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface ActiveGridEntry {
  readonly grid: HTMLElement;
  readonly cellSelector: string;
}

const activeGrids = new Set<ActiveGridEntry>();

const overlapGap = (a: BoxRect, b: BoxRect, axis: "x" | "y"): number =>
  axis === "x"
    ? Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right))
    : Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));

const findBestInDirection = <T>(
  candidates: readonly T[],
  getRect: (item: T) => BoxRect,
  current: T,
  currentRect: BoxRect,
  direction: GridDirection,
  excluded?: ReadonlySet<T>
): T | null => {
  let best: { item: T; score: number } | null = null;
  const horizontal = direction === "left" || direction === "right";

  for (const candidate of candidates) {
    if (candidate === current || excluded?.has(candidate)) {
      continue;
    }

    const rect = getRect(candidate);
    const primary =
      direction === "down"
        ? rect.top - currentRect.bottom
        : direction === "up"
          ? currentRect.top - rect.bottom
          : direction === "right"
            ? rect.left - currentRect.right
            : currentRect.left - rect.right;

    if (primary < -1) {
      continue;
    }

    const secondary = overlapGap(currentRect, rect, horizontal ? "y" : "x");
    const drift = horizontal
      ? Math.abs(rect.top - currentRect.top)
      : Math.abs(rect.left - currentRect.left);
    const score = primary + secondary * 4 + drift * 0.01;

    if (!best || score < best.score) {
      best = { item: candidate, score };
    }
  }

  return best?.item ?? null;
};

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
): HTMLElement | null =>
  findBestInDirection(
    cells,
    (cell) => cell.getBoundingClientRect(),
    current,
    current.getBoundingClientRect(),
    direction
  );

const isFocusableCell = (cell: HTMLElement): boolean => {
  if ("disabled" in cell && Boolean((cell as HTMLButtonElement).disabled)) {
    return false;
  }
  if (cell.hasAttribute("disabled")) {
    return false;
  }
  if (cell.closest?.("[inert]")) {
    return false;
  }
  if (cell.tabIndex < 0 && !cell.hasAttribute("tabindex")) {
    return false;
  }
  return true;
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

const findVisibleCells = (
  sortedCells: readonly HTMLElement[],
  topBoundary: number,
  bottomBoundary: number
): HTMLElement[] => {
  if (bottomBoundary <= topBoundary) {
    return [];
  }
  return sortedCells.filter((cell) => {
    const rect = cell.getBoundingClientRect();
    return rect.bottom > topBoundary && rect.top < bottomBoundary;
  });
};

const focusCell = (
  cell: HTMLElement,
  scrollBehavior: ScrollBehavior
): boolean => {
  cell.focus({ preventScroll: true });
  if (cell.ownerDocument.activeElement !== cell) {
    return false;
  }
  cell.scrollIntoView?.({
    behavior: scrollBehavior,
    block: "nearest",
    inline: "nearest",
  });
  return true;
};

const placedToBox = (placed: PlacedItem<unknown>): BoxRect => ({
  left: placed.left,
  right: placed.left + placed.width,
  top: placed.top,
  bottom: placed.top + placed.height,
});

const findMountedTileForIndex = (
  grid: HTMLElement,
  index: number
): HTMLElement | null =>
  grid.querySelector<HTMLElement>(`[data-masonry-index="${index}"]`);

const findFocusableCellInTile = (
  tile: HTMLElement,
  cellSelector: string
): HTMLElement | null => {
  if (tile.matches(cellSelector) && isFocusableCell(tile)) {
    return tile;
  }
  const candidates = tile.querySelectorAll<HTMLElement>(cellSelector);
  for (const candidate of candidates) {
    if (isFocusableCell(candidate)) {
      return candidate;
    }
  }
  return null;
};

const getPlacedIndexForCell = (
  cell: HTMLElement,
  grid: HTMLElement
): number | null => {
  const tile = cell.closest<HTMLElement>("[data-masonry-index]");
  if (!tile || !grid.contains(tile)) {
    return null;
  }
  const raw = tile.dataset.masonryIndex;
  if (raw === undefined) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

const scrollToPlaced = (
  activeGrid: HTMLElement,
  placed: PlacedItem<unknown>,
  scrollContainerRef: RefObject<HTMLElement | null> | undefined,
  viewportTopOffset: number,
  scrollBehavior: ScrollBehavior
): void => {
  const explicitScroller = scrollContainerRef?.current ?? null;
  const scroller =
    explicitScroller ??
    (scrollContainerRef === undefined ? findScrollParent(activeGrid) : null);

  if (scroller) {
    const gridRect = activeGrid.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const gridOffsetInScroller =
      gridRect.top +
      activeGrid.clientTop -
      (scrollerRect.top + scroller.clientTop);
    const targetScrollTop = Math.max(
      0,
      scroller.scrollTop + gridOffsetInScroller + placed.top - viewportTopOffset
    );
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({ top: targetScrollTop, behavior: scrollBehavior });
    } else {
      scroller.scrollTop = targetScrollTop;
    }
    return;
  }

  const gridRect = activeGrid.getBoundingClientRect();
  const targetScrollY = Math.max(
    0,
    window.scrollY +
      gridRect.top +
      activeGrid.clientTop +
      placed.top -
      viewportTopOffset
  );
  window.scrollTo?.({ top: targetScrollY, behavior: scrollBehavior });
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
  layout,
}: UseGridKeysOptions): void => {
  const callbacksRef = useRef({
    shouldIgnore,
    onActivate,
    onFocusChange,
  });
  const layoutRef = useRef(layout);

  useIsomorphicLayoutEffect(() => {
    callbacksRef.current = {
      shouldIgnore,
      onActivate,
      onFocusChange,
    };
    layoutRef.current = layout;
  }, [shouldIgnore, onActivate, onFocusChange, layout]);

  const gridIsRef = isRefObject(gridRef);
  const [trackedGrid, setTrackedGrid] = useState<HTMLElement | null>(null);

  useIsomorphicLayoutEffect(() => {
    const nextGrid = gridIsRef ? gridRef.current : null;
    setTrackedGrid((previous) => (previous === nextGrid ? previous : nextGrid));
  });

  const resolvedGrid = gridIsRef ? trackedGrid : (gridRef ?? null);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      return;
    }

    const listenTarget: EventTarget | null =
      scope === "grid" ? resolvedGrid : window;
    if (!listenTarget) {
      return;
    }

    const registryEntry: ActiveGridEntry | null = resolvedGrid
      ? { grid: resolvedGrid, cellSelector }
      : null;
    if (registryEntry) {
      activeGrids.add(registryEntry);
    }

    let pendingObserver: MutationObserver | null = null;
    let pendingTimer: ReturnType<typeof setTimeout> | null = null;

    const clearPendingFocus = () => {
      pendingObserver?.disconnect();
      pendingObserver = null;
      if (pendingTimer !== null) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
      }
    };

    const focusWhenMounted = (
      activeGrid: HTMLElement,
      placed: PlacedItem<unknown>,
      trigger: GridNavigationTrigger
    ) => {
      clearPendingFocus();

      const tryFocus = (): boolean => {
        const tile = findMountedTileForIndex(activeGrid, placed.index);
        if (!tile) {
          return false;
        }
        const cell = findFocusableCellInTile(tile, cellSelector);
        if (!cell) {
          return false;
        }
        if (focusCell(cell, scrollBehavior)) {
          clearPendingFocus();
          callbacksRef.current.onFocusChange?.(cell, trigger);
          return true;
        }
        return false;
      };

      scrollToPlaced(
        activeGrid,
        placed,
        scrollContainerRef,
        viewportTopOffset,
        scrollBehavior
      );

      if (tryFocus()) {
        return;
      }

      if (typeof MutationObserver !== "undefined") {
        pendingObserver = new MutationObserver(() => {
          tryFocus();
        });
        pendingObserver.observe(activeGrid, {
          childList: true,
          subtree: true,
        });
        pendingTimer = setTimeout(clearPendingFocus, 2000);
      }
    };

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

      const activeGrid = resolvedGrid ?? resolveElement(gridRef);
      if (!activeGrid) {
        return;
      }

      // Defer when focus/event belongs to another grid (sibling or nested)
      const matchedCell = target?.closest<HTMLElement>(cellSelector) ?? null;
      if (matchedCell && !activeGrid.contains(matchedCell)) {
        return;
      }
      if (target) {
        for (const other of activeGrids) {
          if (other.grid === activeGrid) {
            continue;
          }
          if (other.grid.contains(target) && !other.grid.contains(activeGrid)) {
            const otherMatched =
              target.closest<HTMLElement>(other.cellSelector) ?? null;
            if (
              activeGrid.contains(other.grid) ||
              (otherMatched && other.grid.contains(otherMatched))
            ) {
              return;
            }
          }
        }
      }

      const rawCells = Array.from(
        activeGrid.querySelectorAll<HTMLElement>(cellSelector)
      ).filter((cell) => {
        for (const other of activeGrids) {
          if (
            other.grid !== activeGrid &&
            activeGrid.contains(other.grid) &&
            other.grid.contains(cell)
          ) {
            return false;
          }
        }
        return true;
      });

      const current =
        matchedCell && rawCells.includes(matchedCell) ? matchedCell : null;
      const focusableCells = rawCells.filter(isFocusableCell);

      const currentLayout = layoutRef.current;
      const hasLayoutItems = Boolean(
        currentLayout && currentLayout.itemCount > 0
      );

      if (focusableCells.length === 0 && !hasLayoutItems) {
        return;
      }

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
        const trigger = keyLower === "home" ? "home" : "end";

        if (hasLayoutItems && currentLayout) {
          const allPlaced = currentLayout.columns.flat();
          allPlaced.sort(
            (a, b) =>
              Math.round(a.top) - Math.round(b.top) || a.left - b.left
          );
          const ordered =
            trigger === "home" ? allPlaced : [...allPlaced].reverse();

          for (const candidate of ordered) {
            const tile = findMountedTileForIndex(activeGrid, candidate.index);
            if (tile) {
              const cell = findFocusableCellInTile(tile, cellSelector);
              if (cell && focusCell(cell, scrollBehavior)) {
                clearPendingFocus();
                event.preventDefault();
                callbacksRef.current.onFocusChange?.(cell, trigger);
                return;
              }
              continue;
            }
            event.preventDefault();
            focusWhenMounted(activeGrid, candidate, trigger);
            return;
          }
          return;
        }

        const sorted = sortCellsSpatially(focusableCells);
        const ordered = trigger === "home" ? sorted : [...sorted].reverse();
        for (const destination of ordered) {
          if (focusCell(destination, scrollBehavior)) {
            clearPendingFocus();
            event.preventDefault();
            callbacksRef.current.onFocusChange?.(destination, trigger);
            return;
          }
        }
        return;
      }

      const direction = DIRECTIONS[keyLower];
      if (!direction) {
        return;
      }

      if (current) {
        if (hasLayoutItems && currentLayout) {
          const currentIndex = getPlacedIndexForCell(current, activeGrid);
          if (currentIndex !== null) {
            const allPlaced = currentLayout.columns.flat();
            const currentPlaced = allPlaced.find(
              (placed) => placed.index === currentIndex
            );
            if (currentPlaced) {
              const currentBox = placedToBox(currentPlaced);
              const excluded = new Set<PlacedItem<unknown>>();
              while (true) {
                const candidate = findBestInDirection(
                  allPlaced,
                  placedToBox,
                  currentPlaced,
                  currentBox,
                  direction,
                  excluded
                );
                if (!candidate) {
                  return;
                }
                const tile = findMountedTileForIndex(
                  activeGrid,
                  candidate.index
                );
                if (tile) {
                  const cell = findFocusableCellInTile(tile, cellSelector);
                  if (cell && focusCell(cell, scrollBehavior)) {
                    clearPendingFocus();
                    event.preventDefault();
                    callbacksRef.current.onFocusChange?.(cell, direction);
                    return;
                  }
                  excluded.add(candidate);
                  continue;
                }
                event.preventDefault();
                focusWhenMounted(activeGrid, candidate, direction);
                return;
              }
            }
          }
        }

        const excluded = new Set<HTMLElement>();
        const candidatePool = focusableCells.includes(current)
          ? focusableCells
          : [...focusableCells, current];
        const currentRect = current.getBoundingClientRect();

        while (true) {
          const next = findBestInDirection(
            candidatePool,
            (cell) => cell.getBoundingClientRect(),
            current,
            currentRect,
            direction,
            excluded
          );
          if (!next) {
            return;
          }
          if (focusCell(next, scrollBehavior)) {
            clearPendingFocus();
            event.preventDefault();
            callbacksRef.current.onFocusChange?.(next, direction);
            return;
          }
          excluded.add(next);
        }
      } else if (autoFocusOnArrow) {
        if (focusableCells.length === 0) {
          return;
        }
        const windowBottom = window.innerHeight;
        let topBoundary = viewportTopOffset;
        let bottomBoundary = windowBottom;

        const scroller = scrollContainerRef?.current ?? null;
        if (scroller) {
          const scrollerRect = scroller.getBoundingClientRect();
          const scrollerTop = scrollerRect.top + scroller.clientTop;
          const scrollerHeight =
            scroller.clientHeight > 0
              ? scroller.clientHeight
              : scrollerRect.height;
          const scrollerBottom = scrollerTop + scrollerHeight;
          topBoundary = Math.max(0, scrollerTop) + viewportTopOffset;
          bottomBoundary =
            windowBottom > 0
              ? Math.min(windowBottom, scrollerBottom)
              : scrollerBottom;
        }

        const sorted = sortCellsSpatially(focusableCells);
        const visible = findVisibleCells(sorted, topBoundary, bottomBoundary);
        for (const candidate of visible) {
          if (focusCell(candidate, scrollBehavior)) {
            clearPendingFocus();
            event.preventDefault();
            callbacksRef.current.onFocusChange?.(candidate, "initial");
            return;
          }
        }
      }
    };

    listenTarget.addEventListener("keydown", onKeyDown);
    return () => {
      clearPendingFocus();
      if (registryEntry) {
        activeGrids.delete(registryEntry);
      }
      listenTarget.removeEventListener("keydown", onKeyDown);
    };
  }, [
    gridRef,
    resolvedGrid,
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
