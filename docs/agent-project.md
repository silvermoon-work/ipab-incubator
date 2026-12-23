# Project Guidelines

This repository hosts incubating domain IPAB App Bundles that consume published
`@ipab/*` packages from npm.

- Do not reference `ipab` core source paths across repositories.
- Use `pnpm check` for daily static checks, builds, lint and unit/mock tests.
- Use `pnpm check-release` for full release validation, including coverage gates
  and real `@ipab/kernel` E2E tests.
- Mature bundles may graduate into dedicated repositories under
  `silvermoon-work`.
