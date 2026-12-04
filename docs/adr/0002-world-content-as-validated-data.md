# ADR 0002 — World content is validated data with visibility levels

**Status:** accepted

**Context.** 12 races, 144 kingdoms and a growing body of lore must be editable without code changes, and some lore (Aevyra, the Aevaryn, Vael'Unar) must not reach players before narrative progression allows it.

**Decision.**
- Content is JSON in `packages/lore/content`, validated by Zod schemas at load and in CI (`pnpm content:validate`).
- Kingdoms have an `outline` tier (required for all) and a `complete` tier (forces every culture field).
- Every lore record has a `visibility` (`public | discoverable | restricted | sealed`).
- Divine content is exported only from `@aetheryon/lore/restricted`; the web app is lint-banned from importing it, and a test asserts the public export contains no restricted data.
- Unknown facts about Vael'Unar are stored as unrevealed sentinels, not values.

**Consequences.** The UI renders kingdoms dynamically from data. Future admin tools write the same schema. Secret lore can only leave the server through an explicit, audited reveal.
