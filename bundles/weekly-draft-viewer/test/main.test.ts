import { afterEach, describe, expect, it, vi } from "vitest";
import { runEditableViewer } from "../src/editable-runtime.js";
import type * as EditableRuntime from "../src/editable-runtime.js";
import { draftViewer } from "../src/app.js";

vi.mock("../src/editable-runtime.js", async (original) => ({
  ...(await original<typeof EditableRuntime>()),
  runEditableViewer: vi.fn(),
}));
afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});
describe("Weekly startup errors", { tags: ["mock"] }, () => {
  it("runs the zero-port MCP viewer until closed", async () => {
    vi.mocked(runEditableViewer).mockResolvedValue();
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(runEditableViewer).toHaveBeenCalledWith({ viewer: draftViewer });
    });
    expect(process.exitCode).toBeUndefined();
  });
  it.each([new Error("Cannot open draft"), "opaque failure"])(
    "reports failures on stderr (%j)",
    async (failure) => {
      vi.stubGlobal("ipab", { appCid: "app" });
      vi.mocked(runEditableViewer).mockRejectedValue(failure);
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
