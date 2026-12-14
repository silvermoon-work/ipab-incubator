import { createHash } from "node:crypto";
import {
  defineEditor,
  readOpenFile,
  type BundleCodec,
  type CallToolResult,
} from "@ipab/open-sdk/editor";
import { z } from "zod";
import type from "../schemas/bug.json" with { type: "json" };
import {
  CHUNK_SIZE,
  ENTRY_LIMIT,
  MEDIA_LIMIT,
  assertCurrent,
  base64ByteLength,
  bugModel,
  bugSchema,
  mediaSchema,
  parseBug,
  referencedMedia,
  sections,
  updateSchema,
  type BugModel,
} from "./model.js";

export { supportedTypes } from "@ipab/open-sdk/editor";

export const BUG_VIEW_URI = "ui://ipab-bug/editor" as const;

const empty = z.object({}).strict();

export const readMediaSchema = z
  .object({
    path: mediaSchema.shape.path,
    offset: z.number().int().nonnegative(),
  })
  .strict();

export const attachSchema = z
  .object({
    previous: bugSchema,
    section: z.number().int().min(0).max(25),
    media: mediaSchema.omit({ path: true }),
    data: z.string().max(Math.ceil(MEDIA_LIMIT / 3) * 4),
  })
  .strict();

export const bugCodec: BundleCodec<BugModel> = {
  type,
  async load(bundle, { signal }) {
    const options = signal ? { signal } : {};
    const bytes = await readOpenFile(
      await bundle.readFile(bundle.manifest.entry, options),
      ENTRY_LIMIT,
      signal,
    );
    const bug = parseBug(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
    const media: Record<string, string> = {};
    let total = 0;
    for (const ref of referencedMedia(bug)) {
      signal?.throwIfAborted();
      const data = await readOpenFile(
        await bundle.readFile(ref.path, options),
        MEDIA_LIMIT - total,
        signal,
      );
      if (!data.length) throw new Error(`Empty media: ${ref.path}`);
      total += data.length;
      media[ref.path] = Buffer.from(data).toString("base64");
    }
    return bugModel.parse({ bug, media });
  },
  async save(value, { bundle, signal }) {
    signal?.throwIfAborted();
    const model = bugModel.parse(value);
    const files: Record<string, Uint8Array> = {
      [bundle.manifest.entry]: new TextEncoder().encode(
        JSON.stringify(model.bug),
      ),
    };
    for (const { path } of referencedMedia(model.bug)) {
      const bytes = Buffer.from(model.media[path]!, "base64");
      if (bundle.files.includes(path)) {
        const previous = await readOpenFile(
          await bundle.readFile(path, signal ? { signal } : {}),
          MEDIA_LIMIT,
          signal,
        );
        if (Buffer.from(previous).equals(bytes)) continue;
      }
      files[path] = bytes;
    }
    return files;
  },
};

export function readMediaChunk(
  model: Readonly<BugModel>,
  input: z.infer<typeof readMediaSchema>,
): { data: string; size: number } {
  const { path, offset } = input;
  const encoded = model.media[path];
  if (
    !encoded ||
    !referencedMedia(model.bug).some((ref) => ref.path === path)
  ) {
    throw new Error("This media file is not referenced by the Bug.");
  }
  const data = Buffer.from(encoded, "base64");
  if (offset >= data.length || offset % CHUNK_SIZE !== 0) {
    throw new Error("Invalid media chunk offset.");
  }
  return {
    data: Buffer.from(data.subarray(offset, offset + CHUNK_SIZE)).toString(
      "base64",
    ),
    size: data.length,
  };
}

export function applyUpdateBug(
  prev: Readonly<BugModel>,
  input: z.infer<typeof updateSchema>,
): BugModel {
  assertCurrent(prev.bug, input.previous);
  const next = parseBug(input.bug);
  const prevRefs = referencedMedia(prev.bug);
  for (const media of referencedMedia(next)) {
    const previous = prevRefs.find((ref) => ref.path === media.path);
    if (!previous || previous.contentType !== media.contentType) {
      throw new Error(
        "Add media using the attachment upload, not a file path.",
      );
    }
  }
  const nextMedia = Object.fromEntries(
    referencedMedia(next).map(({ path }) => [path, prev.media[path]!]),
  );
  return bugModel.parse({ bug: next, media: nextMedia });
}

export function applyAttachMedia(
  prev: Readonly<BugModel>,
  input: z.infer<typeof attachSchema>,
): BugModel {
  assertCurrent(prev.bug, input.previous);
  const clonedBug = structuredClone(prev.bug);
  const section = sections(clonedBug)[input.section];
  if (!section) throw new Error("The selected Bug section no longer exists.");
  base64ByteLength(input.data);
  const bytes = Buffer.from(input.data, "base64");
  if (!bytes.length) throw new Error("Choose a nonempty media file.");
  const extension = input.media.contentType.split("/")[1]!;
  const path = `media/${createHash("sha256").update(bytes).digest("hex")}.${extension}`;
  section.media.push({ ...input.media, path });
  const nextBug = parseBug(clonedBug);
  const nextMedia = { ...prev.media, [path]: input.data };
  return bugModel.parse({ bug: nextBug, media: nextMedia });
}

function jsonToolResult<T extends Record<string, unknown>>(
  data: T,
): CallToolResult {
  const text = JSON.stringify(data);
  return {
    content: [{ type: "text", text }],
    structuredContent: JSON.parse(text) as Record<string, unknown>,
  };
}

export const bugEditor = defineEditor({
  name: "ipab-bug",
  version: "1.0.0",
  model: bugModel,
  codecs: [bugCodec],
  queries: {
    read_bug: {
      description: "Read the Bug report metadata and sections without bytes.",
      input: empty,
      viewUri: BUG_VIEW_URI,
      execute: (model) => ({
        content: [],
        structuredContent: { bug: model.bug },
      }),
    },
    read_media: {
      description:
        "Read a bounded 24 KiB base64 chunk of a referenced media file.",
      input: readMediaSchema,
      execute: (model, input) => ({
        content: [],
        structuredContent: readMediaChunk(model, input),
      }),
    },
  },
  operators: {
    update_bug: {
      description:
        "Replace Bug report fields using optimistic concurrency on previous Bug.",
      input: updateSchema,
      apply: (prev, input) => ({ model: applyUpdateBug(prev, input) }),
    },
    attach_media: {
      description:
        "Attach a base64-encoded image or video (up to 32 MiB total) to a Bug section with SHA-256 deduplication.",
      input: attachSchema,
      apply: (prev, input) => ({ model: applyAttachMedia(prev, input) }),
    },
  },
  views: [
    {
      name: "bug-editor",
      resourceUri: BUG_VIEW_URI,
      description: "Bug desk report editor with local image and video evidence",
      entry: "resources/mcp/index.html",
    },
  ],
});
