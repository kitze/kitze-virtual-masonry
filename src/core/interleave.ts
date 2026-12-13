export type MasonryEntry<T, S = never> =
  | {
      readonly kind: "item";
      readonly key: string;
      readonly item: T;
      /** Zero-based index of this item in the original `items` array. */
      readonly itemIndex: number;
    }
  | {
      readonly kind: "slot";
      readonly key: string;
      readonly slot: S;
      /** Zero-based emission index across all emitted slots. */
      readonly slotIndex: number;
    };

export interface InterleaveSlotContext {
  /** 1-based count of emitted content items so far. */
  readonly itemCount: number;
  /** 0-based index of the content item just emitted (in the original `items` array). */
  readonly itemIndex: number;
  /** Current number of columns in the grid. */
  readonly columnCount: number;
}

export type InjectedSlotResult<S> =
  | Exclude<S, readonly unknown[]>
  | readonly S[]
  | null
  | undefined;

export interface InterleaveSlotsOptions<T, S> {
  /** Ordered list of slots (sponsors, ads, promos, banners) to interleave. */
  slots?: readonly S[];
  /**
   * Insert a slot from `slots` after every N content items.
   * Accepts a positive integer or a function of `columnCount` (default: `4`).
   */
  every?: number | ((columnCount: number) => number);
  /**
   * Number of content items emitted before the first managed slot is inserted.
   * Defaults to `every`. Pass `0` to place the first slot before item `0`.
   */
  startAfter?: number;
  /** Current column count (passed to `every` if a function, and to `injectSlot`). Default: `1`. */
  columnCount?: number;
  /** Cycle back to the start of `slots` once exhausted (default: `false`). */
  repeat?: boolean;
  /**
   * Append any remaining unused entries from `slots` after all content items
   * (useful for short result sets so sponsors still render). Ignored when `repeat`
   * is `true`. Default: `false`.
   */
  appendRemaining?: boolean;
  /** Deduplicate content items using `getItemKey` (or reference equality if omitted). Default: `false`. */
  dedupe?: boolean;
  /** Extract a stable unique key for each content item (default: `item-${index}`). */
  getItemKey?: (item: T, index: number) => string;
  /**
   * Extract a stable unique key for each emitted slot (default: `slot-${slotIndex}`).
   * `sourceIndex` is the index inside `slots`, or `-1` when created by `injectSlot`.
   */
  getSlotKey?: (slot: S, slotIndex: number, sourceIndex: number) => string;
  /**
   * Optional callback invoked after each emitted content item to dynamically
   * inject one or more slots (e.g. periodic placeholder or promo cards).
   * Return `null` or `undefined` to skip.
   */
  injectSlot?: (context: InterleaveSlotContext) => InjectedSlotResult<S>;
}

/**
 * Interleaves content `items` with optional periodic `slots` (sponsors, ads,
 * promos) and/or dynamic `injectSlot` entries into a single deterministic
 * sequence ready for `computeMasonryLayout`.
 */
export const interleaveSlots = <T, S = never>(
  items: readonly T[],
  options: InterleaveSlotsOptions<T, S> = {}
): MasonryEntry<T, S>[] => {
  const slots = options.slots ?? [];
  const columnCount =
    typeof options.columnCount === "number" && Number.isFinite(options.columnCount)
      ? Math.max(1, Math.floor(options.columnCount))
      : 1;
  const rawEvery =
    typeof options.every === "function"
      ? options.every(columnCount)
      : (options.every ?? 4);
  const spacing = Number.isFinite(rawEvery) ? Math.floor(rawEvery) : 0;
  const startAfter =
    options.startAfter !== undefined && Number.isFinite(options.startAfter)
      ? Math.max(0, Math.floor(options.startAfter))
      : spacing;
  const repeat = options.repeat ?? false;
  const appendRemaining = options.appendRemaining ?? false;
  const dedupe = options.dedupe ?? false;
  const getItemKey =
    options.getItemKey ?? ((_item: T, index: number) => `item-${index}`);
  const getSlotKey =
    options.getSlotKey ?? ((_slot: S, slotIndex: number) => `slot-${slotIndex}`);

  const entries: MasonryEntry<T, S>[] = [];
  const seenKeys = dedupe && options.getItemKey ? new Set<string>() : null;
  const seenItems = dedupe && !options.getItemKey ? new Set<T>() : null;

  let slotCursor = 0;
  let emittedSlotCount = 0;

  const emitManagedSlot = () => {
    if (slots.length === 0) {
      return;
    }
    if (!repeat && slotCursor >= slots.length) {
      return;
    }
    const sourceIndex = repeat ? slotCursor % slots.length : slotCursor;
    const slot = slots[sourceIndex]!;
    slotCursor += 1;
    const slotIndex = emittedSlotCount;
    emittedSlotCount += 1;
    entries.push({
      kind: "slot",
      key: getSlotKey(slot, slotIndex, sourceIndex),
      slot,
      slotIndex,
    });
  };

  const emitInjectedSlot = (slot: S) => {
    const slotIndex = emittedSlotCount;
    emittedSlotCount += 1;
    entries.push({
      kind: "slot",
      key: getSlotKey(slot, slotIndex, -1),
      slot,
      slotIndex,
    });
  };

  if (startAfter === 0 && spacing >= 1 && slots.length > 0 && items.length > 0) {
    emitManagedSlot();
  }

  let emittedItemCount = 0;
  for (let rawIndex = 0; rawIndex < items.length; rawIndex += 1) {
    const item = items[rawIndex]!;
    const key = getItemKey(item, rawIndex);

    if (seenKeys) {
      if (seenKeys.has(key)) {
        continue;
      }
      seenKeys.add(key);
    } else if (seenItems) {
      if (seenItems.has(item)) {
        continue;
      }
      seenItems.add(item);
    }

    entries.push({
      kind: "item",
      key,
      item,
      itemIndex: rawIndex,
    });
    emittedItemCount += 1;

    if (
      spacing >= 1 &&
      slots.length > 0 &&
      emittedItemCount >= startAfter &&
      (emittedItemCount - startAfter) % spacing === 0
    ) {
      emitManagedSlot();
    }

    if (options.injectSlot) {
      const injected = options.injectSlot({
        itemCount: emittedItemCount,
        itemIndex: rawIndex,
        columnCount,
      });
      if (injected !== null && injected !== undefined) {
        if (Array.isArray(injected)) {
          for (const slot of injected as readonly S[]) {
            if (slot !== null && slot !== undefined) {
              emitInjectedSlot(slot);
            }
          }
        } else {
          emitInjectedSlot(injected as S);
        }
      }
    }
  }

  if (appendRemaining && !repeat) {
    while (slotCursor < slots.length) {
      emitManagedSlot();
    }
  }

  return entries;
};
