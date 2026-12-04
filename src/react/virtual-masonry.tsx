"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import type { AriaRole, CSSProperties, HTMLAttributes, ReactElement, ReactNode, Ref, RefObject } from "react";

import {
  DEFAULT_GAP,
  DEFAULT_MIN_COLUMN_WIDTH,
  computeColumnMetrics,
  computeColumnWidth,
  computeMasonryLayout,
  getVisibleColumns,
  heightFromAspectRatio,
  interleaveSlots,
} from "../core";
import type {
  InterleaveSlotContext,
  MasonryEntry,
  MasonryLayout,
  PlacedItem,
} from "../core";
import { DEFAULT_OVERSCAN, useWindowRange } from "./use-window-range";
import type { WindowRange } from "./use-window-range";

export interface VirtualMasonryRenderItemContext {
  /** Zero-based index in the original `items` array. */
  readonly index: number;
  /** Zero-based column index. */
  readonly column: number;
  /** Computed width of the tile in px. */
  readonly width: number;
  /** Computed height of the tile in px. */
  readonly height: number;
  /** Vertical offset from the top of the grid in px. */
  readonly top: number;
  /** Horizontal offset from the left of the grid in px. */
  readonly left: number;
}

export interface VirtualMasonryRenderSlotContext {
  /** Zero-based emission index across all rendered slots. */
  readonly slotIndex: number;
  /** Zero-based column index. */
  readonly column: number;
  /** Computed width of the tile in px. */
  readonly width: number;
  /** Computed height of the tile in px. */
  readonly height: number;
  /** Vertical offset from the top of the grid in px. */
  readonly top: number;
  /** Horizontal offset from the left of the grid in px. */
  readonly left: number;
}

export interface VirtualMasonryProps<T, S = never> {
  /** Content items to lay out in the masonry grid. */
  items: readonly T[];
  /** Render function for each content item. */
  renderItem: (
    item: T,
    context: VirtualMasonryRenderItemContext
  ) => ReactNode;
  /** Stable key extractor for each content item (default: `item-${index}`). */
  getItemKey?: (item: T, index: number) => string;

  /**
   * Returns the exact height (in px) for a content item given `columnWidth`.
   * Takes precedence over `getItemAspectRatio`.
   */
  getItemHeight?: (item: T, columnWidth: number, index: number) => number;
  /**
   * Returns the `width / height` aspect ratio for a content item.
   * Used to derive tile height (`columnWidth / aspectRatio + itemExtraHeight`)
   * when `getItemHeight` is not provided. Defaults to `1` (square).
   */
  getItemAspectRatio?: (item: T, index: number) => number;
  /**
   * Fixed extra vertical height in px (e.g. caption/footer chrome) added when
   * sizing tiles via `getItemAspectRatio`. Default: `0`.
   */
  itemExtraHeight?: number;

  /** Fixed column count override (ignores responsive `minColumnWidth`). */
  columns?: number;
  /** Minimum column width in px for responsive column calculation (default: `200`). */
  minColumnWidth?: number;
  /** Minimum responsive column count (default: `1`). */
  minColumns?: number;
  /** Maximum responsive column count (default: `Infinity`). */
  maxColumns?: number;
  /** Horizontal and vertical gap between tiles in px (default: `8`). */
  gap?: number;

  /**
   * Fallback container width in px used during SSR and before `ResizeObserver`
   * reports a non-zero width. Default: `800`.
   */
  initialWidth?: number;
  /**
   * Optional SSR/pre-measurement column count override (ignored once measured
   * or when `columns` is set).
   */
  initialColumns?: number;
  /**
   * Initial visible vertical slice used during SSR and before the first scroll
   * measurement. Default: `{ start: 0, end: 2000 }`.
   */
  initialRange?: WindowRange;
  /**
   * Extra viewport heights rendered above and below the viewport.
   * Default: `1.5`.
   */
  overscan?: number;
  /** Optional custom scroll container ref for virtualization. */
  scrollContainerRef?: RefObject<HTMLElement | null>;
  /** Optional direct custom scroll container element. */
  scrollElement?: HTMLElement | null;

