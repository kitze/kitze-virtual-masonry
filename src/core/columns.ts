export const DEFAULT_GAP = 8;
export const DEFAULT_MIN_COLUMN_WIDTH = 200;
export const DEFAULT_MIN_ASPECT_RATIO = 0.7;
export const DEFAULT_MAX_ASPECT_RATIO = 1.8;

export interface ColumnCountOptions {
  /** Minimum width of each column in px (default: `200`). */
  minColumnWidth?: number;
  /** Gap between columns in px (default: `8`). */
  gap?: number;
  /** Fixed column count override. When provided, ignores `minColumnWidth`. */
  columns?: number;
  /** Minimum responsive column count (default: `1`). */
  minColumns?: number;
  /** Maximum responsive column count (default: `Infinity`). */
  maxColumns?: number;
}

export interface ColumnMetricsOptions extends ColumnCountOptions {
  /** Available container width in px. */
  containerWidth: number;
}

export interface ColumnMetrics {
  readonly columnCount: number;
  readonly columnWidth: number;
  readonly gap: number;
}

export interface AspectRatioOptions {
  /** Minimum allowed `width / height` ratio (default: `0.7`). */
  min?: number;
  /** Maximum allowed `width / height` ratio (default: `1.8`). */
  max?: number;
  /** Fallback ratio used when `width` or `height` is invalid or non-positive (default: `1`). */
  fallback?: number;
}

const sanitizeNonNegative = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : fallback;

/**
 * Computes the number of columns that fit inside `containerWidth` while keeping
 * each column at least `minColumnWidth` wide (accounting for `gap`).
 */
export const computeColumnCount = (
  containerWidth: number,
  options: ColumnCountOptions = {}
): number => {
  if (options.columns !== undefined) {
    return Number.isFinite(options.columns)
      ? Math.max(1, Math.floor(options.columns))
      : 1;
  }

  const gap = sanitizeNonNegative(options.gap, DEFAULT_GAP);
  const minColumnWidth = Math.max(
    1,
    typeof options.minColumnWidth === "number" && Number.isFinite(options.minColumnWidth)
      ? options.minColumnWidth
      : DEFAULT_MIN_COLUMN_WIDTH
  );
  const minColumns = Math.max(
    1,
    typeof options.minColumns === "number" && Number.isFinite(options.minColumns)
      ? Math.floor(options.minColumns)
      : 1
  );
  const maxColumns =
    typeof options.maxColumns === "number" && Number.isFinite(options.maxColumns)
      ? Math.max(minColumns, Math.floor(options.maxColumns))
      : Number.POSITIVE_INFINITY;

  const safeWidth = sanitizeNonNegative(containerWidth, 0);
  const fitting = Math.floor((safeWidth + gap) / (minColumnWidth + gap));

  return Math.min(maxColumns, Math.max(minColumns, fitting));
};

/**
 * Computes the exact pixel width of each column for a given `containerWidth`,
 * `columnCount`, and inter-column `gap`.
 */
export const computeColumnWidth = (
  containerWidth: number,
  columnCount: number,
  gap: number = DEFAULT_GAP
): number => {
  const safeCount = Number.isFinite(columnCount)
    ? Math.max(1, Math.floor(columnCount))
    : 1;
  const safeGap = sanitizeNonNegative(gap, DEFAULT_GAP);
  const safeWidth = sanitizeNonNegative(containerWidth, 0);
  return Math.max(0, (safeWidth - (safeCount - 1) * safeGap) / safeCount);
};

/**
 * Computes both `columnCount` and `columnWidth` in one call.
 */
export const computeColumnMetrics = (
  options: ColumnMetricsOptions
): ColumnMetrics => {
  const gap = sanitizeNonNegative(options.gap, DEFAULT_GAP);
  const columnCount = computeColumnCount(options.containerWidth, options);
  const columnWidth = computeColumnWidth(options.containerWidth, columnCount, gap);
  return { columnCount, columnWidth, gap };
};

/**
 * Clamps a source `width / height` aspect ratio into `[min, max]` so extreme
 * panoramas or tall strips cannot create oversized or unreadable masonry tiles.
 */
export const clampAspectRatio = (
  width: number,
  height: number,
  options: AspectRatioOptions = {}
): number => {
  const rawMin =
    typeof options.min === "number" && Number.isFinite(options.min) && options.min > 0
      ? options.min
      : DEFAULT_MIN_ASPECT_RATIO;
  const rawMax =
    typeof options.max === "number" && Number.isFinite(options.max) && options.max > 0
      ? options.max
      : DEFAULT_MAX_ASPECT_RATIO;
  const lo = Math.min(rawMin, rawMax);
  const hi = Math.max(rawMin, rawMax);
  const fallback =
    typeof options.fallback === "number" && Number.isFinite(options.fallback) && options.fallback > 0
      ? options.fallback
      : 1;

  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return Math.min(hi, Math.max(lo, fallback));
  }

  return Math.min(hi, Math.max(lo, width / height));
};

/**
 * Converts a column width and `width / height` aspect ratio into a tile height,
 * optionally adding fixed chrome/caption height.
 */
export const heightFromAspectRatio = (
  columnWidth: number,
  aspectRatio: number,
  extraHeight = 0
): number => {
  const safeWidth = sanitizeNonNegative(columnWidth, 0);
  const safeRatio =
    Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const safeExtra = Number.isFinite(extraHeight) ? extraHeight : 0;
  return Math.max(0, safeWidth / safeRatio + safeExtra);
};
