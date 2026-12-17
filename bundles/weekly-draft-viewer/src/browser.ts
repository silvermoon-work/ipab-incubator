import {
  bootViewer,
  mountViewerSelection,
  type ViewerRuntime,
  type ViewerSessionState,
} from "@ipab/viewer-sdk/view";
import type { Draft } from "./model.js";

export function mountWeeklyViewer(
  container: HTMLElement,
  runtime: ViewerRuntime<Draft>,
): () => void {
  const doc = container.ownerDocument;
  const element = (id: string): HTMLElement => {
    const found = container.querySelector<HTMLElement>(`#${id}`);
    if (!found) throw new Error(`Missing viewer element: ${id}`);
    return found;
  };
  const annotate = (
    node: HTMLElement,
    locator: string,
    label: string,
    kind: string,
  ) => {
    node.dataset.ipabTarget = locator;
    node.dataset.ipabLabel = label;
    node.dataset.ipabKind = kind;
    node.dataset.ipabExcerpt = node.textContent;
  };
  const showText = (
    id: string,
    text: string,
    label: string,
    kind = "metadata",
  ) => {
    const node = element(id);
    node.textContent = text;
    annotate(node, `draft.${id}`, label, kind);
  };
  const render = ({ model: draft, meta }: ViewerSessionState<Draft>) => {
    showText(
      "title",
      draft.title || "Untitled draft",
      "Article title",
      "title",
    );
    showText(
      "session-meta",
      `Revision ${meta.revision} · dirty: ${meta.dirty}`,
      "Session state",
    );
    showText("bundle-cid", meta.confirmedCid, "Confirmed Bundle");
    showText("link", draft.externalLink ?? "No source link.", "Source link");
    showText(
      "status",
      meta.status === "open"
        ? "Read-only view. Ask an Agent to edit or save this draft."
        : `Session ${meta.status}. Nothing here submits to Weekly.`,
      "Session status",
    );

    const body = element("body");
    body.replaceChildren();
    for (const [index, text] of draft.body.split(/\n\s*\n/).entries()) {
      if (!text) continue;
      const paragraph = doc.createElement("p");
      paragraph.textContent = text;
      annotate(
        paragraph,
        `draft.body.${index + 1}`,
        `Body paragraph ${index + 1}`,
        "paragraph",
      );
      body.append(paragraph);
    }
    if (!body.childElementCount) body.textContent = "No article body.";
    annotate(body, "draft.body", "Article body", "section");

    const authors = element("authors");
    authors.replaceChildren();
    for (const [index, name] of (draft.authors ?? []).entries()) {
      const author = doc.createElement("li");
      author.textContent = name;
      annotate(
        author,
        `draft.authors.${index + 1}`,
        `Author ${index + 1}`,
        "author",
      );
      authors.append(author);
    }
    if (!authors.childElementCount) {
      authors.textContent =
        draft.authors === undefined
          ? "Unspecified / preserve existing authors."
          : "Authors explicitly cleared.";
    }
    annotate(authors, "draft.authors", "Attribution", "section");

    const attachments = element("attachments");
    attachments.replaceChildren();
    for (const file of draft.attachments ?? []) {
      const item = doc.createElement("li");
      item.textContent = `${file.path} (${file.mediaType})${file.alt ? `: ${file.alt}` : ""}`;
      annotate(
        item,
        `draft.attachments.${encodeURIComponent(file.id)}`,
        file.alt || file.path,
        "attachment",
      );
      attachments.append(item);
    }
    if (!attachments.childElementCount)
      attachments.textContent = "No attachments.";
    annotate(attachments, "draft.attachments", "Attached files", "section");
  };

  render(runtime.current);
  // Render before the selection subscription processes Agent citation directives.
  const unsubscribe = runtime.subscribe((state) => {
    render(state);
    selection.syncDom();
  });
  const selection = mountViewerSelection(runtime, {
    strategy: {
      type: "dom",
      root: container,
      isTargetValid: (locator) =>
        Array.from(container.querySelectorAll("[data-ipab-target]")).some(
          (node) => node.getAttribute("data-ipab-target") === locator,
        ),
    },
    document: doc,
    ...(doc.defaultView ? { window: doc.defaultView } : {}),
    zIndex: { overlay: 20, dock: 30 },
  });

  return () => {
    unsubscribe();
    selection.dispose();
  };
}

export async function startWeeklyViewer(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("app");
  if (!container) throw new Error("Missing viewer root element: #app");
  return bootViewer<Draft, HTMLElement>({
    appInfo: { name: "ipab-weekly-draft-viewer", version: "1.0.0" },
    container,
    mount: mountWeeklyViewer,
  });
}

if (typeof document !== "undefined") {
  void startWeeklyViewer(document).catch((error: unknown) => {
    const status = document.getElementById("status");
    if (status) {
      status.textContent =
        error instanceof Error ? error.message : String(error);
      status.classList.add("error");
    }
  });
}
