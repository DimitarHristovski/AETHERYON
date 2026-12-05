# Aetheryon RTS — Game Architecture

> Supersedes the turn-based combat plan in ARCHITECTURE.md §8. World lore, content model, lore secrecy, database and asset pipeline carry over unchanged.
>
> Status: Phases 1–7 implemented (core rendering, construction, economy and farming, military, invasion and defence). The first playable loop is complete: found a settlement, gather, build, farm, recruit, defend against an AI kingdom and conquer it. Everything listed under later phases is design, not code.

## 1. Core loop

```
Explore → Gather → Build → Farm → Research → Recruit → Invade → Conquer → Defend → Expand
```

The player rules a settlement that grows through five civilization ages (Settlement → Town → Kingdom → Empire → Mythic). The first playable version is **Imperial Humans of Valdoria** on a 128×128 map against one AI settlement, with three ages.

## 2. Layering

```
┌──────────────────────── apps/web (Next.js) ────────────────────────┐
│ React HUD (Zustand)  ◀── throttled UI snapshots ──┐                 │
│   resource bar, panels, minimap, menus            │                 │
│              │ commands                            │                 │
│              ▼                                     │                 │
│ rendering-engine (PixiJS, WebGL)  ◀── reads ── Simulation state     │
│   chunked tilemap, sprites, overlays, input        │  (ECS, in memory)│
└───────────────────────────────────────────────────┼─────────────────┘
                                                    │
     game-engine   PRNG · ECS · fixed-step clock · command/event bus
     terrain-engine   terrain definitions, tile data, autotiling
     map-engine       seeded generation, start placement, validation
     camera-engine    pure top-down camera math (pan, zoom, bounds, focus)
     pathfinding-engine  grid A* (8-dir, terrain costs, no corner cutting, budgeted)
     simulation       session: commands, placement, worker/movement/construction/repair systems
     game-config      validated civilization definitions (buildings, units, resources)
     networking       wire protocol, command validation (Zod), lockstep client, Socket.IO client
     (later) fog of war, interest management

apps/server (Node, Socket.IO)   rooms · lobby · authoritative 20 tps game · resync · persistence
```

Rules:
- **Simulation never imports rendering.** Engines are pure TypeScript with no DOM, Pixi or React.
- **React never renders world objects.** Tiles, units and buildings are Pixi display objects. React receives only small, throttled snapshots (selection, hovered tile, resources), and only when they change.
- **Content is data.** Civilizations, buildings and units come from validated JSON in `packages/game-config`, never from React or engine constants.

## 3. Simulation rules

- **Fixed timestep:** 20 ticks/s (configurable 10–30). Rendering runs at display rate and interpolates. The accumulator caps catch-up steps to avoid a spiral of death.
- **Determinism:** one `sfc32` PRNG seeded per game; no `Math.random`, `Date.now` or iteration over unordered collections in engine code. Entity iteration is in ascending id order. All gameplay quantities are integers (fixed-point ×1000 where fractional).
- **Commands, not mutations:** every player or AI action is a command `{ tick, player, seq, type, payload }` validated by the simulation. This is the same path multiplayer uses later (server-authoritative), and it makes command logs replayable.
- **Events out:** the simulation emits typed events (`BuildingCompleted`, `UnitKilled`…) consumed by UI, audio and persistence.

## 4. Entity Component System

Data-oriented: entities are integer ids; components live in per-type stores keyed by entity id; systems are functions `(world, ctx) => void` run in a fixed order each tick.

Phase 1 components: `Position` (tile-space, fixed-point), `Footprint`, `Ownership`, `Renderable` (asset key + placeholder), `Selectable`, `Health`, `Vision`, `UnitKind` / `BuildingKind` (definition ids).

Planned components (later phases): Movement, Collision, Inventory, Resource, Gathering, Construction, Production, Combat, Ability, AI, Population, Farming, Territory, StatusEffect, Animation.

System order per tick: commands → AI → movement/pathfinding → gathering/construction/production → combat → status effects → death/cleanup → vision/fog → events.

## 4a. Construction rules (Phase 2)

