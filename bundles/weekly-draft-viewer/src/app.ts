import { z } from "zod";
import { defineEditableViewer } from "./editable-runtime.js";
import { draftCodec } from "./format.js";
import {
  contribution,
  draftSchema,
  hashDraft,
  validateSubmission,
} from "./model.js";
import type { Draft } from "./model.js";

export { supportedTypes } from "@ipab/viewer-sdk";

export const DRAFT_VIEW_URI = "ui://ipab-weekly-draft-viewer/viewer" as const;

const empty = z.object({}).strict();

export const readDraftOutputSchema = z
  .object({ draft: draftSchema, hash: z.string() })
  .strict();

export const updateDraftInputSchema = z
  .object({ expectedModelHash: z.string(), draft: draftSchema })
  .strict();

export function applyDraftUpdate(
  prev: Readonly<Draft>,
  input: z.infer<typeof updateDraftInputSchema>,
): Draft {
  if (hashDraft(prev) !== input.expectedModelHash) {
    throw new Error(
      "Draft conflict: reload the shared draft before applying changes.",
    );
  }
  if (
    JSON.stringify(prev.attachments) !== JSON.stringify(input.draft.attachments)
  ) {
    throw new Error(
      "Attachments are read-only. Rebuild the content Bundle to change files.",
    );
  }
  return structuredClone(input.draft);
}

export const draftViewer = defineEditableViewer({
  name: "ipab-weekly-draft-viewer",
  version: "1.0.0",
  model: draftSchema,
  codecs: [draftCodec],
  queries: {
    read_draft: {
      description: "Read the shared draft and its content hash.",
      input: empty,
      viewUri: DRAFT_VIEW_URI,
      execute: (model) => ({
        content: [],
        structuredContent: { draft: model, hash: hashDraft(model) },
      }),
    },
    validate_submission: {
      description: "Validate the shared draft for submission readiness.",
      input: empty,
      execute: (model) => ({
        content: [],
        structuredContent: validateSubmission(model),
      }),
    },
    prepare_contribution: {
      description:
        "Prepare WORKING draft fields only. For delivery, save and reopen that exact saved CID first. Does not upload or publish.",
      input: empty,
      execute: (model) => ({
        content: [],
        structuredContent: contribution(model),
      }),
    },
  },
  operators: {
    update_draft: {
      description:
        "Replace fields using the hash from read_draft. Attachments are read-only; stale hashes fail.",
      input: updateDraftInputSchema,
      apply: (prev, input) => ({ model: applyDraftUpdate(prev, input) }),
    },
  },
  views: [
    {
      name: "viewer",
      resourceUri: DRAFT_VIEW_URI,
      description: "Weekly Draft Viewer read-only draft and citations",
      entry: "resources/mcp/index.html",
    },
  ],
});
