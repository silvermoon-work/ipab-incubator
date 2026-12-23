import { runEditableViewer } from "../src/editable-runtime.js";
import type * as EditableRuntime from "../src/editable-runtime.js";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/editable-runtime.js", async (original) => ({
  ...(await original<typeof EditableRuntime>()),
  runEditableViewer: vi.fn(),
}));

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("UML Viewer main runner", { tags: ["mock"] }, () => {
  it("runs the zero-port MCP viewer until closed", async () => {
    vi.mocked(runEditableViewer).mockResolvedValue(undefined);
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(runEditableViewer).toHaveBeenCalledTimes(1);
    });
    expect(process.exitCode).toBeUndefined();
  });

  it.each([new Error("Cannot open UML bundle"), "opaque viewer failure"])(
    "reports startup errors on stderr and sets exitCode = 1 (%j)",
    async (failure) => {
      vi.mocked(runEditableViewer).mockRejectedValue(failure);
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await import("../src/main.js");
      await vi.waitFor(() => {
        expect(errSpy).toHaveBeenCalledTimes(1);
      });
      expect(process.exitCode).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(
        failure instanceof Error ? failure.message : "UML Viewer failed",
      );
    },
  );
});
