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

  it("preserves reference identity and directives across built dist entry points", async () => {
    const fs = (await import(/* @vite-ignore */ "node:" + "fs")) as {
      existsSync: (p: URL) => boolean;
      readFileSync: (p: URL, enc: string) => string;
    };

    const distRootUrl = new URL("../dist/index.js", import.meta.url);
    const distCoreUrl = new URL("../dist/core/index.js", import.meta.url);
    const distReactUrl = new URL("../dist/react/index.js", import.meta.url);

    if (
      !fs.existsSync(distRootUrl) ||
      !fs.existsSync(distCoreUrl) ||
      !fs.existsSync(distReactUrl)
    ) {
      return;
    }

    const [distRoot, distCore, distReact] = await Promise.all([
      import(/* @vite-ignore */ distRootUrl.href),
      import(/* @vite-ignore */ distCoreUrl.href),
      import(/* @vite-ignore */ distReactUrl.href),
    ]);

    expect(distRoot.computeMasonryLayout).toBe(distCore.computeMasonryLayout);
    expect(distRoot.visibleSlice).toBe(distCore.visibleSlice);
    expect(distRoot.interleaveSlots).toBe(distCore.interleaveSlots);
    expect(distRoot.VirtualMasonry).toBe(distReact.VirtualMasonry);
    expect(distRoot.useWindowRange).toBe(distReact.useWindowRange);
    expect(distRoot.useGridKeys).toBe(distReact.useGridKeys);

    const rootSource = fs.readFileSync(distRootUrl, "utf8");
    const coreSource = fs.readFileSync(distCoreUrl, "utf8");
    const reactSource = fs.readFileSync(distReactUrl, "utf8");

    expect(rootSource.startsWith('"use client";')).toBe(true);
    expect(reactSource.startsWith('"use client";')).toBe(true);
    expect(coreSource.includes("use client")).toBe(false);
    expect(coreSource.includes("react")).toBe(false);
  });
});
