# `@ipab/ipab-eval`

Docker-sandboxed Skill RSI evaluation harness and reference
`pmo-acceptance-bug-filing-v1` baseline for IPAB.

## CLI Commands

- `ipab-eval doctor [--adapter copilot|mock] [--json]` Read-only, secret-safe
  preflight check for Node.js, Docker CLI/daemon, and Copilot authentication.
- `ipab-eval run --image <bundle> [--overlay <bundle>...] --scenario <bundle> [--adapter copilot|mock] [--out <dir>] [--json]`
  Executes a scripted scenario inside an isolated sandbox (Docker for `copilot`,
  offline deterministic driver for `mock`), layers overlays in CLI order,
  freezes immediately after the final turn, and emits a content-addressed
  `Run Snapshot` Bundle.
- `ipab-eval score <run-snapshot-bundle> --grader <grader-bundle> [--out <dir>] [--json]`
  Strictly offline grading of a `Run Snapshot` Bundle using a `Grader` Bundle,
  emitting a `Score` Bundle (`score.json`, `report.md`, `review-packet.json`)
  with full CID provenance.
- `ipab-eval compare <baseline-score> <candidate-1> [<candidate-2> ...] [--out <dir>] [--json]`
  Enforces identical `Grader` CIDs across all compared `Score` Bundles, checks
  the regression gate (exits `4` on any `PASS -> FAIL` transition), and packages
  a self-contained offline pure-frontend `Compare` Bundle Web App (`index.html`,
  `viewer.js`, `viewer.css`, `compare.json`, and all compared `Score` Bundles).

## Built-in Reference Baseline

- Image recipe: `images/copilot-base`
- Scenario: `scenarios/pmo-acceptance-bug-filing-v1`
- Grader: `graders/pmo-acceptance-bug-filing-v1`
