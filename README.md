# Aetheryon

An original high-fantasy RPG world: twelve civilizations, 144 kingdoms, and older powers that are rarely seen.

- Architecture: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Roadmap & status: [`docs/ROADMAP.md`](docs/ROADMAP.md)
- Decisions: [`docs/adr/`](docs/adr)

## Repository layout

```
apps/web            Next.js 16 (App Router) player client — Atlas and Codex
packages/lore       World-content schemas (Zod) + canonical content (12 races, 144 kingdoms, 13 languages)
                    └─ /restricted   server-only divine lore (never imported by apps/web)
packages/database   Prisma 7 schema, migrations and seed for PostgreSQL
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
```

The web app reads public world content directly from `@aetheryon/lore`; it does not need a database yet.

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
