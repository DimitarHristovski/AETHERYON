# ADR 0001 — Turborepo monorepo with pure domain packages

**Status:** accepted

**Context.** The game spans a web client, an API, a background world simulation and admin tools, all sharing rules (combat, economy, world) that must be identical on every side and deterministic.

**Decision.** Use one pnpm workspace orchestrated by Turborepo. Game rules live in pure TypeScript packages with no I/O; apps provide infrastructure through ports. Packages are created when their phase begins, not up front.

**Consequences.** Rules are unit/property-testable without a database. Services can be extracted later by moving an app. Internal packages are consumed as TypeScript source (`transpilePackages` in Next, `tsx`/build step for Node apps), avoiding a publish/build loop during development.
