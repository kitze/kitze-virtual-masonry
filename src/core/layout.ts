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
   * Optional prior layout for O(delta) incremental appends.
   * Reused automatically when `columnCount`, `columnWidth`, and `gap` match and
   * the prefix of `items` matches `previous` according to `isSameItem`.
   */
  previous?: MasonryLayout<T>;
  /**
   * Equality check used with `previous` to verify that the existing prefix has
   * not changed (default: `Object.is`).
   */
  isSameItem?: (previousItem: T, nextItem: T) => boolean;
}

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

const canReusePrefix = <T>(
  previous: MasonryLayout<T>,
  items: readonly T[],
  columnCount: number,
  columnWidth: number,
  gap: number,
  isSameItem: (a: T, b: T) => boolean
): boolean => {
  if (
    previous.columnCount !== columnCount ||
    previous.columnWidth !== columnWidth ||
    previous.gap !== gap ||
    items.length < previous.itemCount
  ) {
    return false;
  }

  for (const column of previous.columns) {
    for (const placed of column) {
      const candidate = items[placed.index];
      if (candidate === undefined || !isSameItem(placed.item, candidate)) {
        return false;
      }
    }
  }

  return true;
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

  const previous = options.previous;
  if (
    previous &&
    canReusePrefix(previous, items, columnCount, columnWidth, gap, isSameItem)
  ) {
    if (items.length === previous.itemCount) {
      return previous;
    }

    const columns = previous.columns.map((column) => [...column]);
    const columnHeights = [...previous.columnHeights];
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

    const height = columnHeights.reduce((max, h) => (h > max ? h : max), 0);
    return {
      columns,
      columnHeights,
      height,
      columnCount,
      columnWidth,
      gap,
      itemCount: items.length,
    };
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

  const height = columnHeights.reduce((max, h) => (h > max ? h : max), 0);
  return {
    columns,
    columnHeights,
    height,
    columnCount,
    columnWidth,
    gap,
    itemCount: items.length,
  };
};

/**
 * Incrementally appends `newItems` onto an existing `MasonryLayout` without
 * mutating `previous` or recomputing earlier items.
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

  const height = columnHeights.reduce((max, h) => (h > max ? h : max), 0);
  return {
    columns,
    columnHeights,
    height,
    columnCount: previous.columnCount,
    columnWidth: previous.columnWidth,
    gap: previous.gap,
    itemCount: previous.itemCount + newItems.length,
  };
};

/**
 * Returns all placed items in a single sorted column whose closed vertical
 * interval `[top, top + height]` intersects `[start, end]`.
 *
 * Uses `O(log n)` binary search to locate the first intersecting item, then
 * scans only the visible window `O(k)`.
 */
export const visibleSlice = <T extends VerticalSpan>(
  placed: readonly T[],
  start: number,
  end: number
): T[] => {
  if (placed.length === 0 || end < start) {
    return [];
  }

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
