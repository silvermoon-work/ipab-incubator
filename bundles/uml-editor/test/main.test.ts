import { runViewer } from "@ipab/viewer-sdk";
import type * as ViewerSdk from "@ipab/viewer-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@ipab/viewer-sdk", async (original) => ({
  ...(await original<typeof ViewerSdk>()),
  runViewer: vi.fn(),
}));

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("UML Editor main runner", { tags: ["mock"] }, () => {
  it("runs the zero-port MCP viewer until closed", async () => {
    vi.mocked(runViewer).mockResolvedValue({
      status: "closed",
      bundleCid: "bafy-editor-test",
      revision: 0,
    });
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(runViewer).toHaveBeenCalledTimes(1);
    });
    expect(process.exitCode).toBeUndefined();
  });

  it.each([new Error("Cannot open UML bundle"), "opaque editor failure"])(
    "reports startup errors on stderr and sets exitCode = 1 (%j)",
    async (failure) => {
      vi.mocked(runViewer).mockRejectedValue(failure);
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await import("../src/main.js");
      await vi.waitFor(() => {
        expect(errSpy).toHaveBeenCalledTimes(1);
      });
      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        failure instanceof Error ? failure.message : "UML Editor failed",
      );
    },
  );
});
