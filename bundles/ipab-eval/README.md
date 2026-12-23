# `@ipab/ipab-eval`

Docker-sandboxed Skill RSI evaluation harness and reference
`pmo-acceptance-bug-filing-v1` baseline for IPAB.

## CLI Commands

- `ipab-eval doctor [--adapter copilot|mock] [--json]` — Read-only, secret-safe
  preflight check for Node.js, Docker CLI/daemon (required for both `copilot`
  and `mock`), and Copilot authentication (`COPILOT_GITHUB_TOKEN` / `GH_TOKEN` /
  `GITHUB_TOKEN`, or verified Copilot CLI credentials).
- `ipab-eval run --image <bundle> [--overlay <bundle>...] --scenario <bundle> [--adapter copilot|mock] [--out <dir>] [--json]`
  — Builds/resolves the Docker image with recorded `imageDigest` provenance,
  executes the scripted scenario inside an isolated Docker container for both
  `copilot` and `mock` adapters, applies overlays in CLI order, resumes Copilot
  session continuity across turns without persisting host secrets, freezes
  immediately after the final turn, verifies container cleanup, and emits a
  content-addressed `Run Snapshot` Bundle.
- `ipab-eval score <run-snapshot-bundle> --grader <grader-bundle> [--out <dir>] [--json]`
  — Strictly offline grading of a `Run Snapshot` Bundle inside an isolated,
  permission-restricted Node worker (`--permission`, stripped environment, no
  network). Validates returned dimensions against `grader.json` and emits a
  deterministic `Score` Bundle (`score.json`, `report.md`, `review-packet.json`)
  with full CID provenance.
- `ipab-eval compare <baseline-score> <candidate-1> [<candidate-2> ...] [--out <dir>] [--json]`
  — Enforces identical `Grader` CIDs across all compared `Score` Bundles, checks
  the regression gate across `gate: true` dimensions (exits `4` on any
  `PASS -> FAIL` transition), emits axis-mismatch warnings when `image`,
  `overlays`, or `scenario` CIDs differ, and packages a self-contained offline
  pure-frontend `Compare` Bundle Web App (`index.html`, `viewer.js`,
  `viewer.css`, `compare.json`, and all compared `Score` Bundles with inline
  Score / Report / Review-Packet drilldown).

## IPAB Opener

- `src/opener/main.ts` / `src/opener/opener.ts`: `@ipab/app-sdk` `open`
  entrypoint that verifies the requested `Compare` Bundle CID, schema CID, and
  entry path before extracting verified files to a restricted directory and
  launching the offline viewer.

## Built-in Reference Baseline (`pmo-acceptance-bug-filing-v1`)

- Image recipe: `images/copilot-base` (Node 22 + Git + `@github/copilot` + PMO
  CLI)
- Scenario: `scenarios/pmo-acceptance-bug-filing-v1` (Bug A/B/C CLI fixture,
  pre-populated `#1`/`#2` ledger & Consensus Tower, 2-turn acceptance prompts)
- Grader: `graders/pmo-acceptance-bug-filing-v1` (Hard Gates H1–H5, dimensions
  A1–A6, QA role checks, and numeric telemetry per `docs/pmo-rsi-rubrics.md`)
