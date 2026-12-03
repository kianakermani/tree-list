# Tree List

`tree-list` is a framework-agnostic TypeScript Tree View library for hierarchical data.

The core will not depend on React, JSX, framework hooks, or the DOM. Framework integrations, including a possible React adapter, can be designed separately in a later phase.

## Project status

The repository contains the initial architecture and build/test scaffolding. Tree View behavior and the public API have not been implemented. `package.json` keeps `private: true` to prevent accidental npm publication.

## Commands

Development tooling requires Node.js `22.12` or newer.

- `npm run dev` — type-check source in watch mode.
- `npm run typecheck` — run strict TypeScript checks.
- `npm run build` — generate ESM, CommonJS, and TypeScript declarations in `dist/`.
- `npm test` — run the Vitest suite. The suite is currently empty; this command validates the test setup.

See [the Phase 0 analysis](docs/phase-0.md) for the product decisions and [the architecture document](docs/architecture.md) for layer boundaries and build details.
