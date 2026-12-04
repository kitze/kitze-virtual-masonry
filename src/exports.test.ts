import { describe, expect, it } from "vitest";

import * as core from "./core";
import * as root from "./index";
import * as react from "./react";

describe("package subpath exports", () => {
  it("exposes all core exports from ./core and root", () => {
    expect(typeof core.computeMasonryLayout).toBe("function");
    expect(typeof core.appendMasonryLayout).toBe("function");
    expect(typeof core.visibleSlice).toBe("function");
    expect(typeof core.getVisibleColumns).toBe("function");
    expect(typeof core.computeColumnCount).toBe("function");
    expect(typeof core.computeColumnWidth).toBe("function");
    expect(typeof core.computeColumnMetrics).toBe("function");
    expect(typeof core.clampAspectRatio).toBe("function");
    expect(typeof core.heightFromAspectRatio).toBe("function");
    expect(typeof core.interleaveSlots).toBe("function");

    expect(root.computeMasonryLayout).toBe(core.computeMasonryLayout);
    expect(root.visibleSlice).toBe(core.visibleSlice);
    expect(root.interleaveSlots).toBe(core.interleaveSlots);
  });

  it("exposes all React exports from ./react and root", () => {
    expect(typeof react.useWindowRange).toBe("function");
    expect(typeof react.VirtualMasonry).toBe("function");
    expect(typeof react.useGridKeys).toBe("function");
    expect(typeof react.findNextGridCell).toBe("function");
    expect(typeof react.isEditableTarget).toBe("function");

    expect(root.useWindowRange).toBe(react.useWindowRange);
    expect(root.VirtualMasonry).toBe(react.VirtualMasonry);
    expect(root.useGridKeys).toBe(react.useGridKeys);
  });
});
