# @ipab/design-arena-viewer

Read-only IPAB Open Viewer for multi-model technical proposal blind evaluation
bundles (`urn:ipab:design-arena.v1`).

## Features

- **Round Switcher**: Switch between evaluation rounds (e.g. Round 1 independent
  blind evaluation vs. Round 2 evolution synthesis blind evaluation).
- **Leaderboard**: Compare candidates by average rank, Borda score, isolated
  overall score, and per-dimension score bars.
- **Judge Matrix & Score Heatmap**: Inspect per-judge rankings, isolated
  candidate × judge/dimension score heatmaps, and filterable judge critiques.
- **Proposal Reader**: Read the shared requirements specification and every
  candidate's full Markdown proposal on demand without bloating `arena.json`.
- **MCP Read Tools**: `get_arena_overview`, `get_round_details`,
  `read_proposal`, and `compare_proposals`.