- **Placement:** inside your territory (watchtowers may use unclaimed land), on buildable terrain, with no deposit, building or unit on the footprint. Some buildings need a nearby deposit, groundwater or fertile ground. Each tile of the preview is marked valid or invalid.
- **Cost:** paid in full when placed. Cancelling refunds the unspent share. Demolishing refunds 20% of everything invested, and the capital cannot be demolished.
- **Work:** each builder adds one work point per tick, up to the building's `maxBuilders`. Total work is `buildSeconds × tick rate`. Health rises from 10% to 100% as work progresses.
- **Workers:** each has a task queue (build, repair, move). State machine: idle → walking (A*) → building/repairing → next task. Placing a building with no workers selected sends the nearest idle worker. Shift queues projects.
- **Upgrades:** each tier is a separate construction with its own cost and time. The building keeps working while it upgrades, and health, vision, population and storage change when the tier completes.
- **Repair:** a full repair costs half of the building's tier I cost, charged gradually. Repair pauses, with a notification, when resources run out.
- **Path budget:** at most 12 path searches per tick. Further requests wait a tick, so a burst of orders cannot stall a frame.

## 4b. Economy rules (Phase 3)

- **Gathering:** worker loop idle → walk → gather → carry → deposit → repeat. The rate comes from the unit's `gatherPerMinute` and uses exact integer accounting. Workers carry up to their capacity and deliver to the nearest completed drop-off that accepts the resource (Town Hall and Storehouse take everything; the lumber camp, quarry and mine take their own goods). When a deposit runs out, the worker moves to the nearest deposit of the same kind within 8 tiles.
- **Deposits:** felled forest becomes a grassland clearing (terrain chunks rebake). Herbs and fish regrow slowly toward a cap.
- **Storage:** each stored resource is capped at the sum of `storage` over completed buildings. Anything beyond is lost, with a warning at most every 30 seconds. Sandbox games have no cap.
- **Seasons:** spring, summer, autumn and winter, each 180 game seconds. Crop growth per tick = base × season% × climate% × fertility% × water% × (100 + irrigation bonus)%. Cold-hardy crops ignore the cold-climate penalty.
- **Farms:** fallow → planting (farmer work) → growing (on its own) → ripe → harvesting (farmer work) → stock. Farmers carry the stock home in loads, then replant with the chosen next crop. Ripe crops have a 4% chance of blight, which halves the yield.
- **Population:** each unit eats food per minute. Unpaid upkeep starts a starvation timer, and every 60 seconds of starvation one inhabitant leaves (idle workers first). Natural growth adds a worker every 60 seconds while food ≥ 150, housing is free and no one is starving. The Town Hall trains workers through a queue of up to 5, paid when queued and paused while housing is full.
- **Automation:** every 2 seconds, idle workers of players with auto-assign on take the job with the highest priority ÷ (workers already on it + 1). Farms need a free slot, and gathering needs a reachable deposit plus a drop-off.

## 4c. Combat rules (Phase 4)

- **Damage:** physical = attack × (100 + best tag bonus)% × (100 − resist[type])% − armor, at least 1. Magic = attack × (100 + bonus)% × (100 − magicResist)%, at least 1. Critical strikes (5%, ×1.5) use the seeded RNG. Buildings have armor 10, magic resist 20%, and resist 75% of piercing and 30% of slashing damage.
- **Counters:** pikemen +200% vs cavalry, knights and Crownshadows strong vs ranged units and casters, longbowmen +100% vs flying, shieldwalls resist 60% of piercing damage. Battle mages splash half damage within 1.2 tiles, and healers mend the most injured ally in range.
- **Orders:** idle, hold and guard units acquire enemies automatically (within vision; hold within reach only, guard within 6 tiles of the ward). Attack-move and patrol fight anything on the way, while move and retreat ignore enemies. Units chase their targets, re-planning only when a target strays more than one tile from the current path goal.
- **Projectiles:** homing, fixed speed, and they hit the target's last known position if it dies first.
- **Flying:** straight-line movement over any terrain or building; formations place flyers on any tile.
- **Formations:** line, column, square, wedge and loose. Slots face the direction of travel (snapped to 8 directions), front ranks are filled by role (shields, heavy infantry, pikes, …, archers, mages, healers), and blocked slots snap to the nearest free tile.
- **Separation:** overlapping ground units are pushed apart a little each tick, never into blocked tiles.
- **Capital:** in this phase the capital holds at 1 HP with a "under siege" warning. Its fall and the defeat rules arrive with conquest in Phase 5.
- **Raids:** optional and scripted. The first rival sends waves from minute 4, every 3 minutes, each larger than the last. Raiders don't count toward the rival's upkeep or housing. They stand in until AI kingdoms arrive in Phase 5.
- **Deferred:** flow fields for very large armies (path searches are budgeted per tick instead), morale and flanking, which belong with the invasion and defence systems.

