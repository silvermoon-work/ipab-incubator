import { afterEach, describe, expect, it, vi } from "vitest";
import { runEditor } from "@ipab/open-sdk/editor";
import type * as OpenSdkEditor from "@ipab/open-sdk/editor";

vi.mock("@ipab/open-sdk/editor", async (original) => ({
  ...(await original<typeof OpenSdkEditor>()),
  runEditor: vi.fn(),
}));
afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});
describe("Weekly startup errors", { tags: ["mock"] }, () => {
  it("runs the zero-port MCP editor until closed", async () => {
    vi.mocked(runEditor).mockResolvedValue({
      status: "closed",
      bundleCid: "bafy-test",
      revision: 0,
    });
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(runEditor).toHaveBeenCalled();
    });
    expect(process.exitCode).toBeUndefined();
  });
  it.each([new Error("Cannot open draft"), "opaque failure"])(
    "reports failures on stderr (%j)",
    async (failure) => {
      vi.stubGlobal("ipab", { appCid: "app" });
      vi.mocked(runEditor).mockRejectedValue(failure);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      await import("../src/main.js");
      await vi.waitFor(() => {
        expect(error).toHaveBeenCalled();
      });
      expect(process.exitCode).toBe(1);
      expect(error).toHaveBeenCalledWith(
        failure instanceof Error
          ? failure.message
          : "Weekly Draft Editor failed",
      );
    },
  );
});
