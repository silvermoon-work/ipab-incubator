import { afterEach, describe, expect, it, vi } from "vitest";

const runner = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@ipab/viewer-sdk", async () => ({
  ...(await vi.importActual("@ipab/viewer-sdk")),
  runViewer: runner.run,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.exitCode = 0;
});
describe("Bug Viewer entry lifecycle", { tags: ["mock"] }, () => {
  it("runs the Viewer and surfaces startup failure as a nonzero exit", async () => {
    vi.stubGlobal("ipab", {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const failure of [undefined, new Error("Startup failed"), "failed"]) {
      vi.resetModules();
      if (failure === undefined)
        runner.run.mockResolvedValue({
          status: "closed",
          bundleCid: "bafy-test",
          revision: 0,
        });
      else runner.run.mockRejectedValue(failure);
      await import("../src/main.js");
      await vi.waitFor(() => {
        if (failure === undefined) expect(runner.run).toHaveBeenCalled();
        else expect(process.exitCode).toBe(1);
      });
      process.exitCode = 0;
    }
    expect(error).toHaveBeenCalledWith("Startup failed");
    expect(error).toHaveBeenCalledWith("Bug Viewer failed.");
  });
});