## 4d. Defence, conquest and AI (Phase 5)

- **Walls:** 1×1 segments placed as an L-shaped line by dragging, each paid and built separately. Segments connect visually to neighbouring walls and gates of the same owner. Palisades are cheap; limestone walls are tougher and upgradable.
- **Gates:** a gate tile is walkable for its owner's units unless locked, and closed to everyone else. Pathfinding is owner-aware.
- **Breaching:** soldiers on attack or attack-move orders plan routes treating enemy structures as passable at a high cost (120). When the next step is blocked by an enemy structure, they attack it. A detour around the wall is preferred when one exists.
- **Towers:** completed watchtowers and guard towers shoot the nearest enemy unit in range. Each unit of ammunition (wood) pays for several arrows, and towers fall silent, with a warning, when it runs out.
- **Siege:** battering rams attack only buildings (+300%) and resist arrows. Catapults have range 9, a minimum range of 3, and splash, and outrange towers. Buildings have their own armor (palisade 6, stone 15).
- **Capture:** a Town Hall reduced to 0 HP is captured, not destroyed, by the last attacker. It restarts at 25% HP, and the defender's territory and buildings within territory radius + 3 change hands. Buildings remember the civilization that built them.
- **Occupation:** loyalty starts at 30. Every 5 s it rises by 4 with 3 or more soldiers within 8 tiles and falls by 4 with none. At 100 the town is integrated. At 0 it rebels back to its former ruler with 3 militia, which can revive a defeated player.
- **Defeat and victory:** a player with no Town Hall is defeated. The last player standing wins.
- **AI kingdoms:** a utility-driven controller that thinks every 1–4 s by difficulty and acts only through validated commands, with no extra resources.
  - **Economy:** tunes gathering priorities and trains workers only while food allows.
  - **Construction:** staffs its own sites with builders, follows a build order, and expands with watchtowers when cramped.
  - **Army:** trains a mixed army.
  - **Defence:** answers intruders with its whole army.
  - **Attack:** after a peace period it attacks the nearest rival seat, retreats when the wave falls below 35%, and waits for a stronger army before the next one.

  Its known limitation is that it sees the whole map until fog of war exists.

## 4e. Civilization rules (Phase 6)

- **Ages:** advancing is studied at the seat. It needs resources (paid when it starts and refunded if cancelled), population, buildings (with minimum tiers) and a number of completed research. Ages gate building types (`age`), units (`requiresAge`), research (`age`) and building tiers: tier N needs age N.
- **Research:** each item has one building, a cost, a duration, prerequisites and effects. A building researches one item at a time. Effects are summed into per-player modifiers that systems read: gather rate per resource, carry capacity, crop growth, storage, building health, tower attack, training speed, unit stats per unit or tag, and spell unlocks. Health bonuses also apply to existing units and buildings.
- **Production:** building tiers may produce resources per minute, accounted exactly and capped by storage. The Town Hall (1) and the Basilica (2–3) produce Royal Influence, and the Basilica and the Collegium Tower produce mana.
- **Magic:** spells are unlocked by research, cost mana, have cooldowns, and must be cast within range of a source building or unit.
  - **Blessing:** heals your units in an area.
  - **Arcane Volley:** magic damage to enemies in an area; magic resistance counters it.
  - **Ward of the Seven Rivers:** your buildings take 50% less damage for 30 s.
  - **Golden Harvest:** advances a growing field; it can't hurry dormant crops.
- **Creatures:** wild creatures belong to no player and are spawned from the homeland's ecosystem at least 16 tiles from any start.
  - **Temperaments:** passive, skittish (flee), territorial (fight back), predator (hunt nearby units) and guardian (defend a lair). All turn back at their leash range.
  - **Hunting:** workers hunt huntable game, and the carcass leaves game (food) or hides (leather) to gather.
  - **Targeting:** soldiers and towers engage predators automatically but leave other wildlife alone unless ordered.
  - **Sacred griffin:** killing it costs a human kingdom 20 Royal Influence.
  - **Regrowth:** every 2 minutes, a species below its original numbers breeds one young.
