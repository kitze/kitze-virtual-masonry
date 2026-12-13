import { DEFAULT_GAP } from "./columns";

export interface VerticalSpan {
  readonly top: number;
  readonly height: number;
}

export interface PlacedItem<T> extends VerticalSpan {
  readonly item: T;
  /** Zero-based index of this item in the input array. */
  readonly index: number;
  /** Zero-based column index. */
  readonly column: number;
  /** Vertical offset from the top of the grid in px. */
  readonly top: number;
  /** Horizontal offset from the left of the grid in px. */
  readonly left: number;
  /** Width of this tile in px. */
  readonly width: number;
  /** Height of this tile in px. */
  readonly height: number;
}

/** Alias for `PlacedItem<T>`. */
export type Placed<T> = PlacedItem<T>;

export interface MasonryLayout<T> {
  /** Placed items grouped by column, sorted ascending by `top` within each column. */
  readonly columns: readonly (readonly PlacedItem<T>[])[];
  /** Visual height (bottom edge) of each column in px. */
  readonly columnHeights: readonly number[];
  /** Total height of the masonry container in px. */
  readonly height: number;
  /** Number of columns in the layout. */
  readonly columnCount: number;
  /** Width of each column in px. */
  readonly columnWidth: number;
  /** Horizontal and vertical gap between tiles in px. */
  readonly gap: number;
  /** Total number of placed items across all columns. */
  readonly itemCount: number;
  /** Optional cache key identifying the measurement configuration used for this layout. */
  readonly measurementKey?: unknown;
}

export interface MasonryLayoutOptions<T> {
  /** Number of columns (`>= 1`). */
  columnCount: number;
  /** Width of each column in px (default: `0`). */
  columnWidth?: number;
  /** Gap between tiles in px (default: `8`). */
  gap?: number;
  /** Returns the height in px for an item at `index` given `columnWidth`. */
  getItemHeight: (item: T, columnWidth: number, index: number) => number;
  /**
   * Optional prior layout for incremental appends (`O(delta)` item measurements).
   * Reused automatically when `columnCount`, `columnWidth`, `gap`, and
   * `measurementKey` match and the prefix of `items` matches `previous`
   * according to `isSameItem`.
   */
  previous?: MasonryLayout<T>;
  /**
   * Equality check used with `previous` to verify that the existing prefix has
   * not changed (default: `Object.is`).
   */
  isSameItem?: (previousItem: T, nextItem: T) => boolean;
  /**
   * Optional cache key or revision for measurement rules (e.g., font scale,
   * expanded-card state, or caption height). When provided, `previous` is only
   * reused if `Object.is(previous.measurementKey, measurementKey)` is `true`.
   */
  measurementKey?: unknown;
}

const monotonicBottomColumns = new WeakSet<readonly VerticalSpan[]>();

const markMonotonicColumns = <T>(columns: readonly (readonly PlacedItem<T>[])[]): void => {
  for (const column of columns) {
    monotonicBottomColumns.add(column);
  }
};

const sanitizeSize = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, value) : 0;

const findShortestColumn = (
  columns: readonly PlacedItem<unknown>[][],
  columnHeights: readonly number[],
  gap: number
): { columnIndex: number; top: number } => {
  let bestIndex = 0;
  let bestTop = columns[0]!.length === 0 ? 0 : columnHeights[0]! + gap;

  for (let col = 1; col < columns.length; col += 1) {
    const candidateTop =
      columns[col]!.length === 0 ? 0 : columnHeights[col]! + gap;
    if (candidateTop < bestTop) {
      bestTop = candidateTop;
      bestIndex = col;
    }
  }

  return { columnIndex: bestIndex, top: bestTop };
};

const checkPrefixReuse = <T>(
  previous: MasonryLayout<T>,
  items: readonly T[],
  columnCount: number,
  columnWidth: number,
  gap: number,
  measurementKey: unknown,
  isSameItem: (a: T, b: T) => boolean
): { reusable: boolean; allIdentical: boolean } => {
  if (
    previous.columnCount !== columnCount ||
    previous.columnWidth !== columnWidth ||
    previous.gap !== gap ||
    !Object.is(previous.measurementKey, measurementKey) ||
    items.length < previous.itemCount
  ) {
    return { reusable: false, allIdentical: false };
  }

  let allIdentical = true;
  for (const column of previous.columns) {
    for (const placed of column) {
      if (placed.index < 0 || placed.index >= items.length) {
        return { reusable: false, allIdentical: false };
      }
      const candidate = items[placed.index] as T;
      if (!isSameItem(placed.item, candidate)) {
        return { reusable: false, allIdentical: false };
      }
      if (allIdentical && !Object.is(placed.item, candidate)) {
        allIdentical = false;
      }
    }
  }

  return { reusable: true, allIdentical };
};

const placeRange = <T>(
  items: readonly T[],
  startIndex: number,
  indexOffset: number,
  columns: PlacedItem<T>[][],
  columnHeights: number[],
  columnWidth: number,
  gap: number,
  getItemHeight: (item: T, columnWidth: number, index: number) => number
): void => {
  const stride = columnWidth + gap;
  for (let i = startIndex; i < items.length; i += 1) {
    const item = items[i]!;
    const itemIndex = indexOffset + i;
    const { columnIndex, top } = findShortestColumn(columns, columnHeights, gap);
    const height = sanitizeSize(getItemHeight(item, columnWidth, itemIndex));
    columns[columnIndex]!.push({
      item,
      index: itemIndex,
      column: columnIndex,
      top,
      left: columnIndex * stride,
      width: columnWidth,
      height,
    });
    columnHeights[columnIndex] = top + height;
  }
};

