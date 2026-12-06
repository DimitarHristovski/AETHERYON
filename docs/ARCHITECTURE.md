# Aetheryon — Software Architecture

> Status: living document. Phase 1 (Foundation) in progress. Decisions are recorded in [`docs/adr/`](./adr).

## 1. Goals that shape the architecture

| Goal                                          | Architectural consequence                                                                                 |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Years of expansions, 144 kingdoms, new lore   | World content is **data**, validated by schemas, never hardcoded in UI or handlers.                       |
| Server-authoritative combat and economy       | Pure, deterministic engine packages; the server is the only writer of outcomes. Clients send _intents_.    |
| Reproducible combat replays                   | Seeded PRNG + ordered action log; an engine run is a pure function `(state, actions, seed) → state`.      |
| Living world that evolves without players     | A separate `world-worker` process runs scheduled, batched world ticks (BullMQ), never inside web requests. |
| Hidden divine lore (Aevyra, Vael'Unar)        | Visibility is a first-class field on content and DB rows; restricted content lives in a separate module.  |
| Web, tablet, mobile                           | React UI for chrome/menus; PixiJS for scenes (map, tactical grid), with input adapters per device.        |
| Core gameplay works without AI                | AI is an optional adapter for flavour text only; it never decides outcomes, rewards or canon.             |

## 2. System context

```
               ┌──────────────┐      REST / TanStack Query     ┌──────────────────────┐
  Player ───▶  │  apps/web    │ ─────────────────────────────▶ │  apps/api (NestJS)   │
  (browser)    │  Next.js     │ ◀───── Socket.IO (realtime) ── │  modular monolith    │
               │  React+Pixi  │                                └──────────┬───────────┘
               └──────────────┘                                           │
               ┌──────────────┐                                  Prisma   │  BullMQ / pub-sub
  Admins ───▶  │  apps/admin  │ ──────── REST (RBAC) ─────────▶    ┌──────▼─────┐   ┌────────┐
               └──────────────┘                                    │ PostgreSQL │   │ Redis  │
                                                                   └──────▲─────┘   └───▲────┘
                                      ┌───────────────────────┐          │             │
                                      │ apps/world-worker     │──────────┴─────────────┘
                                      │ scheduled world ticks │
                                      └───────────────────────┘
               Assets: S3-compatible storage + CDN, addressed through a versioned asset manifest.
```

- **Next.js is a client of the API.** Server components may read public, cacheable world data (codex, map metadata) directly from `@aetheryon/lore` or the API; anything stateful or player-specific goes through `apps/api`.
- **No persistent WebSockets or world simulation on serverless.** Socket.IO and the world worker run as long-lived containers.

## 3. Monorepo layout (Turborepo + pnpm)

```
apps/
  web/            Next.js App Router — player-facing UI (exists)
  api/            NestJS modular monolith — REST + Socket.IO        (Phase 1, next)
  world-worker/   BullMQ consumers — world ticks, simulation jobs     (Phase 4)
  admin/          Content & moderation tools                          (Phase 1 late / Phase 2)
packages/
  tsconfig/       Shared strict TS config                             (exists)
  lore/           World-content schemas (Zod) + canonical content     (exists)
  database/       Prisma schema, migrations, seed                     (exists)
  shared-types/   API contracts (DTO types inferred from Zod)         (Phase 1, with api)
  game-config/    Versioned balance values                            (Phase 2)
  game-engine/    Shared deterministic primitives: PRNG, stats, dice  (Phase 2)
  combat-engine/  Tactical grid rules, pure + deterministic            (Phase 3)
  world-engine/   Diplomacy/war/economy tick rules, pure               (Phase 4)
  economy-engine, map-engine, npc-engine, quest-engine, language-engine
  ui/             Design-system React components + Storybook          (Phase 1)
  testing/        Fixtures, fast-check arbitraries, test helpers
```

Packages are added when their phase starts, not as empty shells. Each engine package follows:

```
src/domain/          entities, value objects, pure rules (no I/O)
src/application/     use cases orchestrating domain + ports
src/ports/           interfaces for persistence, RNG, clock
index.ts             public surface only
```

Infrastructure (Prisma repositories, Redis, BullMQ) lives in the **apps**, implementing package ports. This keeps engines testable in isolation and extractable into services later.

## 4. Dependency graph between systems

```
lore ──▶ database (seed) ──▶ api ──▶ web
  │                           ▲
  └──▶ web (public codex)     │
game-config ──▶ game-engine ──▶ combat-engine ──┤
                     │──────▶ world-engine ─────┼──▶ world-worker
                     │──────▶ economy-engine ───┤
                     └──────▶ npc-engine, quest-engine
language-engine ──▶ npc-engine (untranslated dialogue by proficiency)
map-engine (pure geometry/visibility) ──▶ web (Pixi renderer)
```

Critical path: **content schema → DB schema → auth/API → character creation → combat engine → world simulation → multiplayer.**

## 5. World-content model

Content is authored as JSON in `packages/lore/content/`, validated by Zod schemas in `packages/lore/src/schema.ts`, and exposed through typed accessors. The DB is seeded from it; at runtime the DB is authoritative for mutable state (rulers, borders, treaties), while static descriptors (a kingdom's founding myth) stay versioned content.

Hierarchy: `Planet → Continent → Kingdom → Province → Region → Settlement → Location`.

| Entity    | Key fields (Phase 1)                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| Race      | slug, name, continent, language, writing system, culture, architecture, religion, magic, military, sacred creature, racial mechanic |
| Kingdom   | slug, name, subrace, capital, dialect, terrain, heraldry (tinctures + charge), values, identity, optional deep `culture` block |
| Culture   | flag, crest, founding history, dynasty, clothing, cuisine, music, festivals, funerals, marriage, laws, hierarchy, currency, military traditions, sacred sites, artifacts, heroes/villains, relations |

Each kingdom carries `detail: "outline" | "complete"`. All 144 kingdoms have an outline (unique capital, dialect, terrain, heraldry, values, identity). Deep culture blocks are authored progressively; the schema forces every field once a kingdom is marked `complete`, so the codex never shows half-filled cultures.

### Visibility

Every lore record has `visibility: public | discoverable | restricted | sealed`:

- `public` — codex for everyone.
- `discoverable` — shown once a player's discovery flag is set.
- `restricted` — server-only; revealed by an authorized narrative trigger.
- `sealed` — never sent to clients; admins with `lore:sealed` can read.

The Aevaryn, Aevyra and Vael'Unar live in `packages/lore/src/restricted/` behind a separate export (`@aetheryon/lore/restricted`). `apps/web` is forbidden by an ESLint rule from importing it, and a test asserts the public export contains no Aevyra data. There is **no** `/world/aevyra` route; unknown continents 404.

Vael'Unar's unknowns (origin, power, domain, age) are stored as `{ revealed: false }` sentinels rather than values, so future expansions can fill them without schema changes, and nothing exists to leak today. Since the campaign (December 2026) the player rules as Vael'Unar, so his name and titles alone are public (`sovereign` in `@aetheryon/lore`); everything else about him stays sealed.

## 6. Database relationships (target model)

Implemented now: identity & access, world geography, races, languages, religions, lore, divine records, audit. Later phases add the remaining models listed in the spec.

```
User 1─* Account, Session, Character, AuditLog, UserRole *─1 Role
Planet 1─* Continent 1─* Kingdom 1─* Province 1─* Region 1─* Settlement 1─* Location
Race 1─1 Continent (ancestral)   Race 1─* Subrace 1─1 Kingdom (ancestral)
Race 1─1 Language 1─* Dialect *─1 Kingdom          Language 1─* Vocabulary
Kingdom 1─* RoyalDynasty 1─* Ruler                 Kingdom *─* Religion
Faction / Alliance / Treaty / War : *─* Kingdom (dynamic, never fixed by race)
Character *─1 Subrace, Class, Specialization, Kingdom(origin), Settlement(birthplace)
Character 1─1 Inventory 1─* ItemInstance *─1 Item      Character 1─* Reputation *─1 Faction|Kingdom
CombatSession 1─* CombatAction (ordered, seq) ; CombatReplay = (seed, config version, actions)
Transaction: append-only ledger with idempotency key (prevents duplicate items / replayed transfers)
DivineOrder 1─* DivineBeing 1─* DivineEncounter ; LoreEntry(visibility) ; HistoricalEvent
```

Integrity rules: foreign keys everywhere, unique slugs, `CHECK` constraints for non-negative balances (migration SQL), ledger rows immutable, idempotency keys unique per user.

## 7. API contracts (Phase 1 scope)

REST, JSON, versioned under `/v1`. Request/response bodies are Zod schemas in `@aetheryon/shared-types`, used by NestJS pipes and by the web client.

| Method | Path                                  | Auth        | Purpose                           |
| ------ | ------------------------------------- | ----------- | --------------------------------- |
| POST   | `/v1/auth/register`                   | —           | Create account, send verification |
| POST   | `/v1/auth/verify-email`               | token       | Verify email                      |
| POST   | `/v1/auth/login` / `logout`           | —/session   | Session cookie (httpOnly, SameSite=Lax) |
| GET    | `/v1/world/continents`                | —           | Public continents (no Aevyra)     |
| GET    | `/v1/world/continents/:slug/kingdoms` | —           | Kingdom outlines                  |
| GET    | `/v1/codex/:category`                 | optional    | Codex, filtered by visibility + discoveries |
| GET    | `/v1/admin/lore/:id`                  | `lore:read` | Includes restricted/sealed per role |

Realtime (Phase 5): Socket.IO namespaces `/combat`, `/party`; clients emit intents (`combat:intent`), the server validates and broadcasts authoritative state diffs with a monotonically increasing `seq` for reconnect/resync.

## 8. Determinism

- One PRNG (`sfc32`, seeded from a 128-bit seed) in `game-engine`; no `Math.random` in engine packages (lint rule).
- Integer arithmetic for damage/currency (fixed-point where needed); no floating-point drift across machines.
- A combat replay = `{ engineVersion, configVersion, seed, initialState, actions[] }`.
- Balance values come from `game-config` versions; replays pin the version.

## 9. Security

Argon2id password hashing, Auth.js-compatible session tables, email verification, optional TOTP 2FA, RBAC (`Role`, permissions as strings), rate limiting at the API (Redis-backed), Zod validation on every input, Prisma parameterized queries, CSRF tokens for cookie-authenticated mutations, strict CSP in Next, audit log for admin and economy actions. The client never submits outcomes, balances or inventory changes, only intents.

## 10. Technical risks

| Risk                                                     | Mitigation                                                                                     |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Content volume (144 deep cultures, 12 languages) stalls delivery | Outline/complete content tiers; admin editor in Phase 1–2; validation keeps quality bar.          |
| "Same culture, different name" sameness                  | Per-kingdom terrain/values/heraldry required and unique-checked; review checklist in content guide. |
| Secret lore leaking through bundles or APIs              | Separate restricted module, lint ban, leak test, server-side visibility filter, no hidden routes. |
| Non-determinism breaking replays                         | PRNG port, integer math, property tests (fast-check) asserting replay equality.                  |
| World simulation cost growing with NPC count             | Tick batching, coarse aggregate simulation for off-screen kingdoms, NPC LOD.                    |
| Pixi ↔ React state coupling causes re-render storms      | Pixi scene owns its loop; React talks via a small command/event bus and Zustand selectors.       |
| Scope explosion                                          | Strict phase gates (below); packages created only when their phase starts.                       |
| Toolchain churn (Next 16.x, Prisma 7)                    | Pin versions; read bundled framework docs before upgrading.                                      |

## 11. Phased plan

See [`docs/ROADMAP.md`](./ROADMAP.md) for the checklist and current status.
