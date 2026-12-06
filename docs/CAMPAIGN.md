# The Anomaly's Empire — campaign architecture

The campaign turns Aetheryon from match-based play into one living planet: twelve known continents whose 144 kingdoms already exist at full historical scale, which the player enters to found and grow an empire. This document records what exists, what is missing, the data model, the phase plan and the risks. Gameplay rules stay in engine packages, never in React.

## Decisions (December 2026)

| Topic | Decision |
| --- | --- |
| Player role | The player is **Vael'Unar** by name and title. His name and titles are published as `sovereign` in the public lore (unsealed in Phase 2); his power, origin, age, domain and residence, the people he comes from, their land and their orders stay sealed and server-only. The secrecy scans check exactly those. |
| "2.5D" | A **top-down camera with depth**: relief shading, shadows, layered roofs and towers, elevation, depth sorting and animation. No isometric or tilted camera, so the top-down art presets stay valid. |
| Server | **One persistent world per player**, hosted by the game server; AI kingdoms keep running while the player is away. Skirmish and multiplayer matches remain as separate modes. |
| Phase 1 scope | The living planet: hierarchy, data, navigation. |

## What already exists (reused)

| System | Where | Campaign use |
| --- | --- | --- |
| Lore: 12 races, 144 kingdoms, capitals, cultures, languages | `packages/lore` | Every kingdom, capital and subrace of the planet |
| Civilizations of all races and kingdoms (buildings, units, research, ages, spells, traits) | `packages/game-config` | Buildings and units each subrace contributes; homeland traits |
| Deterministic ECS simulation: construction, economy, farming, population, combat, walls, siege, conquest, occupation, diplomacy, AI rulers, market, magic, creatures | `packages/simulation` | Settlement-level play when a territory is opened (Level 5 simulation) |
| Settlement maps, terrain, pathfinding, top-down renderer | `map-engine`, `terrain-engine`, `pathfinding-engine`, `rendering-engine` | The territory/settlement view |
| Lockstep multiplayer server, persistence, verified chronicle | `apps/server`, `packages/networking` | Hosts the persistent world; narrates divine encounters |
| Save format with replay verification | `simulation/save.ts` | Settlement saves inside the world |

## What is missing (by phase)

1. **Existing world integration** — ✅ this phase: planet hierarchy, territories, settlements, populations, ownership, rulers, planet navigation.
2. **Founding the empire** — ✅ eligibility, willing supporters, political risks, the founding dialog and server-verified, persistent campaigns (see below).
3. **Construction and economy** — ✅ the capital opens as a settlement generated from its territory, with multiracial building and training and server-kept saves (see below). Still to come: processing chains (silver, copper, goods) and opening further territories.
4. **Military and defence** — ✅ invasions of the capital by its real enemies, defensive battles with persistent results, spike traps (see below).
5. **Territorial conquest** — invading neighbours on the territory graph, occupation vs integration, preserving captured buildings and peoples, cultural integration unlocking their buildings and units.
6. **Established world simulation** — aggregated kingdom economies, armies and trade routes on the territory graph; AI wars between kingdoms; borders that move.
7. **Large-scale civilization** — demographic groups (ages, professions, health, loyalty, migration), districts for cities, metropolises and megalopolises, multi-district sieges.
8. **Imperial administration** — governors and automation policies per settlement/territory/province, supply logistics for campaigns.
9. **Planetary conquest** — victory tracking, campaign-scale events.
10. **Divine systems** — Aevaryn reactions and rare encounters on the planet, extending Phase 10's verified chronicle.

## Founding the empire (Phase 2)

`packages/world-engine/src/founding.ts` holds the rules; the browser previews with them and the server verifies with them.

