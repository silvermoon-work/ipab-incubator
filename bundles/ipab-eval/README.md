# `@ipab/ipab-eval`

Docker-sandboxed Skill RSI evaluation harness and reference
`pmo-acceptance-bug-filing-v1` baseline for IPAB.

## CLI Commands

- `ipab-eval doctor [--adapter copilot|mock|all] [--json]` — Read-only,
  secret-safe preflight check for Node.js (`>=24.14.0`), Docker CLI/daemon
  (required for both `copilot` and `mock`), and Copilot authentication
  (`IPAB_EVAL_GH_TOKEN` recommended to stay isolated from host Copilot CLI /
  `gh` CLI auth, with `GH_TOKEN` as fallback for per-command injection).

  `doctor` and `run` both enforce the Node.js minimum. A checkout's `ipab-eval`
  also requires the exact root `.node-version` when run from that checkout or a
  subdirectory. Standalone installs and calls from outside the checkout do not
  use the caller's `.node-version`.

- `ipab-eval run --image <bundle> [--overlay <bundle>...] --scenario <bundle> [--adapter copilot|mock] [--out <dir>] [--json]`
  — Builds/resolves the Docker image with verified `ipab-eval.image_cid` label
  and recorded `imageDigest` provenance, executes the scripted scenario inside
  an isolated Docker container for both `copilot` and `mock` adapters, applies
  overlays in CLI order, resumes Copilot session continuity across turns without
  persisting host secrets, enforces strict final-event turn boundaries, freezes
  immediately (`docker kill`) after the final turn, redacts captured files and
  filenames in memory before writing to disk, verifies container cleanup, and
  emits a content-addressed `Run Snapshot` Bundle.
- `ipab-eval score <run-snapshot-bundle> --grader <grader-bundle> [--out <dir>] [--json]`
  — Strictly offline grading of a `Run Snapshot` Bundle inside an isolated,
  permission-restricted Node worker (`--permission`, read scope restricted to
  worker + run snapshot + grader directory only, stripped environment, bounded
  output, no network). Validates returned dimensions against `grader.json` and
  emits a deterministic `Score` Bundle (`score.json`, `report.md`,
  `review-packet.json`) with full CID provenance and review evidence.
- `ipab-eval compare <baseline-score> <candidate-1> [<candidate-2> ...] [--out <dir>] [--json]`
  — Enforces identical `Grader` CIDs and dimension declarations across all
  compared `Score` Bundles, checks the boolean regression gate across
  `gate: true` dimensions (exits `1` on any `PASS -> FAIL` transition; `0` when
  no regression occurs), computes 1–5 integer rating deltas while preserving
  `null` values as `N/A`, emits axis-mismatch warnings when `image`, `overlays`,
  or `scenario` CIDs differ, validates and redacts Score artifacts before
  packaging, and emits a self-contained offline pure-frontend `Compare` Bundle
  Web App (`index.html`, `viewer.js`, `viewer.css`, `compare.json`, Source Axis
  Matrix, and inline Score / Report / Review-Packet drilldown).

## Copilot Authentication

For `--adapter copilot`, `ipab-eval` resolves the authentication token in strict
priority order:

1. `IPAB_EVAL_GH_TOKEN` (**recommended**) — dedicated variable isolated from the
   host's own Copilot CLI and `gh` CLI authentication.
2. `GH_TOKEN` — fallback for per-command injection when `IPAB_EVAL_GH_TOKEN` is
   unset.

The resolved token is injected only into real Copilot turns inside the Docker
container as `GH_TOKEN` (`docker exec -e GH_TOKEN` +
`--secret-env-vars=GH_TOKEN`), never passed in CLI arguments, never exposed
during container setup, never persisted to disk, and always redacted from logs,
snapshots, filenames, and Compare bundles. `--adapter mock` runs completely
offline in Docker and requires no token.

## Exit Codes

- `0` — Success (no gated regression).
- `1` — Gated `PASS -> FAIL` regression detected in `compare`.
- `2` — Usage, schema, Grader CID mismatch, or dimension declaration mismatch
  error.
- `3` — Preflight (`doctor`) failure.
- `4` — Runtime, Docker/adapter execution, sandbox freeze/cleanup, or grader
  failure.
- `124` — Run or turn timeout.

## IPAB Opener

- The build prepares and packs `dist/app.car` offline. A Kernel ABI client
  starts the App with the exact Compare Bundle CID as its sole business argument
  and sends `{"op":"compare.open"}`. The pinned CLI does not dispatch that
  request automatically. The App verifies the Bundle CID, schema CID, and entry
  path, consumes runtime `ReadableStream<Uint8Array>` files under a strict byte
  cap, validates packaged JSON manifests, and renders trusted local viewer
  assets before launching the browser.

## Scenario Bundle Conventions

Each Scenario Bundle should include a root `README.md` documenting what the
scenario tests, its fixture and planted defects, turn-by-turn intent, expected
behavior, and reference grader dimensions. During `ipab-eval run`, container
staging automatically excludes top-level `README.md` from `/opt/eval/harness` so
human-facing documentation never leaks planted defect answers to the agent under
test (while `fixture/README.md`, if present, continues to be staged into
`/work/repo/README.md`).

## Built-in Reference Baseline (`pmo-acceptance-bug-filing-v1`)

- Image recipe: `images/copilot-base` (pinned `node:26.15.1-slim` + Git +
  `@github/copilot@1.0.129` + baseline PMO skill runtime under
  `/home/eval/.agents/skills/pmo`)
- Scenario: `scenarios/pmo-acceptance-bug-filing-v1` (Bug A/B/C CLI fixture,
  pre-populated `#1`/`#2` real PMO ledger & `deployment` Consensus Tower,
  neutral 2-turn acceptance prompts, zero-dependency setup)
- Grader: `graders/pmo-acceptance-bug-filing-v1` (Hard Gates H1–H5, dimensions
  A1–A6 with distinct A/B matching, real QA evidence, Turn 1 discovery-to-filing
  timeline, and numeric telemetry per `docs/pmo-rsi-rubrics.md`)
