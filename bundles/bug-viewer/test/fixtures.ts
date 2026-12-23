import { readFile } from "node:fs/promises";
import { encodeSchema } from "@ipab/bundle";
import { type ViewerBundleReader } from "@ipab/viewer-sdk";
import definition from "../schemas/bug.json" with { type: "json" };
import { bugViewer } from "../src/app.js";
import {
  createEditableViewerSession,
  type EditableFilePatch,
  type EditableViewerStorage,
} from "../src/editable-runtime.js";
import { parseBug } from "../src/model.js";

export async function example() {
  return parseBug(
    JSON.parse(
      await readFile(new URL("../content/bug.json", import.meta.url), "utf8"),
    ) as unknown,
  );
}

export async function fixture(extra: Record<string, Uint8Array> = {}) {
  const bug = await example();
  const typeCid = (await encodeSchema(definition)).cid.toString();
  const files: Record<string, Uint8Array> = {
    "bug.json": new TextEncoder().encode(JSON.stringify(bug)),
    "companion.txt": new TextEncoder().encode("Preserve me"),
    ...extra,
  };
  const paths: string[] = [];
  const bundle: ViewerBundleReader = {
    cid: typeCid,
    typeCid,
    type: definition,
    manifest: {
      title: "Bug",
      description: "",
      entry: "bug.json",
      type: "bug-type.json",
    },
    files: Object.keys(files),
    readFile(path, { signal } = {}) {
      signal?.throwIfAborted();
      paths.push(path);
      if (!files[path])
        return Promise.reject(new Error(`Missing file: ${path}`));
      return Promise.resolve(
        new ReadableStream({
          start(controller) {
            controller.enqueue(files[path]!);
            controller.close();
          },
        }),
      );
    },
  };
  return { bug, bundle, files, paths };
}

export async function sessionFixture() {
  const original = await fixture();
  const snapshots = new Map([[original.bundle.cid, original.files]]);
  const patches: EditableFilePatch[] = [];
  const storage: EditableViewerStorage = {
    async open(cid) {
      const files = snapshots.get(cid);
      if (!files) throw new Error("Missing test snapshot");
      return { ...(await fixture(files)).bundle, cid };
    },
    async save({ baseBundle, files }) {
      patches.push({ ...files });
      const cid = (
        await encodeSchema({
          contentType: "application/json",
          schema: { const: patches.length },
        })
      ).cid.toString();
      const next: Record<string, Uint8Array> = {
        ...snapshots.get(baseBundle.cid),
      };
      for (const [path, bytes] of Object.entries(files)) {
        if (bytes === null) {
          delete next[path];
        } else {
          next[path] = bytes;
        }
      }
      snapshots.set(cid, next);
      return cid;
    },
  };
  const session = await createEditableViewerSession({
    viewer: bugViewer,
    bundleCid: original.bundle.cid,
    storage,
  });
  return { session, patches, snapshots, original };
}