  /** Ordered list of slots (sponsors, ads, promos) to interleave. */
  slots?: readonly S[];
  /**
   * Insert the next slot from `slots` after every N content items.
   * Accepts a positive integer or a function of `columnCount` (default: `4`).
   */
  slotEvery?: number | ((columnCount: number) => number);
  /** Number of content items before the first slot (defaults to `slotEvery`). */
  slotStartAfter?: number;
  /** Cycle through `slots` repeatedly once exhausted (default: `false`). */
  repeatSlots?: boolean;
  /** Append remaining unused `slots` at the end for short item lists (default: `false`). */
  appendRemainingSlots?: boolean;
  /** Dynamic slot injection callback invoked after each content item. */
  injectSlot?: (
    context: InterleaveSlotContext
  ) => S | readonly S[] | null | undefined;
  /** Render function for interleaved slots. */
  renderSlot?: (
    slot: S,
    context: VirtualMasonryRenderSlotContext
  ) => ReactNode;
  /** Returns exact height (in px) for a slot given `columnWidth`. */
  getSlotHeight?: (slot: S, columnWidth: number, slotIndex: number) => number;
  /** Returns `width / height` aspect ratio for a slot when `getSlotHeight` is not provided. */
  getSlotAspectRatio?: (slot: S, slotIndex: number) => number;
  /** Stable key extractor for slots. */
  getSlotKey?: (slot: S, slotIndex: number, sourceIndex: number) => string;
  /** Deduplicate content items using `getItemKey` (default: `false`). */
  dedupeItems?: boolean;

  /** Ref forwarded to the root masonry container element. */
  ref?: Ref<HTMLDivElement>;
  /** Class name applied to the root masonry container. */
  className?: string;
  /** Inline styles merged onto the root masonry container. */
  style?: CSSProperties;
  /** Class name applied to every positioned tile wrapper. */
  tileClassName?: string;
  /** Optional ARIA role for the root container. */
  role?: AriaRole;
  /** Optional ARIA label for the root container. */
  "aria-label"?: string;
  /** Additional HTML attributes applied to the root container `<div>`. */
  containerProps?: Omit<
    HTMLAttributes<HTMLDivElement>,
    "children" | "className" | "style" | "role" | "aria-label"
  >;
  /** Called whenever the computed masonry layout changes. */
  onLayoutChange?: (layout: MasonryLayout<MasonryEntry<T, S>>) => void;
}

interface MasonryTileProps<T, S> {
  placed: PlacedItem<MasonryEntry<T, S>>;
  renderItem: (
    item: T,
    context: VirtualMasonryRenderItemContext
  ) => ReactNode;
  renderSlot?: (
    slot: S,
    context: VirtualMasonryRenderSlotContext
  ) => ReactNode;
  tileClassName?: string;
}

const MasonryTileInner = <T, S>({
  placed,
  renderItem,
  renderSlot,
  tileClassName,
}: MasonryTileProps<T, S>): ReactElement => {
  const entry = placed.item;
  const content =
    entry.kind === "item"
      ? renderItem(entry.item, {
          index: entry.itemIndex,
          column: placed.column,
          width: placed.width,
          height: placed.height,
          top: placed.top,
          left: placed.left,
        })
      : renderSlot
        ? renderSlot(entry.slot, {
            slotIndex: entry.slotIndex,
            column: placed.column,
            width: placed.width,
            height: placed.height,
            top: placed.top,
            left: placed.left,
          })
        : null;

  return (
    <div
      className={tileClassName}
      data-masonry-tile=""
      data-masonry-kind={entry.kind}
      data-masonry-column={placed.column}
      style={{
        position: "absolute",
        top: placed.top,
        left: placed.left,
        width: placed.width,
        height: placed.height,
      }}
    >
      {content}
    </div>
  );
};

const MasonryTile = memo(MasonryTileInner) as typeof MasonryTileInner;

const assignRef = <T,>(ref: Ref<T> | undefined, value: T | null): void => {
  if (!ref) {
    return;
  }
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as { current: T | null }).current = value;
  }
};

/**
 * Append-stable, zero-dependency virtualized React masonry grid.
 *
 * Only mounts tiles intersecting the current scroll viewport (± `overscan`),
 * automatically recalculates responsive columns via `ResizeObserver`, supports
 * interleaved promo/sponsor slots, and renders an SSR-safe initial layout
 * before hydration.
 */
