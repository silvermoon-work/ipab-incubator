import { afterEach, describe, expect, it, vi } from "vitest";
import { runMcpApp } from "@ipab/open-sdk/mcp-apps";
import type * as OpenSdk from "@ipab/open-sdk/mcp-apps";

vi.mock("@ipab/open-sdk/mcp-apps", async (original) => ({
  ...(await original<typeof OpenSdk>()),
  runMcpApp: vi.fn(),
}));
afterEach(() => {
  process.exitCode = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});
describe("Weekly startup errors", { tags: ["mock"] }, () => {
  it("waits for the zero-port MCP app to close", async () => {
    const closed = Promise.resolve({ status: "cancelled" as const });
    vi.mocked(runMcpApp).mockResolvedValue({ closed } as Awaited<
      ReturnType<typeof runMcpApp>
    >);
    await import("../src/main.js");
    await vi.waitFor(() => {
      expect(runMcpApp).toHaveBeenCalled();
    });
    expect(process.exitCode).toBeUndefined();
  });
  it.each([new Error("Cannot open draft"), "opaque failure"])(
    "reports failures on stderr (%j)",
    async (failure) => {
      vi.stubGlobal("ipab", { appCid: "app" });
      vi.mocked(runMcpApp).mockRejectedValue(failure);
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