- **AI:** advances ages when ready, upgrades its seat for the Kingdom age, and researches once a barracks stands, keeping a reserve of 100 of each resource spent.

## 4f. Diplomacy and politics (Phase 7)

- **Hostility:** comes only from diplomacy. `isEnemy(a, b)` is true when the pair is at war; wild creatures are hostile to everyone. Combat targeting, towers, spells, breaching, captures, AI defence and attacks, and raids all use it. Games start at war by default; a setup option starts them at peace.
- **Relations:** stored per pair:
  - stance: war, peace or alliance
  - truce timer: 180 s after peace
  - non-aggression pact
  - trade agreement
  - embargo timer: 600 s
  - directional opinion (−100…100)
  - losses, which drive war weariness

  Each player also has a reputation (0–100) and an overlord (−1 for none).
- **Acts of state:** declare war, propose a treaty, respond, send tribute, embargo, end a treaty, release a vassal.
  - Declaring war while bound by a truce, alliance, pact or vassal oath costs 30 reputation, and every other ruler thinks less of you.
  - Vassals cannot declare war themselves. They follow their overlord into war and pay 10% of their gold and food each minute.
- **Opinion:** drifts toward a target set by the relationship (war −40, alliance +35, trade +15, pact +10, same race +5, ± the other side's reputation). Reputation recovers by 1 a minute.
- **Rulers:** every kingdom has a ruler (title, name, house) with seeded traits: aggression, expansionism, honour, greed, diplomacy, caution and loyalty. AI temperament shifts aggression and expansionism.
- **AI answers:** the AI scores each proposal from strength ratio, war weariness, opinion, the proposer's reputation and its own traits, accepts at 40 or more, and gives a reason.
- **AI decisions:** every 10 s, an AI ruler:
  - offers vassalage when crushed, or sues for peace when losing or weary
  - joins allies' wars if loyal
  - declares war on the nearest weaker kingdom when ambitious (dishonourable rulers break treaties to do so)
  - proposes alliances against common enemies, trade and pacts
  - demands tribute from much weaker human kingdoms, and may declare war when refused
  - as a vassal, breaks free when it outgrows its overlord
- **Economy:**
  - **Marketplace:** shared prices in lots of 100 for food, wood, stone and iron. Buying raises a price 6%, selling lowers it 6% at a 70% spread, and prices drift back toward 100.
  - **Taxes:** gold per 10 inhabitants per minute (low 2, normal 5, high 10). High taxes stop new families settling.
  - **Trade agreements:** each partner earns 5 + distance/8 gold a minute while both have a marketplace and are not at war. Routes are drawn on the map.
- **Victory:** won when every other kingdom has fallen or serves you as a vassal.

## 4g. World expansion (Phase 9)

All twelve races and 144 kingdoms are playable, built from data rather than code:

- **Template + race overlay + homeland.** Valdoria's hand-authored civilization is the template. Each race has an overlay (`packages/game-config/content/races/*.json`) that renames, describes and restyles every one of the 22 buildings and 15 units, may change unit statistics (dwarves are slow and tough, elven longbows outrange everyone), and supplies its own racial resource, four spells, crops, ruler names, age names and sacred creature. Every kingdom then gains the **homeland trait** of its lore terrain (`content/homelands.json`: mountain holds mine faster, forest realms fell timber faster, steppe riders are swifter…). Building and unit *ids and roles* are shared, so the rules, the AI, saves and multiplayer apply to every race unchanged.
- **Built on demand.** `getCivilization(kingdom)` composes, validates and caches a kingdom the first time it is used; all 144 build in well under a second. Overlays must cover every template building, unit, spell and crop, and racial resources must belong to their race.
- **Racial mechanics are trait effects** applied like permanent research (`Mods`): humans train and build faster (Adaptability), elves cast cheaper and shoot further (Magical Amplification), dwarves have sturdier buildings, stronger towers and tougher armour (Rune Empowerment), orcs strike harder when wounded (Rage), beastfolk move faster and hunt better (Instinct Awakening), dragonkin are stronger but train slowly (Draconic Transformation), the undead need no food but suffer from magic (Death Resistance), demons hit harder at a higher upkeep (Corruption), celestials resist magic and slowly heal (Divine Empowerment), goblins train, build and earn gold quickly but are frail (Magical Ingenuity), trolls regenerate unless struck by magic (Regeneration) and abyssals cast cheaply and move quickly but are fragile (Reality Distortion). New effect kinds: `regeneration`, `upkeep`, `spell-cost`, `wounded-attack`, `build-speed` and the `speed` unit stat.
- **Native ecosystems by climate.** Five ecosystems (`content/ecosystems/*.json`: temperate, cold, arid, tropical, volcanic), six species each, with game, predators, territorial beasts and a lair guardian. A map spawns its climate's fauna plus the sacred creature of every race in the game; killing a race's sacred creature shames that race. The setup screen suggests the homeland's climate.
- **Mixed matches.** Rival AI kingdoms are drawn from every race or from the player's own, chosen deterministically from the map seed (`pickRivals`), so the server and every client build the same game.
- **Deferred:** distinct art and building footprints per race (the placeholders are shared), race-specific unit rosters beyond renamed roles, livestock and domestication, and per-kingdom culture beyond the homeland trait.

## 4h. Divine expansion (Phase 10)

Divine lore stays out of everything the browser loads. Gameplay and revelation are split:

- **Gameplay (simulation, public).** Rare **ancient sanctuaries** (about four in five 128×128 maps hold one; larger maps more), placed far from every capital and guarded by one of four **primordial creatures** (`content/primordial.json`). Once the guardian has fallen or strayed, any unit that reaches the stones claims the sanctuary's **boon** for its kingdom (twelve boons, applied like permanent research; once per kingdom per sanctuary). Very rarely (at most once per game, only for a kingdom in its third age or later, one chance in five per qualifying discovery) a discovery meets the **presence**: for 90 seconds no blow can be struck within 12 tiles of the sanctuary. Nothing else about it exists in the game data. Sanctuaries can also be placed by an authored scenario (`GameSetup.scenario`), which saves and replays like everything else.
- **Revelation (game server only).** `apps/server/src/chronicle.ts` is the only game code that reads `@aetheryon/lore/restricted`. In multiplayer the server's own game produces the discovery and the server sends a `chronicle` message to the discovering player. In single player the browser posts its save to `POST /chronicle`; the server replays it in slices, checks the claim against the replayed state (an altered save fails the checksum, a claim that never happened fails the state check), and only then narrates. Origins are allow-listed and calls rate-limited (6 per minute per address).
- **What is told.** A sanctuary reveals the Aevaryn, their writing and tongue, the order that raised it, and that their land lies beyond every map. The presence is never named: the sealed record is consulted only for its rules (a narrative trigger is required, power is never shown, it cannot be summoned), none of its facts are sent, and it has no codex entry.
- **Audit.** Every narration is appended to `CHRONICLE_AUDIT_FILE` (default `.data/audit/chronicle.log`) with source, kind, site, player, room and tick.
- **Secrecy checks.** A server test scans every source and content file the web app can bundle for the restricted names (the race, its land, its orders, the sealed being and his residence); the production bundle scan stays at zero.
- **Deferred:** accounts (so narration can be tied to a player rather than a save), a world-level map on which the hidden continent could one day be reached, and authored scenario content beyond sanctuary placement.

## 5. World data

Tiles are stored as parallel typed arrays (`Uint8Array` terrain, `Int16Array` elevation, `Uint8Array` fertility, deposits, owner…) indexed `y * width + x`, so a 512×512 map is a few MB and cache-friendly. Each terrain definition supplies movement cost, buildability, visibility modifier, defence bonus, hazard and water flags. Per-tile values (elevation, fertility, magic, deposits, owner) live in the arrays.

Map generation is seeded: layered value noise gives elevation, moisture and temperature; a climate setting shifts temperature and moisture; thresholds pick the terrain. Deposits follow terrain (stone and iron near hills and mountains, gold rare, wood in forests, fertile soil on grassland). Generation then **validates**:
- starts lie on a large connected walkable landmass,
- each start has a buildable area for the Town Hall plus room to grow,
- each start has wood, stone and fertile land within a fixed radius (the generator adds deposits if the noise did not provide them),
- player and AI starts are far apart.

Autotiling uses 4-neighbour bitmasks (same-terrain neighbours) so renderers can draw shorelines and terrain edges. Later, art replaces the edge strips with 16- or 47-tile transition sets.

## 6. Rendering

- PixiJS v8 with WebGL. Terrain is baked per **32×32-tile chunk** into a texture once. Chunks outside the viewport are hidden (viewport culling).
- Layers: terrain → deposits → territory (later) → buildings → units → selection and hover overlays → fog (later).
- **Strict top-down orthographic camera:** no rotation, no perspective, no isometric projection. Zoom is a uniform scale.
- Assets resolve through a manifest (`assetKey → texture`). Missing keys fall back to clearly marked **placeholder** primitives, so approved art drops in without code changes.

## 7. Camera and input

| Input                 | Action                                                     |
| --------------------- | ---------------------------------------------------------- |
| Left-drag             | Box-select own units (soldiers preferred over workers)     |
| Double-click unit     | Select all own units of that kind on screen                |
| Ctrl/Cmd+1–9, 1–9     | Store / recall control group (press twice to jump there)   |
| Right-click           | Contextual: attack enemy, follow/guard own, gather, build, move; sets rally with a training building selected |
| Q / E / G             | Attack-move / patrol / guard (then click)                  |
| H / X / Z             | Hold position / stop / retreat to capital                  |
| Mouse wheel           | Zoom toward cursor (point under cursor stays fixed)        |
| W A S D / arrows      | Pan (speed configurable)                                   |
| Middle-drag, Space+drag | Pan                                                      |
| Screen edges          | Edge scrolling (toggleable)                                |
| Left-click            | Select entity, otherwise inspect tile                      |
| F                     | Focus selected entity                                      |
| C / Home              | Jump to capital                                            |
| Minimap click/drag    | Move camera                                                |
| Touch: one finger     | Pan; tap selects                                           |
| Touch: pinch          | Zoom                                                       |

The camera is clamped to map bounds with a small margin. Zoom ranges from roughly 4 to 64 pixels per tile, from close settlement detail out to regional overview.

## 8. Map levels

Planet → Continent → Kingdom → Settlement/Battlefield. Phase 1 implements the settlement level (primary gameplay). Higher levels reuse the same camera and chunk renderer with coarser tile semantics, and a shared persistent state store will keep progress when switching levels.

## 9. Persistence

Active simulation stays in memory. Because the simulation is deterministic, a game is fully described by its **setup plus the log of commands players issued** (commands the AI issues inside `step` are not logged; replay re-derives them). A save is `{ format, version, name, savedAt, player, setup, log, tick, checksum, integrity }`:

- `checksum` is `GameSession.checksum()` at the saved tick. Loading replays the log (`SaveLoader`, a slice per frame with progress) and refuses the save if the result differs: altered files or a different simulation build.
- `integrity` is a digest of every other field, so damaged files are rejected before replaying.
- `version` is `SIMULATION_VERSION`; bump it whenever a change makes old logs replay differently.

Single-player saves live in IndexedDB: five manual slots, an autosave every minute and on leaving the game, and export/import as a `.aetheryon.json` file. Multiplayer games are written by the server to `GAME_SAVE_DIR` (atomic JSON files, every 30 s and on shutdown) and restored on start. Replay costs ≈0.3 ms per tick (an hour-long game restores in roughly 25 s); periodic state snapshots can shorten this later. Postgres-backed persistent worlds come with accounts.

## 10. Multiplayer (Phase 8)

**Authoritative lockstep.** The game server (`apps/server`) owns the real game; clients send only commands.

1. A client sends `{ seq, command }`. The server ignores repeated or older sequence numbers (safe resends), applies a token-bucket rate limit (20 orders/s), refuses orders from fallen kingdoms, and validates the shape with a strict Zod schema (`packages/networking/src/protocol.ts`). The player index always comes from the connection, never the message.
2. Valid commands queue for the next tick. At the start of each tick the server executes them; the game rules accept or reject each one (rejections go back with a reason). If a command throws, the server rebuilds its game from the log so it never drifts from the clients.
3. The server steps the simulation (20 tps, drift-corrected) and broadcasts the tick's accepted commands `{ t, c }`.
4. Each client's `LockstepClient` applies batches in order at the server's pace (fast-forwarding when behind) and reports its checksum every 100 ticks. A mismatch or a missing batch makes the server send a snapshot (setup + log + tick), which the client replays: automatic resync.

**Sessions.** Rooms have 5-character codes, a host who sets the map and AI rivals, a ready check, and up to four kingdoms (two on 64×64). A seat belongs to a reconnection token, so a dropped player reconnects automatically (orders issued while offline are sent once the seat is reclaimed), and a reloaded page offers *Rejoin*. The game continues while anyone is connected, pauses when everyone is away, and the room closes after 30 minutes without players.

**In the browser** the renderer takes a `SimulationDriver`: single player executes directly on the local clock; multiplayer submits to the server and advances on its batches. The HUD reads the local seat from the store instead of assuming player 0.

**Deferred:** interest management (every client holds the whole game, so hidden information waits for fog of war), accounts in place of tokens, NestJS hosting of the room logic (it is framework-independent), and spectators.

## 11. Phased plan

| Phase | Scope | Status |
| ----- | ----- | ------ |
| 1 Core rendering | Pixi canvas, top-down camera, terrain grid, zoom/pan/edge/keys/touch, seeded map gen, tile + building selection, minimap, Valdoria start | ✅ |
| 2 Construction | placement preview/validation, footprints, rotation, costs, timers, builders, queued sites, A* walking, upgrades, cancel, demolish, repair | ✅ (relocate and capture deferred to Phase 5) |
| 3 Economy & farming | gathering state machine, drop-offs, storage limits, depletion and regrowth, farms with seasons and crops, training, food upkeep, starvation, natural growth, auto-assignment | ✅ (livestock, markets, trade and taxation arrive with Phases 6–7) |
| 4 Military | 12 Valdorian units, barracks/range/stables/tower recruitment with tiers and rally points, drag-box/double-click/control-group selection, move/attack/attack-move/patrol/hold/guard/follow/stop/retreat, real-time combat (melee, projectiles, splash, healing, counters, crits), flying, separation, 5 formations, scripted raids | ✅ (flow fields, morale and flanking deferred; see 4c) |
| 5 Invasion & defence | drag-built palisades and stone walls with connecting segments, owner-only gates with locking, arrow towers with ammunition, wall breaching, rams and catapults, settlement capture with territory and buildings, occupation loyalty and rebellion, defeat and victory, AI kingdoms | ✅ (moats, traps, magical barriers and fog of war still to come) |
| 6 Civilization | five ages (I–III fully playable), 17-item research tree across six categories with live effects, Royal Influence and mana production, Valdoria-only Basilica and Royal Court, four kingdom spells, eight native creature species with hunting, predators, a lair boss, a sacred griffin and herd regrowth; AI uses ages and research | ✅ (tiers IV–V art and content, livestock and domestication still to come) |
| 7 Grand strategy | diplomacy (war, peace, alliances, pacts, trade, tribute, vassals, embargoes), AI rulers with traits, reputation, market, taxes | ✅ (regional maps still to come) |
| 8 Multiplayer | Socket.IO game server, lobby and room codes, authoritative lockstep with command validation, rate limits and duplicate protection, checksum resync, reconnection, server-side persistence, local save slots and autosave | ✅ (interest management, accounts and spectators deferred) |
| 9 World expansion | all 12 races and 144 kingdoms playable: race overlays (names, looks, stats, racial resource, spells, crops, rulers, sacred creature), racial mechanics as traits, homeland traits from lore terrain, five climate ecosystems, mixed-race matches in single player and multiplayer | ✅ (per-race art, footprints and unique rosters deferred) |
| 10 Divine expansion | ancient sanctuaries with primordial guardians and boons, the once-per-game presence and its stillness, server-verified narration from restricted lore, audit log, secrecy tests | ✅ (accounts and a reachable hidden continent deferred) |

## 12. Risks

| Risk | Mitigation |
| ---- | ---------- |
| Non-determinism (float drift, iteration order) | integer math, ordered iteration, PRNG port, replay-equality tests |
| Pathfinding cost with large armies | flow fields per destination, hierarchical grid, path cache, budgeted per tick |
| React re-render storms | Pixi owns the frame loop; Zustand updated only on change, throttled |
| Scope explosion (144 civilizations) | one complete civilization (Valdoria) before any other |
| Asset volume and top-down consistency | placeholder fallback, manifest-driven art, top-down gameplay presets separate from concept presets |
| Large maps | chunked baking, culling, typed arrays; streaming chunks for >512 |