export function VirtualMasonry<T, S = never>({
  items,
  renderItem,
  getItemKey,
  getItemHeight,
  getItemAspectRatio,
  itemExtraHeight = 0,
  columns,
  minColumnWidth = DEFAULT_MIN_COLUMN_WIDTH,
  minColumns = 1,
  maxColumns,
  gap = DEFAULT_GAP,
  initialWidth = 800,
  initialColumns,
  initialRange,
  overscan = DEFAULT_OVERSCAN,
  scrollContainerRef,
  scrollElement,
  slots,
  slotEvery,
  slotStartAfter,
  repeatSlots,
  appendRemainingSlots,
  injectSlot,
  renderSlot,
  getSlotHeight,
  getSlotAspectRatio,
  getSlotKey,
  dedupeItems,
  ref,
  className,
  style,
  tileClassName,
  role,
  "aria-label": ariaLabel,
  containerProps,
  onLayoutChange,
}: VirtualMasonryProps<T, S>): ReactElement {
  const [containerNode, setContainerNode] = useState<HTMLDivElement | null>(
    null
  );
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);

  const setContainerRef = useCallback(
    (node: HTMLDivElement | null) => {
      setContainerNode(node);
      assignRef(ref, node);
    },
    [ref]
  );

  useEffect(() => {
    if (!containerNode || typeof window === "undefined") {
      return;
    }

    const updateWidth = (next: number) => {
      if (Number.isFinite(next) && next > 0) {
        setMeasuredWidth((previous) => (previous === next ? previous : next));
      }
    };

    updateWidth(containerNode.getBoundingClientRect().width);

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const next =
        entry?.contentRect.width || containerNode.getBoundingClientRect().width;
      updateWidth(next);
    });
    observer.observe(containerNode);

    return () => {
      observer.disconnect();
    };
  }, [containerNode]);

  const activeWidth = measuredWidth ?? initialWidth;
  const metrics = useMemo(() => {
    if (
      measuredWidth === null &&
      columns === undefined &&
      initialColumns !== undefined &&
      Number.isFinite(initialColumns) &&
      initialColumns >= 1
    ) {
      const columnCount = Math.floor(initialColumns);
      const safeGap = Number.isFinite(gap) ? Math.max(0, gap) : DEFAULT_GAP;
      return {
        columnCount,
        columnWidth: computeColumnWidth(activeWidth, columnCount, safeGap),
        gap: safeGap,
      };
    }

    return computeColumnMetrics({
      containerWidth: activeWidth,
      columns,
      minColumnWidth,
      minColumns,
      maxColumns,
      gap,
    });
  }, [
    measuredWidth,
    activeWidth,
    columns,
    initialColumns,
    minColumnWidth,
    minColumns,
    maxColumns,
    gap,
  ]);

  const entries = useMemo(
    () =>
      interleaveSlots<T, S>(items, {
        slots,
        every: slotEvery,
        startAfter: slotStartAfter,
        columnCount: metrics.columnCount,
        repeat: repeatSlots,
        appendRemaining: appendRemainingSlots,
        dedupe: dedupeItems,
        getItemKey,
        getSlotKey,
        injectSlot,
      }),
    [
      items,
      slots,
      slotEvery,
      slotStartAfter,
      metrics.columnCount,
      repeatSlots,
      appendRemainingSlots,
      dedupeItems,
      getItemKey,
      getSlotKey,
      injectSlot,
    ]
  );

  const layout = useMemo(
    () =>
      computeMasonryLayout(entries, {
        columnCount: metrics.columnCount,
        columnWidth: metrics.columnWidth,
        gap: metrics.gap,
        getItemHeight: (entry, columnWidth) => {
          if (entry.kind === "item") {
            if (getItemHeight) {
              return getItemHeight(entry.item, columnWidth, entry.itemIndex);
            }
            const ratio = getItemAspectRatio
              ? getItemAspectRatio(entry.item, entry.itemIndex)
              : 1;
            return heightFromAspectRatio(columnWidth, ratio, itemExtraHeight);
          }

          if (getSlotHeight) {
            return getSlotHeight(entry.slot, columnWidth, entry.slotIndex);
          }
          const slotRatio = getSlotAspectRatio
            ? getSlotAspectRatio(entry.slot, entry.slotIndex)
            : 1;
          return heightFromAspectRatio(columnWidth, slotRatio);
        },
      }),
    [
      entries,
      metrics.columnCount,
      metrics.columnWidth,
      metrics.gap,
      getItemHeight,
      getItemAspectRatio,
      itemExtraHeight,
      getSlotHeight,
      getSlotAspectRatio,
    ]
  );

  useEffect(() => {
    onLayoutChange?.(layout);
  }, [layout, onLayoutChange]);

  const range = useWindowRange(containerNode, {
    overscan,
    scrollElement,
    containerRef: scrollContainerRef,
    initialRange,
  });

  const visibleColumns = useMemo(
    () => getVisibleColumns(layout, range.start, range.end),
    [layout, range.start, range.end]
  );

  return (
    <div
      {...containerProps}
      ref={setContainerRef}
      className={className}
      role={role}
      aria-label={ariaLabel}
      data-masonry-grid=""
      data-masonry-columns={layout.columnCount}
      style={{
        ...style,
        position: style?.position ?? "relative",
        height: layout.height,
      }}
    >
      {visibleColumns.map((column) =>
        column.map((placed) => (
          <MasonryTile
            key={placed.item.key}
            placed={placed}
            renderItem={renderItem}
            renderSlot={renderSlot}
            tileClassName={tileClassName}
          />
        ))
      )}
    </div>
  );
}
