# Aetheryon — Roadmap

Legend: ✅ done · 🔨 in progress · ⬜ not started

## Phase 1 — Foundation 🔨
- ✅ Monorepo (Turborepo + pnpm), strict TypeScript, shared tsconfig
- ✅ Architecture document and ADRs
- ✅ World-content schema (Zod) with visibility levels
- ✅ 12 primary races + 144 kingdom/subrace outlines as validated content
- ✅ Aevaryn, twelve divine orders and Vael'Unar as **restricted** records (not in public bundle)
- ✅ Prisma schema: identity/RBAC, geography, races, languages, religions, lore, divine records, audit
- ✅ Seed script from validated content
- ✅ Public codex (`/codex`, `/codex/races`, `/codex/kingdoms`) and world index (`/world`, `/world/[continent]`, `/world/[continent]/[kingdom]`), rendered from data
- ⬜ `apps/api` (NestJS): auth (Argon2id, sessions, email verification), world + codex endpoints
- ⬜ `/login`, `/register` wired to the API
- ⬜ Design system package (`packages/ui`) + Storybook
- ⬜ Interactive PixiJS world map (planet + continent views, filters, fog of war)
- ⬜ Deep culture blocks for all 144 kingdoms (1 complete reference: Valdoria)
- ⬜ Common Tongue + 12 language foundations (phonology, script, numerals, greetings)

## Phase 2 — Playable RPG prototype ⬜
Character creation · stats · inventory · equipment · movement · one starting region · NPC interactions · basic quests · progression · save/load · `game-config` + `game-engine` (PRNG, stats)

## Phase 3 — Combat ⬜
`combat-engine` (12×12 grid, AP/MP, initiative, LoS, elevation, cover, AoE, statuses) · class and racial abilities · enemy AI · replays

## Phase 4 — Living world ⬜
`world-worker` ticks · diplomacy, wars, treaties · economy · NPC relationships · language learning · world events

## Phase 5 — Multiplayer ⬜
Socket.IO sync · PvP arenas · parties · guilds · trading · co-op dungeons · matchmaking

## Phase 6 — World expansion ⬜
All continents and kingdoms deepened · artifacts · kingdom warfare · raids · rare Aevaryn encounters

## Phase 7 — Divine mysteries ⬜
Authorized discovery of Aevyra · divine quests · twelve orders revealed · exceptionally rare Vael'Unar encounters
