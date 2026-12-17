import {
  bootViewer,
  mountViewerSelection,
  type ViewerViewMount,
} from "@ipab/viewer-sdk/view";
import { parseMarkdownBlocks } from "./markdown-blocks.js";
import type { NoteModel } from "./model.js";

export interface MountMcpNoteViewOptions {
  readonly root?: HTMLElement;
  readonly document?: Document;
  readonly window?: Window;
  readonly pollIntervalMs?: number;
}

export const mountNoteView: ViewerViewMount<NoteModel, HTMLElement> = (
  container,
  runtime,
) => {
  const doc = container.ownerDocument;
  container.innerHTML = `<header class="header">
  <h1>Open Note</h1>
  <div class="meta">
    <span class="badge" id="revision"></span>
    <span class="badge" id="dirty-badge"></span>
    <span class="badge">Read-only view</span>
    <span class="badge cid-meta" id="confirmed-cid"></span>
  </div>
</header>
<article class="panel" id="note"></article>
<p class="status" id="status" role="status"></p>`;

  const revision = container.querySelector<HTMLElement>("#revision")!;
  const dirty = container.querySelector<HTMLElement>("#dirty-badge")!;
  const confirmedCid = container.querySelector<HTMLElement>("#confirmed-cid")!;
  const note = container.querySelector<HTMLElement>("#note")!;
  const status = container.querySelector<HTMLElement>("#status")!;

  function annotate(
    element: HTMLElement,
    locator: string,
    label: string,
    kind: string,
    excerpt: string,
  ): void {
    element.dataset["ipabTarget"] = locator;
    element.dataset["ipabLabel"] = label;
    element.dataset["ipabKind"] = kind;
    element.dataset["ipabExcerpt"] = excerpt;
  }

  function render(): void {
    const { model, meta } = runtime.current;
    revision.textContent = `rev ${String(meta.revision)}`;
    dirty.textContent = meta.dirty ? "dirty" : "clean";
    confirmedCid.textContent = `confirmed: ${meta.confirmedCid}`;
    for (const [element, locator, label] of [
      [revision, "meta.revision", "Revision"],
      [dirty, "meta.dirty", "Unsaved changes"],
      [confirmedCid, "meta.confirmedCid", "Confirmed CID"],
    ] as const) {
      annotate(element, locator, label, "metadata", element.textContent);
    }
    note.replaceChildren();
    for (const block of parseMarkdownBlocks(model)) {
      const element = doc.createElement(
        block.kind === "title" ? "h2" : block.kind === "heading" ? "h3" : "pre",
      );
      element.className = "note-block";
      element.textContent = block.kind === "title" ? block.label : block.raw;
      annotate(element, block.id, block.label, block.kind, block.excerpt);
      note.appendChild(element);
    }
    status.textContent =
      meta.status === "open"
        ? "Agent edits sync automatically. Select content to cite it."
        : "Session ended. Showing a read-only snapshot.";
  }

  render();
  const unsubscribe = runtime.subscribe(() => {
    render();
    selection.syncDom();
  });
  // Keep highlights below the sticky header, and the citation dock above it.
  const selection = mountViewerSelection(runtime, {
    strategy: { type: "dom", root: container },
    document: doc,
    window: doc.defaultView!,
    zIndex: { overlay: 10, dock: 30 },
  });
  return () => {
    unsubscribe();
    selection.dispose();
  };
};

export async function mountMcpNoteView(
  options: MountMcpNoteViewOptions = {},
): Promise<{ dispose(): void }> {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const root = options.root ?? doc.getElementById("open-note-root") ?? doc.body;
  return bootViewer<NoteModel, HTMLElement>({
    appInfo: { name: "ipab-open-note", version: "0.0.0" },
    container: root,
    window: win,
    document: doc,
    ...(options.pollIntervalMs !== undefined
      ? { fallbackPollIntervalMs: options.pollIntervalMs }
      : {}),
    mount: mountNoteView,
  });
}

if (
  typeof document !== "undefined" &&
  typeof window !== "undefined" &&
  document.getElementById("open-note-root")
) {
  void mountMcpNoteView().catch((error: unknown) => {
    const root = document.getElementById("open-note-root")!;
    root.textContent =
      error instanceof Error ? error.message : "Failed to mount Open Note";
    root.setAttribute("role", "alert");
  });
}
