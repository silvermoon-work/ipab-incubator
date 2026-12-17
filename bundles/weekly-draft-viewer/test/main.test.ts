import { afterEach, describe, expect, it, vi } from "vitest";
import { runViewer } from "@ipab/viewer-sdk";
import type * as ViewerSdk from "@ipab/viewer-sdk";
import { draftViewer } from "../src/app.js";

vi.mock("@ipab/viewer-sdk", async (original) => ({
  ...(await original<typeof ViewerSdk>()),
  runViewer: vi.fn(),
}));
afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});
describe("Weekly startup errors", { tags: ["mock"] }, () => {
  it("runs the zero-port MCP viewer until closed", async () => {
    vi.mocked(runViewer).mockResolvedValue({
      status: "closed",
      bundleCid: "bafy-test",
      revision: 0,
    });
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(runViewer).toHaveBeenCalledWith({ viewer: draftViewer });
    });
    expect(process.exitCode).toBeUndefined();
  });
  it.each([new Error("Cannot open draft"), "opaque failure"])(
    "reports failures on stderr (%j)",
    async (failure) => {
      vi.stubGlobal("ipab", { appCid: "app" });
      vi.mocked(runViewer).mockRejectedValue(failure);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await import("../src/main.js");
      await vi.waitFor(() => {
        expect(error).toHaveBeenCalled();
      });
      expect(process.exitCode).toBe(1);
      expect(error).toHaveBeenCalledWith(
        failure instanceof Error
          ? failure.message
          : "Weekly Draft Viewer failed",
      );
    },
  );
});
