# Aetheryon

An original high-fantasy RPG world: twelve civilizations, 144 kingdoms, and older powers that are rarely seen.

- Game architecture (RTS): [`docs/RTS_ARCHITECTURE.md`](docs/RTS_ARCHITECTURE.md)
- Platform architecture: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Roadmap & status: [`docs/ROADMAP.md`](docs/ROADMAP.md)
- Decisions: [`docs/adr/`](docs/adr)
- Visual asset pipeline: [`docs/ASSETS.md`](docs/ASSETS.md)

## Repository layout

```
apps/web            Next.js 16 (App Router) — game (/play), Atlas and Codex
apps/server         Multiplayer game server (Socket.IO): rooms, authoritative lockstep, persistence
packages/lore       World-content schemas (Zod) + canonical content (12 races, 144 kingdoms, 13 languages)
                    └─ /restricted   server-only divine lore (never imported by apps/web)
                    └─ /visual       visual identity profiles for all 144 subraces
packages/asset-engine  Asset catalog (101 slots/subrace), prompt engine, storage keys, tech guard
packages/database   Prisma 7 schema, migrations and seed for PostgreSQL
packages/game-engine      PRNG, ECS, fixed-step clock, core components
packages/terrain-engine   Terrain definitions, typed-array tile maps, autotiling
packages/map-engine       Seeded map generation and playability validation
packages/camera-engine    Strict top-down camera math
packages/game-config      Validated civilizations: Valdoria template, 12 race overlays, homelands, ecosystems
packages/pathfinding-engine  Grid A* for ground units
packages/simulation       Game session: commands, construction, economy, combat, conquest, AI, ages, research, magic, creatures, diplomacy
packages/rendering-engine PixiJS renderer (chunked terrain, culling, input) and minimap
packages/networking       Multiplayer protocol, command validation, lockstep client
packages/world-engine     The living planet: continents, kingdoms, provinces, territories, settlements, peoples
packages/tsconfig   Shared strict TypeScript config
```

## Requirements

- Node.js ≥ 22
- pnpm 10 (`corepack enable pnpm`)
- Docker (for local PostgreSQL and Redis)

## Getting started

```bash
pnpm install
pnpm content:validate        # schema + cross-record checks on all world content
pnpm --filter @aetheryon/web dev   # http://localhost:3000
pnpm --filter @aetheryon/server dev   # multiplayer game server on :3001
```

`pnpm dev` starts both. The server reads `GAME_SERVER_PORT`, `CORS_ORIGINS`, `GAME_SAVE_DIR` and `CHRONICLE_AUDIT_FILE` (see `.env.example`); the web app finds it at `NEXT_PUBLIC_GAME_SERVER_URL` or, by default, the same host on port 3001.

Open http://localhost:3000/campaign to explore the planet of the campaign, The Anomaly's Empire (see [docs/CAMPAIGN.md](docs/CAMPAIGN.md)): a turning globe you can descend into, down to any of its ~28,800 territories.

Open http://localhost:3000/play to found a settlement, build it up, defend it and conquer AI rivals or other players as any of the 144 kingdoms of the twelve races (Phases 1–10: map, camera, construction, gathering, farming, population, recruitment, real-time combat, walls, towers, siege, conquest, AI kingdoms, civilization ages, research, magic, native creatures, diplomacy, trade and AI politics, multiplayer, save games, all races and kingdoms, climate ecosystems, ancient sanctuaries).

The web app reads public world content directly from `@aetheryon/lore`; it does not need a database yet.

In development, the asset prompt workbench is at http://localhost:3000/admin/assets (it returns 404 in production until authentication exists).

### Database

```bash
cp .env.example .env
cp packages/database/.env.example packages/database/.env
docker compose up -d
pnpm db:generate
pnpm --filter @aetheryon/database migrate:deploy
pnpm db:seed
```

## Commands

| Command                  | What it does                                  |
| ------------------------ | --------------------------------------------- |
| `pnpm dev`               | Run all apps in dev mode                      |
| `pnpm build`             | Production build of every app                 |
| `pnpm test`              | Unit tests (content integrity, lore secrecy)  |
| `pnpm typecheck`         | Strict TypeScript checks                      |
| `pnpm lint`              | ESLint                                        |
| `pnpm content:validate`  | Validate world content                        |
| `pnpm db:migrate`        | Create/apply a dev migration                  |
| `pnpm db:seed`           | Seed races, kingdoms, languages, divine records |

## Adding or editing world content

Edit JSON in `packages/lore/content/`. Every kingdom needs a unique capital, dialect, heraldry and identity. To promote a kingdom from `"detail": "outline"` to `"complete"`, add a full `culture` block; the schema rejects partial ones. Run `pnpm content:validate` before committing.

Divine lore (the Aevaryn, Aevyra, Vael'Unar) lives only in `packages/lore/src/restricted`. The web app is lint-banned from importing it, and a test fails if any of it reaches the public export.