- **Support** for Vael'Unar in a territory comes from circumstance: who rules it (free, rebellious, contested or integrated), the crown's stability, distance from the throne, the size of the place (great cities stay bound to their crowns), civil war and famine, and each community's own temper (a stable per-territory value). Ancestry never enters it.
- **Paths**: *settlement* (empty land; 600 supporters arrive with him), *independent* (≥35% support), *rebellion* (rebels invite him; ≥40%), *contested* (≥45%) and *negotiated* (a frontier village or hamlet a stable crown cedes for yearly tribute; never a capital, province seat, military site or interior land). About one territory in five qualifies.
- **Assessment** for every territory: supporters by people, workers, recruits, political risk (low to severe, with reasons: hostile crowns, superpower or great-army neighbours, nearby garrisons, civil war, unwilling inhabitants), defences, connections and economic potential.
- **Identity**: name, capital, arms (division, field, charge, tinctures, using the lore's heraldry), banner and trim colours, government (4) and administrative, economic, military and cultural policies. Each choice changes the starting stability, loyalty, appeal to newcomers, treasury, food and recruits, shown before founding.
- **The empire starts** with the territory's people (supporters are its loyal core), buildings and resources; a negotiated founding owes tribute.
- **Server**: `POST /campaign` checks the seed and world version, regenerates nothing (the server keeps its planet in memory after the first use), re-runs the founding rules and stores the campaign in `CAMPAIGN_DIR` (default `.data/campaigns`). `GET` and `DELETE /campaign/:id` need the campaign's token (`x-campaign-token`); only its SHA-256 hash is stored. Origins are allow-listed and foundings rate-limited.
- **Map**: an *eligible lands* overlay coloured by path; the empire's territories painted in its banner colour with its own border.

## The capital (Phase 3)

- **From territory to settlement** (`world-engine/src/settlement.ts`): the map is seeded by the territory's id (so it is the same every time), sized by its population and given its climate and resource abundance. The empire's peoples become the player's **cultures** (the majority first; any people with at least 3% of the supporters). The town that already stands there is raised again, shared out among those peoples: houses in each people's style, farms, storehouse, market, smithy, barracks, mine or lumber camp, well. Workers, scouts and militia come from the empire's workforce and recruits; **each worker on the map stands for a work gang** (e.g. 1 worker ≈ 40 people).
- **Multiracial building** (simulation): a player has `cultures`; `place` and `place-line` take a `civ`, buildings remember their people, and each people's buildings train that people's units (a troll barracks trains Spear Warriors). The build menu has a tab per people. Prepared starts (`PlayerSetup.start`) raise standing buildings, resources and people deterministically, so saves replay exactly.
- **Persistence**: `GET`/`PUT /campaign/:id/settlement` with the campaign token. The server accepts a save only if its setup is exactly the settlement its own planet and the campaign's empire produce (no invented resources or buildings) and it replays to the checksum it claims. The capital autosaves every minute and on leaving.

## Defending the capital (Phase 4)

- **Who attacks** (`threatFor`): the crown the empire rebelled against; the crown that still claims a contested borderland; otherwise the most dangerous foreign neighbour (an ancient superpower or great army) when the founding risk was moderate or worse; otherwise outlaws of the surrounding lands (a negotiated founding keeps the peace with the ceding crown, but not with its outlaws). Hosts come from the edge facing their homeland on the planet.
- **How hard**: low/moderate/high/severe risk means 2/3/4/5 assaults (outlaws one fewer), the first 6 minutes after taking charge (outlaws 7), then every 5 minutes. Each wave is larger and better armed (spearmen, archers, men-at-arms, cavalry, then a battering ram from the third and a catapult from the fifth), in the invader's own people's units.
- **Simulation**: off-map players (`PlayerSetup.external`) have no town on the map, are at war with everyone on it, are not run by the AI and never count toward defeat or victory. `GameSetup.invasions` schedules waves with a warning (60 s); a wave is *repelled* when its last soldier falls. If the seat falls, the settlement is captured as in any siege and the empire's capital is lost.
- **Traps**: the spike pit (named and styled for every people: thornsnare, rune pitfall, bone pit…) is passable; the first enemy ground unit to step on it takes 45 damage and the trap is spent.
- **The campaign remembers**: every verified capital save updates the campaign's record (buildings, people, soldiers, assaults repelled, the next assault, fallen or not), shown in the empire panel with the threat. A fallen capital can be raised anew from its territory (its history is lost). In the capital a clock counts down to the next assault.

## Data model

Generated deterministically from a seed by `packages/world-engine` (`generateWorld`), so geometry never needs storing; only change is persisted.

```
World ─ config (seed, grid size, scale targets)
  cells (typed arrays, one per planet cell; wraps east–west):
    biome · elevation · river · continent · kingdom · province · territory
  continents[12]  { name, race, kingdoms[], population, centre }
  kingdoms[144]   { lore slug/name/subrace/race, continent, capital {name, territory},
                    government, ruler {title, name, house}, dynasty, power, population,
                    wealth, army {standing, reserves}, stability, age, identity[], provinces[] }
  provinces[~2,000] { name, kingdom, territories[], seat, population }
  territories[~40,000] {
      name, province, kingdom, continent, cells, areaKm², centre,
      biome mix, elevation, fertility, magic, coastal, river, climate,
      population, tier, settlements[] {name, tier, population, seat, districts}, villages, hamlets,
      groups[] {subrace (by ancestral kingdom), race, share},
      workforce, recruits, garrison, buildings{}, resources[],
      classes {natural, economic, military, special, population},
      advantages[], disadvantages[], strategicValue,
      ownership {original, sovereign, controller, state}, neighbours[] }
```

Ownership states: integrated, independent, contested, rebellious, occupied, abandoned, vassalized, allied (control and sovereignty are separate fields). Settlement tiers 0–VI follow the specification (Wilderness → Megalopolis); the royal capital is a designation, not a tier.

**Persistence plan (Phase 2 onward).** The seed regenerates everything static. The server stores only *deltas* in PostgreSQL, indexed by id: territory ownership and control, population group changes, settlement construction state, armies, wars, treaties, and the player empire. These are written in batches and on important events, never per frame. Settlement-level play keeps using the existing setup + command-log save format per territory.

## How the planet is built

1. **Continents**: twelve warped blobs placed by each race's climate (dwarves and undead toward the north, demons and abyssals far south, trolls and beastfolk near the equator); ridged noise raises mountain ranges; rivers run downhill to the sea. Two **families** of peoples share land: the Elder Realms (humans, elves, dwarves) and the Wild Clans (orcs, trolls, goblins); their continents lie side by side and may share land borders. The undead, demons, abyssals, beastfolk, dragonkin and celestials each stand alone, and their continents are scattered around the planet between the two families. Continents that are not of one family are parted by open ocean: land rises only where a continent's pull clearly exceeds every other family's, so the oceans between them run hundreds of kilometres wide (never less than fourteen steps, about 890 km; most are well over 1,500 km). Archipelagos and lone isles ring the coasts, within sailing reach of the mainland; each belongs to its nearest continent and its people.
2. **Kingdoms**: each lore kingdom is seeded where its terrain fits (mountain holds in the mountains, island realms on coasts), then spreads by a multi-source Dijkstra whose step cost is the land itself. Mountains, rivers and sea are expensive, so borders settle along them. Realms differ in strength, so some grow far larger.
3. **Homelands**: biomes are pulled toward each kingdom's lore terrain, strongest at its heart (Azharan's deserts, Ashenhold's ash plains).
4. **Provinces and territories**: the same growth inside each parent region, with targets of ~14 provinces per kingdom and ~20 territories per province.
5. **People**: populations are heavy-tailed (fertility, rivers and coasts, kingdom power) and normalised to the target; royal capitals of the twelve mightiest crowns are megalopolises. Settlements, resident subraces, buildings, garrisons, classifications, strengths and weaknesses follow. **Every continent begins pure of race**: a territory's peoples are its kingdom's subrace and kin subraces of the same race (more mixed in cities and borderlands); other races arrive only through conquest and migration. Islets that no kingdom of their own continent can reach sink rather than pass to another continent.

A full planet (2880×1440 cells of ~63 km: a circumference of ~182,000 km, a diameter of ~58,000 km and a surface of ~10.6 billion km², about twenty times Earth's; ~40,000 territories, ~1.1 billion inhabitants) generates in about 8 s, in a Web Worker in the browser.

## Planet view

`rendering-engine/src/planet.ts`: one full-screen quad drawn by a fragment shader.

- **Globe** (zoomed out): orthographic sphere with sunlight, atmospheric rim, stars; drag turns the planet.
- **Map** (zoomed in, ×0.9 to ×40): flat, wrapping east–west; drag pans, wheel zooms about the cursor.
- **The heavens** (public lore in `@aetheryon/lore/heavens`): Aetheryon circles a binary pair of suns, golden Solenne and the ember Vyr, which turn about each other. Both light the globe (a warm key light and a red fill), and the atmosphere glows on the sunward side. Three moons (Seren, Orrin, Lysa) orbit on tilted paths, passing in front of the planet and behind it; five sister worlds (Veyl, Caldris, ringed Ithrael, Morvayne, Nymeris) and eight named constellations fill the sky. The shader draws the suns, worlds and moons; space is otherwise transparent, so the constellations drawn behind it show through. All of this appears in the globe view only, and the planet inspector lists it.
- **Crisp borders at any zoom**: the shader compares region ids sampled a fraction of a screen pixel apart (kingdom borders always, provinces from ×1.4, territories from ×4).
- **Depth without tilting**: relief shading baked from elevation, smooth coasts from a land mask, shallows, surf, terrain detail that fades in as you descend, cloud shadows.
- **Animation**: drifting clouds and their shadows, swelling and glinting water, flowing river shimmer, a pulsing selection, twinkling stars, smooth camera flights.
- **Overlay**: continent, kingdom, province and territory names by zoom (collision-culled); settlement markers by tier with drop shadows; royal capitals as gold stars.

## Performance risks

| Risk | Mitigation |
| --- | --- |
| Generation cost | Typed arrays, precomputed per-cell costs, 64-bit Dijkstra keys (32-bit keys caused cascading duplicate expansions: 5 min → 3 s). Runs in a worker. |
| Planet memory | ~40 MB of cell arrays; textures 4 × 16.6 MB at 2880×1440 (within the 4096 texture limit of every WebGL device). Larger planets need tiling by continent. |
| 40,000 labels and ~30,000 markers | Laid out only when the view changes; zoom thresholds keep the visible set small; collision culling. |
| Simulating every kingdom in detail | Hierarchical simulation (planet → kingdom → province → territory), detailed ECS only for the active territory. |
| Persisting a living world | Deltas only, batched; seed regenerates the rest. |
| Mobile GPUs | Single shader pass; WebGL2 required for the planet view. |
