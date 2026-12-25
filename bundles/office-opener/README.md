# Office Opener

A private Node App Bundle that opens an Office document with the operating
system's default application. It supports six **exact Bundle types** from
[`src/formats.json`](src/formats.json): docx, xlsx, pptx, doc, xls and ppt. Each
type contains only `contentType`, without a Schema. The same definitions
generate the App's support declaration and validate runtime input.

The App accepts one exact content Bundle CID, streams its entry bytes into a new
local copy under `~/.ipab/office-documents/document-*/document.<extension>`,
prints the absolute path and asks Windows (`Start-Process`), macOS (`open`) or
Linux (`xdg-open`) to open it. Filenames are generated from the verified type,
not the untrusted entry's extension. Each invocation gets its own copy so it
does not overwrite previous edits. Bundle resource files are not exported.

**This is an external-app launcher, not an editable Open SDK session.** It does
not parse Office files, wait for the user to finish editing, checkpoint, save
edits back to IPAB or publish anything. Successful handoff does not prove that
the external application rendered the document. Local copies remain after exit,
including on launch failure; remove them manually when no longer needed. Failed
exports remove only their own incomplete directory.

An application association must already exist on each device. Office, WPS,
LibreOffice or another suitable application can be the default; this Bundle does
not install applications or change file associations. Only open trusted
documents: an external application can process active content and IPAB is not a
sandbox.

## Kernel ABI 1.0.0 invocation protocol

Office Opener runs on `@ipab/app-sdk` (Kernel ABI 1.0.0). Because Kernel apps do
not have an automatic `main()` callback, the host starts the session with
`argv = [<canonical-content-bundle-cid>]` and explicitly sends a single request:

```json
{ "op": "office.open" }
```

- **Target CID**: must be passed as the sole canonical CID in `argv`. Paths,
  `ipab://` URIs, aliases, extra arguments, or a `cid` field in the request
  payload are rejected.
- **Idempotency**: the first valid `office.open` request locks a single
  export-and-launch execution; subsequent retries reuse that result without
  re-opening the external application.
- **Success response**:
  `{ "ok": true, "file": "<local-path>", "warning": "<local-copy-notice>" }`.
  After receiving the response, the host calls `stop`.
- **Invalid operations**: malformed JSON, empty payloads, missing/extra fields,
  or unsupported `op` values return a structured error payload (`BAD_REQUEST` or
  `UNSUPPORTED_OP`) without terminating the session.
- **Business failures**: invalid `argv`, `rootCid`/`cid` mismatch, unsupported
  Bundle type, export errors, or launcher failures are written to `stderr` and
  thrown so the runner terminates the session with exit code `1`. Normal `stop`
  cancellation aborts in-flight export/launcher waiting without treating it as a
  business failure and never launches the external application after abort.

## Build and validate

From the repository root:

```sh
pnpm exec turbo run build typecheck test --filter=@ipab/office-opener
pnpm --filter @ipab/office-opener test-coverage
pnpm check
```

Build writes `dist/app.car` without importing or publishing it.

## Local registration

From the repository root, select the local workbench with `IPAB_STATE_DIR`:

```sh
ipab app set office-opener ./bundles/office-opener/dist/app.car
ipab binding set TYPE_CID office-opener
ipab binding list
```

Repeat `binding set` for the six exact type CIDs computed from the format
definitions. Existing associations must be reviewed before explicitly replacing
them; updating the registered App does not update existing bindings. To invoke
with the pinned CLI, use the canonical Bundle CID and explicitly send the
request to the returned activity:

```sh
ipab --json exec office-opener -- CONTENT_CID
ipab session request ACTIVITY_ID '{"op":"office.open"}'
ipab session suspend ACTIVITY_ID
```

For raw Office files, create a Content Bundle with a manifest whose `entry`
points to the file and whose `type` points to the appropriate complete type
definition. An arbitrary Office MIME type plus an extra `schema` field is a
different type and is deliberately not registered.
