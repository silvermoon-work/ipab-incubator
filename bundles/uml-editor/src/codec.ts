import {
  readOpenFile,
  type BundleCodec,
  type BundleTypeDefinition,
} from "@ipab/open-sdk/editor";
import {
  assertValidUmlDocument,
  parseUmlDocument,
  type UmlDocument,
} from "@ipab/uml-core";
import typeDefinition from "../schemas/uml-studio.json" with { type: "json" };

export const MAX_UML_DOCUMENT_BYTES = 4 * 1024 * 1024;

export const umlStudioType: BundleTypeDefinition = typeDefinition;

export const umlEditorCodec: BundleCodec<UmlDocument> = {
  type: umlStudioType,
  async load(bundle, { signal }) {
    const stream = await bundle.readFile(
      bundle.manifest.entry,
      signal ? { signal } : {},
    );
    const bytes = await readOpenFile(stream, MAX_UML_DOCUMENT_BYTES, signal);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const raw: unknown = JSON.parse(text);
    const parsed = parseUmlDocument(raw);
    return assertValidUmlDocument(parsed);
  },
  save(model, { bundle }) {
    const validated = assertValidUmlDocument(parseUmlDocument(model));
    const bytes = new TextEncoder().encode(
      `${JSON.stringify(validated, null, 2)}\n`,
    );
    if (bytes.length > MAX_UML_DOCUMENT_BYTES) {
      throw new Error(
        `Encoded UML document exceeds ${String(MAX_UML_DOCUMENT_BYTES)} bytes.`,
      );
    }
    return { [bundle.manifest.entry]: bytes };
  },
};
