import {
  bootViewer,
  mountViewerSelection,
  type CallToolResult,
  type ViewerRuntime,
} from "@ipab/viewer-sdk/view";
import { z } from "zod";
import { CHUNK_SIZE, MEDIA_LIMIT, decodeBase64, parseBug } from "./model.js";
import type { BugModel, Media, Section } from "./model.js";
import "./style.css";

function assertToolOk(result: CallToolResult): CallToolResult {
  if (!result.isError) return result;
  const text = result.content
    .flatMap((block) =>
      block.type === "text" && block.text.trim() ? [block.text.trim()] : [],
    )
    .join(" ");
  throw new Error(text || "Media could not be loaded.");
}

export function mountBug(
  container: HTMLElement,
  runtime: ViewerRuntime<BugModel>,
): () => void {
  const doc = container.ownerDocument;
  const status = container.querySelector<HTMLElement>("#status")!;
  const report = container.querySelector<HTMLElement>("#report")!;
  let stopped = false;
  let generation = 0;
  let renderedRevision: number | undefined;
  let renderedCid: string | undefined;
  const urls = new Set<string>();

  const message = (text: string, error = false) => {
    status.textContent = text;
    status.dataset.error = String(error);
  };
  const annotate = (
    element: HTMLElement,
    locator: string,
    label: string,
    kind: string,
    excerpt: string,
  ) => {
    element.dataset.ipabTarget = locator;
    element.dataset.ipabLabel = label;
    element.dataset.ipabKind = kind;
    element.dataset.ipabExcerpt = excerpt;
    element.tabIndex = 0;
    return element;
  };
  const releaseMedia = () => {
    generation++;
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  };

  async function preview(media: Media, target: HTMLElement, epoch: number) {
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let offset = 0;
    let total: number;
    const obsolete = () => epoch !== generation || stopped;
    do {
      if (obsolete()) return;
      const response = assertToolOk(
        await runtime.query("read_media", { path: media.path, offset }),
      );
      if (obsolete()) return;
      const next = z
        .object({
          data: z.string(),
          size: z.number().int().positive().max(MEDIA_LIMIT),
        })
        .parse(response.structuredContent);
      const bytes = new Uint8Array(decodeBase64(next.data));
      total = next.size;
      if (
        !bytes.length ||
        bytes.length > CHUNK_SIZE ||
        offset + bytes.length > total ||
        (offset + bytes.length < total && bytes.length !== CHUNK_SIZE)
      ) {
        throw new Error("Invalid media chunk response.");
      }
      chunks.push(bytes);
      offset += bytes.length;
    } while (offset < total);
    const url = URL.createObjectURL(
      new Blob(chunks, { type: media.contentType }),
    );
    urls.add(url);
    const element = (() => {
      if (media.contentType.startsWith("image/")) {
        const image = doc.createElement("img");
        image.alt = media.alt;
        return image;
      }
      const video = doc.createElement("video");
      video.controls = true;
      video.preload = "metadata";
      video.setAttribute("aria-label", media.alt);
      return video;
    })();
    element.src = url;
    element.addEventListener("error", () => {
      if (obsolete()) return;
      target.textContent =
        "The browser cannot decode this media. Check the file format and codec.";
      URL.revokeObjectURL(url);
      urls.delete(url);
    });
    target.replaceChildren(element);
  }

  function renderSection(
    section: Section,
    locator: string,
    label: string,
    target: HTMLElement,
  ) {
    const text = doc.createElement("p");
    text.textContent = section.text;
    target.append(annotate(text, locator, label, "section", section.text));
    section.media.forEach((media, index) => {
      const figure = annotate(
        doc.createElement("figure"),
        `${locator}.media.${index}`,
        media.alt,
        media.contentType.startsWith("image/") ? "image" : "video",
        media.caption || media.alt,
      );
      const display = doc.createElement("div");
      display.className = "media";
      const load = doc.createElement("button");
      load.type = "button";
      load.textContent = media.contentType.startsWith("image/")
        ? "Load image"
        : "Load video";
      load.addEventListener("click", () => {
        load.disabled = true;
        const epoch = generation;
        void preview(media, display, epoch).catch((error: unknown) => {
          if (epoch !== generation || stopped) return;
          display.replaceChildren(load);
          load.disabled = false;
          message(
            error instanceof Error
              ? error.message
              : "Media could not be loaded.",
            true,
          );
        });
      });
      display.append(load);
      const caption = doc.createElement("figcaption");
      caption.textContent = media.caption
        ? `${media.alt} — ${media.caption}`
        : media.alt;
      figure.append(display, caption);
      target.append(figure);
    });
  }

  function render() {
    const { model, meta } = runtime.current;
    container.querySelector("#revision")!.textContent =
      `Revision ${meta.revision} · dirty: ${meta.dirty}`;
    container.querySelector("#bundle-cid")!.textContent = meta.confirmedCid;
    message(
      meta.status === "open"
        ? "Read-only view. Ask an Agent to edit or save this report."
        : `Session ${meta.status}.`,
    );
    // Citation-only directives must not interrupt media playback.
    if (renderedRevision === meta.revision && renderedCid === meta.bundle.cid)
      return;
    const bug = parseBug(model.bug);
    releaseMedia();
    report.replaceChildren();
    const title = doc.createElement("h1");
    title.textContent = bug.title;
    report.append(annotate(title, "bug.title", "Title", "text", bug.title));
    const metadata = doc.createElement("dl");
    metadata.className = "identity";
    for (const [key, label, value] of [
      ["product", "Product", bug.product?.name ?? "Not specified"],
      [
        "product.version",
        "Product version",
        bug.product?.version ?? "Not specified",
      ],
      ["priority", "Priority", bug.priority ?? "Not triaged"],
      ["severity", "Severity", bug.severity ?? "Not assessed"],
      ["environment", "Environment", bug.environment || "Not specified"],
    ] as const) {
      const group = doc.createElement("div");
      const term = doc.createElement("dt");
      term.textContent = label;
      const description = doc.createElement("dd");
      description.textContent = value;
      group.append(term, description);
      metadata.append(annotate(group, `bug.${key}`, label, "metadata", value));
    }
    report.append(metadata);
    const repro = annotate(
      doc.createElement("section"),
      "bug.reproSteps",
      "Reproduction steps",
      "section",
      bug.reproSteps
        .map((step, index) => `${index + 1}. ${step.text}`)
        .join("\n"),
    );
    repro.className = "repro";
    const heading = doc.createElement("h2");
    heading.textContent = "Reproduce the failure";
    const steps = doc.createElement("ol");
    steps.id = "steps";
    bug.reproSteps.forEach((step, index) => {
      const item = doc.createElement("li");
      renderSection(
        step,
        `bug.reproSteps.${index}`,
        `Reproduction step ${index + 1}`,
        item,
      );
      steps.append(item);
    });
    repro.append(heading, steps);
    report.append(repro);
    const comparison = doc.createElement("div");
    comparison.className = "comparison";
    for (const key of ["expected", "actual"] as const) {
      const section = doc.createElement("section");
      section.className = key;
      section.id = key;
      const label = key === "expected" ? "Expected result" : "Actual result";
      const heading = doc.createElement("h2");
      heading.textContent = label;
      section.append(heading);
      renderSection(bug[key], `bug.${key}`, label, section);
      comparison.append(section);
    }
    report.append(comparison);
    renderedRevision = meta.revision;
    renderedCid = meta.bundle.cid;
  }

  render();
  const unsubscribe = runtime.subscribe(() => {
    render();
    selection.syncDom();
  });
  const selection = mountViewerSelection(runtime, {
    strategy: {
      type: "dom",
      root: report,
      isTargetValid: (locator) =>
        Array.from(report.querySelectorAll("[data-ipab-target]")).some(
          (node) => node.getAttribute("data-ipab-target") === locator,
        ),
    },
    document: doc,
    ...(doc.defaultView ? { window: doc.defaultView } : {}),
    zIndex: { overlay: 20, dock: 30 },
  });
  return () => {
    stopped = true;
    unsubscribe();
    selection.dispose();
    releaseMedia();
    report.replaceChildren();
  };
}

export async function startBugViewer(
  doc: Document = document,
): Promise<{ dispose(): void }> {
  const container = doc.getElementById("app");
  if (!container) throw new Error("Missing Bug Viewer root element: #app");
  return bootViewer<BugModel, HTMLElement>({
    appInfo: { name: "ipab-bug-viewer", version: "1.0.0" },
    container,
    mount: mountBug,
  });
}

if (typeof document !== "undefined") {
  void startBugViewer(document).catch((error: unknown) => {
    const status = document.querySelector<HTMLElement>("#status");
    if (status) {
      status.textContent =
        error instanceof Error
          ? error.message
          : "Could not connect to Bug Viewer.";
      status.dataset.error = "true";
    }
  });
}
