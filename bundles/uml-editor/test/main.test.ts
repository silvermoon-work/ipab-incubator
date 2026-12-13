import { runEditor } from "@ipab/open-sdk/editor";
import type * as OpenSdkEditor from "@ipab/open-sdk/editor";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@ipab/open-sdk/editor", async (original) => ({
  ...(await original<typeof OpenSdkEditor>()),
  runEditor: vi.fn(),
}));

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("UML Editor main runner", { tags: ["mock"] }, () => {
  it("runs the zero-port MCP editor until closed", async () => {
    vi.mocked(runEditor).mockResolvedValue({
      status: "closed",
      bundleCid: "bafy-editor-test",
      revision: 0,
    });
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(runEditor).toHaveBeenCalledTimes(1);
    });
    expect(process.exitCode).toBeUndefined();
  });

  it.each([new Error("Cannot open UML bundle"), "opaque editor failure"])(
    "reports startup errors on stderr and sets exitCode = 1 (%j)",
    async (failure) => {
      vi.mocked(runEditor).mockRejectedValue(failure);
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