/**
 * Append-stable shortest-column masonry layout engine.
 *
 * Each item is placed into the currently shortest column (breaking ties to the
 * left). Because earlier placements never depend on later items, appending new
 * pages for infinite scroll preserves the exact position of every existing card
 * at the same column count and width.
 */
export const computeMasonryLayout = <T>(
  items: readonly T[],
  options: MasonryLayoutOptions<T>
): MasonryLayout<T> => {
  const columnCount = Number.isFinite(options.columnCount)
    ? Math.max(1, Math.floor(options.columnCount))
    : 1;
  const columnWidth =
    options.columnWidth !== undefined ? sanitizeSize(options.columnWidth) : 0;
  const gap =
    options.gap !== undefined ? sanitizeSize(options.gap) : DEFAULT_GAP;
  const isSameItem = options.isSameItem ?? Object.is;
  const measurementKey = options.measurementKey;

  const previous = options.previous;
  if (previous) {
    const reuse = checkPrefixReuse(
      previous,
      items,
      columnCount,
      columnWidth,
      gap,
      measurementKey,
      isSameItem
    );
    if (reuse.reusable) {
      if (items.length === previous.itemCount && reuse.allIdentical) {
        return previous;
      }

      const columns = previous.columns.map((column) =>
        reuse.allIdentical
          ? [...column]
          : column.map((placed) => {
              const item = items[placed.index] as T;
              return Object.is(item, placed.item) ? placed : { ...placed, item };
            })
      );
      const columnHeights = [...previous.columnHeights];
      if (items.length > previous.itemCount) {
        placeRange(
          items,
          previous.itemCount,
          0,
          columns,
          columnHeights,
          columnWidth,
          gap,
          options.getItemHeight
        );
      }

      markMonotonicColumns(columns);
      const height = columnHeights.reduce((max, h) => (h > max ? h : max), 0);
      return {
        columns,
        columnHeights,
        height,
        columnCount,
        columnWidth,
        gap,
        itemCount: items.length,
        ...(measurementKey !== undefined ? { measurementKey } : {}),
      };
    }
  }

  const columns: PlacedItem<T>[][] = Array.from(
    { length: columnCount },
    () => []
  );
  const columnHeights: number[] = Array.from({ length: columnCount }, () => 0);

  placeRange(
    items,
    0,
    0,
    columns,
    columnHeights,
    columnWidth,
    gap,
    options.getItemHeight
  );

  markMonotonicColumns(columns);
  const height = columnHeights.reduce((max, h) => (h > max ? h : max), 0);
  return {
    columns,
    columnHeights,
    height,
    columnCount,
    columnWidth,
    gap,
    itemCount: items.length,
    ...(measurementKey !== undefined ? { measurementKey } : {}),
  };
};

/**
 * Incrementally appends `newItems` onto an existing `MasonryLayout` without
 * mutating `previous` or re-measuring earlier items (`O(delta)` measurements).
 */
export const appendMasonryLayout = <T>(
  previous: MasonryLayout<T>,
  newItems: readonly T[],
  getItemHeight: (item: T, columnWidth: number, index: number) => number
): MasonryLayout<T> => {
  if (newItems.length === 0) {
    return previous;
  }

  const columns = previous.columns.map((column) => [...column]);
  const columnHeights = [...previous.columnHeights];

  placeRange(
    newItems,
    0,
    previous.itemCount,
    columns,
    columnHeights,
    previous.columnWidth,
    previous.gap,
    getItemHeight
  );

  markMonotonicColumns(columns);
  const height = columnHeights.reduce((max, h) => (h > max ? h : max), 0);
  return {
    columns,
    columnHeights,
    height,
    columnCount: previous.columnCount,
    columnWidth: previous.columnWidth,
    gap: previous.gap,
    itemCount: previous.itemCount + newItems.length,
    ...(previous.measurementKey !== undefined
      ? { measurementKey: previous.measurementKey }
      : {}),
  };
};

/**
 * Returns all spans whose closed vertical interval `[top, top + height]`
 * intersects `[start, end]`.
 *
 * Uses `O(log n + k)` binary search for columns produced by
 * `computeMasonryLayout` / `appendMasonryLayout` (which are guaranteed to be
 * non-overlapping and sorted ascending), and falls back to an exact linear scan
 * for arbitrary caller-supplied span arrays that may overlap.
 */
export const visibleSlice = <T extends VerticalSpan>(
  placed: readonly T[],
  start: number,
  end: number
): T[] => {
  if (placed.length === 0 || end < start) {
    return [];
  }

  if (monotonicBottomColumns.has(placed)) {
    let low = 0;
    let high = placed.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const entry = placed[mid]!;
      if (entry.top + entry.height < start) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    const result: T[] = [];
    for (let index = low; index < placed.length; index += 1) {
      const entry = placed[index]!;
      if (entry.top > end) {
        break;
      }
      result.push(entry);
    }
    return result;
  }

  const result: T[] = [];
  for (let index = 0; index < placed.length; index += 1) {
    const entry = placed[index]!;
    if (entry.top + entry.height >= start && entry.top <= end) {
      result.push(entry);
    }
  }
  return result;
};

/**
 * Returns the visible slice for every column in a `MasonryLayout`.
 */
export const getVisibleColumns = <T>(
  layout: MasonryLayout<T>,
  start: number,
  end: number
): PlacedItem<T>[][] =>
  layout.columns.map((column) => visibleSlice(column, start, end));
