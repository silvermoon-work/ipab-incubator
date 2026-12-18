// @vitest-environment jsdom
import { act } from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { bootViewer, type ViewerRuntime } from "@ipab/viewer-sdk/view";
import type * as ViewerView from "@ipab/viewer-sdk/view";
import type { WikiModel } from "../src/shared/model.js";
import { buildWikiModel, toLightWikiModel } from "../src/shared/wiki-index.js";
import { mountWikiViewer, startWikiViewer } from "../src/web/main.js";

vi.mock("@ipab/viewer-sdk/view", async (importOriginal) => ({
  ...(await importOriginal<typeof ViewerView>()),
  bootViewer: vi.fn(() => Promise.resolve({ dispose: vi.fn() })),
}));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("viewer browser entry", { tags: ["unit"] }, () => {
  it("requires a mount point and boots the SDK with the wiki mount function", async () => {
    await expect(startWikiViewer()).rejects.toThrow(/Missing #wiki-root/);
    const container = document.createElement("div");
    container.id = "wiki-root";
    document.body.append(container);
    const handle = await startWikiViewer();
    expect(bootViewer).toHaveBeenCalledWith({
      appInfo: { name: "ipab-wiki-viewer", version: "0.1.0" },
      container,
      mount: mountWikiViewer,
    });
    handle.dispose();
  });

  it("mounts the actual read-only component and disposes its selection host", async () => {
    const model = toLightWikiModel(
      buildWikiModel({
        contentKey: "entry",
        manifest: { title: "Entry", home: "home.md" },
        files: [{ path: "home.md", content: "# Entry", sizeBytes: 7 }],
      }),
    );
    const runtime: ViewerRuntime<WikiModel> = {
      current: {
        model,
        meta: {
          revision: 0,
          confirmedCid: "entry",
          dirty: false,
          readOnly: true,
          status: "open",
          bundle: { cid: "entry", typeCid: "type" },
          target: null,
          pendingDraft: null,
        },
      },
      hostContext: {},
      subscribe: () => () => {},
      subscribeHostContext: () => () => {},
      scheduleModelContext: () => Promise.resolve(),
      query: () => Promise.resolve({ content: [] }),
      setViewState: () => Promise.resolve(runtime.current),
      close: () => Promise.resolve(),
      sendMessage: () => Promise.resolve(),
      createEmbeddedSessionHostBridge() {
        throw new Error("Not used");
      },
    };
    const container = document.createElement("div");
    document.body.append(container);
    let dispose: (() => void) | undefined;
    await act(async () => {
      dispose = mountWikiViewer(container, runtime);
      await Promise.resolve();
    });
    expect(container.querySelector("h1")?.textContent).toBe("Entry");
    expect(document.querySelector("[data-ipab-selection-host]")).not.toBeNull();
    await act(async () => {
      dispose?.();
      await Promise.resolve();
    });
    expect(container.children).toHaveLength(0);
    expect(document.querySelector("[data-ipab-selection-host]")).toBeNull();
  });
});
