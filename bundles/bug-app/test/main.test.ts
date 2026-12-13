import { afterEach, describe, expect, it, vi } from "vitest";

const runner = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@ipab/open-sdk/editor", async () => ({
  ...(await vi.importActual("@ipab/open-sdk/editor")),
  runEditor: runner.run,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.exitCode = 0;
});
describe("Bug App entry lifecycle", { tags: ["mock"] }, () => {
  it("runs the Open Editor and surfaces startup failure as a nonzero exit", async () => {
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
    expect(error).toHaveBeenCalledWith("Bug App failed.");
  });
});
