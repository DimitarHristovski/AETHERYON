# The Anomaly's Empire — campaign architecture

The campaign turns Aetheryon from match-based play into one living planet: twelve known continents whose 144 kingdoms already exist at full historical scale, which the player enters to found and grow an empire. This document records what exists, what is missing, the data model, the phase plan and the risks. Gameplay rules stay in engine packages, never in React.

## Decisions (December 2026)

| Topic | Decision |
| --- | --- |
| Player role | The player is **Vael'Unar** by name and title. His name and titles are published as `sovereign` in the public lore (unsealed in Phase 2); his power, origin, age, domain and residence, the people he comes from, their land and their orders stay sealed and server-only. The secrecy scans check exactly those. |
| "2.5D" | A **top-down camera with depth**: relief shading, shadows, layered roofs and towers, elevation, depth sorting and animation. No isometric or tilted camera, so the top-down art presets stay valid. |
| Server | **One persistent world per player**, hosted by the game server; AI kingdoms keep running while the player is away. |
| Modes | **The campaign is the main mode**: one zoom from orbit to the ground of any land (December 2026). Skirmish and multiplayer matches remain as a side option (*Skirmish* in the menu). |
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
5. **Territorial conquest** — ✅ the field army invades neighbouring territories season by season; conquered land is occupied (people and buildings kept) and either garrisoned or integrated; integration brings its peoples' buildings and units to the empire (see below). Still to come: leading an assault in person on the settlement map.
6. **Established world simulation** — ✅ aggregated kingdom economies, armies and trade routes on the territory graph; wars between the kingdoms; borders that move; the world lives on while the player is away (see below).
7. **Large-scale civilization** — ✅ ages, professions, health and loyalty of every territory's people; the empire's people born, dying and migrating season by season; districts for towns, cities, metropolises and megalopolises; sieges taken ring by ring of districts (see below).
8. **Imperial administration** — ✅ governors drawn from each territory's peoples; standing orders for a territory or a whole province; automatic appointment; supply depots, supply lines and granaries for the field army (see below). The capital's own settlement keeps its economy automation (auto-assignment and priorities).
9. **Planetary conquest** — ✅ harbours and landings across the oceans; titles on the road to dominion and victory as Sovereign of Aetheryon; events that sweep continents; the great coalition (see below).
10. **Divine systems** — ✅ rare encounters in the empire's lands; ancient sanctuaries that grant boons and are revealed by the server; the watchers' answer to the empire's rise (see below).

## From orbit to the ground

The campaign is one continuous view. Zooming in on the planet past its closest view (or the zoom-in button there, or *Go down* on a territory's panel) goes down to that territory at ground level. Zooming out past the ground's farthest view (or *To the planet*) rises back to the planet above it.

- **The capital** is played as before (`settlementPlan`, raised from the empire as founded).
- **The empire's other lands** are played too. Each is raised from its own data the first time (`groundPlan(world, territory, "play")`: its town as it stands, shared among its peoples, its workers, scouts and garrison, and its creatures), and kept on the game server with its own verified save (`/campaign/:id/settlement/:territory`). Peoples the empire has integrated join it by `adopt-culture`, as in the capital.
- **Anyone else's land** is watched: the same plan run by the kingdom that holds it now (the AI rules it), with the land's creatures, while every order is refused. Nothing is saved, so the land is the same each time it is visited.
- The ground fades in on the way down. The planet comes back above the land just left.

## One continuous world: the 3D globe

With the 3D view on (the default), the planet is a 3D globe (`rendering-engine/src/planet3d.ts`), and there is one camera from orbit to the ground:

- **Land in tiles** (`globe-terrain.ts`): the globe is a cube-sphere whose six faces are quadtrees of terrain tiles that split as the camera comes near. The deepest level (16) has tiles about 0.7 km across with vertices about 22 m apart, built within a few milliseconds each frame, nearest first, and freed when long unseen. Every tile samples one terrain model:
  - the world's elevation (sea below zero, land up to about 7,800 m);
  - ridged mountain ranges where the land is high, rolling hills everywhere and finer roughness down to a couple of hundred metres (each tile computes only the detail its vertices can show);
  - valleys carved along the world's rivers.

  Relief is exaggerated ×40 from orbit, easing to ×1.5 near the ground; skirts hide the seams between levels.
- **On the surface**: biome colours with rock on steep slopes, snow on high ground and towards the poles, and beaches at the shore. The sea is deep or turquoise over the shallows, with surf and the sun's glint. Fine detail fades in as you descend. The coast comes from the map at a distance and from the terrain itself up close. Borders, kingdom colours, ownership states, overlays, selection and hover come per pixel from the region-id textures and fade as you reach the land.
- **The sky**: black space with stars, the twin suns, the moons and the sister worlds from orbit; clouds and the atmosphere thinning as you come down; a blue sky and haze towards the horizon near the ground.
- **The ground set into the globe**: coming down below about 2,500 km over a territory, the campaign opens its living ground (`openGround`: the empire's lands from their saves, anyone else's to be watched) and the globe sets it into the surface at true scale, 12 m a tile (about 1.5–2.3 km across), at the territory's own town. Its people, soldiers and animals live on whether or not you are down there.
- **The whole territory is ground**: the town's map is the played part of land that goes on all around it. The land around streams in in chunks of 64 tiles about the camera (out to about 4 km, woods within about 2.5 km), nearest first within a few milliseconds a frame, and is let go behind you; the globe's tiles are cut away under the town's map and under the streamed land. That land is the globe's own terrain at its exact height (curving away below the town's flat frame, so it meets the globe's tiles without a step), coloured by the world map's biomes (blended where cells meet) and filled with what lives there (within about 2.5 km of the camera):
  - woods as the biome has them (forests and jungles dense, tundra and snowfields with scattered conifers, steppe and desert open), shrubs and bushes, rocks and the odd great boulder;
  - hamlets where people live (the chance from the territory's people per cell): a ring of houses about a green, ringed by furrowed fields draped over the land;
  - herds grazing the open land in the biome's beasts (sheep, deer, reindeer, antelope), and now and then an old ring of standing stones. The map's own edge eases into it over the first few dozen tiles. The camera may travel up to 480 km from the town, and crossing into another territory opens that land's ground (at its own town) without lifting off.
- **The minimap on the globe** shows the land about the camera (about 12, 49 or 197 km across, with + and −) from the globe's relief and the world map's biomes, hill-shaded, with sea and territory borders, and the town's map outlined in it. A click anywhere travels there.
- **Depth near the ground**: three's logarithmic depth works out `1.0 + depth`, which in the globe's units (a tile is about 4×10⁻⁷ of the radius) rounds depth to about a third of a tile. The globe renderer scales depth by 10⁶ first (the same range to the far plane), so roofs, walls and fields no longer flicker into one another.
- **Town maps in the world's biomes**: a territory's map is generated with its biomes from the world map and their shares (`groundBiomes`; map-engine `MapConfig.biomes`), so a snowfield's ground is snow with conifer woods and frozen lakes, a desert's sand, a jungle's jungle and swamp. Hills and mountains, water and shores still come from the map's own relief. Grounds saved before this keep their climate-only map (the server accepts their setup without biomes).
- **Landing and rising**: below the lowest map view, anywhere in the territory, the same camera becomes the RTS camera over the town (`groundControls`). The game's controls appear over the globe, and clicks, boxes, orders, placement and keys act on the ground (`ground-input.ts`, through the shared controller). Zooming out past the ground's farthest view lifts the camera back into the map view and up towards orbit. The empire's lands are saved on rising, on flying off and every minute.
- **Precision**: everything is placed relative to its own origin (tiles about their centres, the ground in its own scaled frame), and the whole planet is drawn shifted so that the town set into it sits at the origin of the rendered world (a floating origin). Coordinates near the town are therefore small and exact, rather than about 2 m precise as they would be near the planet's radius of 1. The town casts sun shadows on the globe, and the ground's models are tone-mapped as in the standalone view.
- **Going down on purpose**: *Go down* on a territory (or scrolling past the lowest view) flies the globe down to that territory, opens its ground at its town and lands there, framed on the town centre. Dragging or scrolling out on the way cancels the flight.
- **Tests** (`rendering-engine/test`, run in Node without a GPU) cover the cube-sphere and its tiles, the terrain model, tile selection, the ground layer with real sessions (models for every entity, falling bodies settling, collapse into debris, arrow arcs, picking at any scale, the land around streaming in and out about the camera with its woods, the camera roaming past the map), the camera rig, the procedural models and the shared controller.
- The 2D planet and ground remain available with *3D view* off; the standalone 3D ground view is still used for skirmishes and multiplayer matches.

## The ground in 3D

The ground view is drawn in 3D by default (`rendering-engine/src/renderer3d.ts`, three.js); the 2D top-down view remains a setting (*3D view* under Settings).

- **The world**: terrain height comes from the map's elevation (230 m to a unit), with water beds below a moving water surface. Ground is coloured by terrain, with rock on steep slopes, snow on high ground and each kingdom's land faintly tinted. A physical sky, a sun with soft shadows that follow the view, hemisphere light and distance fog complete it. Forests (conifers in the cold, broadleaf elsewhere, swaying in the wind), rocks, ore, gold, glowing crystals and herbs stand on their deposits.
- **Models** (`models3d.ts`), all procedural, so there is no downloaded or generated art:
  - each building category has its own shape (halls with keep towers, ridge-roofed houses, fields in rows with a barn, wells, market stalls, forges with glowing chimneys, naves with domes and spires, mage towers, barracks with banners, lumber yards, quarries and mines, storehouses), in its race's walls, trim and roofs;
  - walls join their neighbours, with gates and towers;
  - units are figures in their owner's colours, with tools, spears, bows, staves, shields, helmets, horses or siege wheels;
  - animals are four-legged beasts (with horns where they have them) or winged birds;
  - buildings under construction rise from the ground under scaffolding.
- **Animation and visual physics**: legs walk, wings beat, arms swing in a fight, fliers bob in the air. Arrows and bolts fly true arcs, and spent arrows drop. The fallen topple and lie still. Destroyed buildings collapse into tumbling debris and dust under gravity, bouncing on the terrain. All of this is for the eye only: the simulation stays exact, so saves and replays still verify.
- **Control**: the same rules as in 2D (`controller.ts`, shared): click and box selection, double-click for all of a kind, right-click orders, targeted commands, building and wall placement with a green or red ghost, control groups and the same hotkeys. The camera pans (keys, screen edge), zooms smoothly, and turns and tilts (middle-drag or Alt+drag, `[` and `]`). Zooming out past its farthest view still rises to the planet.
- **Richer towns**: towns are raised with walls by size and purpose (stone walls, gates and towers for cities; a palisade and gate for towns and military posts), temples, mage towers, watchtowers and archery ranges where the land has them, outlying villages of houses, a farm and a well, and half again as much wildlife (more in creature habitats and empty country, less around great cities).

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

## Conquest (Phase 5)

`packages/world-engine/src/conquest.ts` holds the rules; the browser previews with them and the server applies them and rolls the dice (`POST /campaign/:id/act`).

- **Seasons**: the planet advances a season at a time when the player ends one. A season collects taxes (integrated people pay 0.03 gold each, occupied people 0.02 when integrating and 0.05 when garrisoned), pays the army (0.4 gold per soldier) and any tribute, pays for integration (0.01 gold per occupied person plus 10 for each territory), and raises recruits by military policy (levies the most). The army can grow only to 1% of the integrated people plus 40; gold hires more soldiers (15 each) within that limit. An unpaid army loses a tenth of its soldiers to desertion.
- **The field army** begins as the founding's recruits and marches once a season (twice from 400 soldiers), always against a territory bordering the empire. Defenders are the garrison and a tenth of the local recruits, plus a share of the crown's standing army for crown land (three times as many at a royal capital, 40% more at a province seat). Fortified, military and walled places fight better, and so do superpowers and great armies. The odds follow the ratio of strength (r² / (r² + 1)); losses are shown before marching.
- **Occupation**: a conquered territory keeps its people and its buildings (a defended one loses a tenth of them in the assault) and pays spoils. Taking a crown's land means war with that crown.
- **Garrison or integrate**: a garrisoned territory pays more and stays calmer but never joins the empire. Integration costs gold and takes seasons, faster with loyalty, appeal and pluralism and slower for populous land. When it completes, its peoples join the empire, and every people with at least a tenth of its population joins the empire's **cultures**.
- **Unrest and loss**: occupied land grows restless; the army suppresses it in proportion to the occupied people it watches, and a garrison more so. From 60 unrest a territory may revolt each season. Crowns at war try to take back what was theirs, more likely against a thin army.
- **The capital and new peoples**: the capital's settlement is always raised from the empire as founded (`origin`), so conquests never invalidate its saves. Peoples who join through integration enter the capital with the `adopt-culture` command, and the server accepts a capital save only if every people it adopts has really joined the empire. The command is refused in multiplayer.
- **The map** paints integrated land in the empire's colour and occupied land in a paler shade with its own border. The empire panel shows the army, the season's forecast, wars, conquests and a chronicle of the last 40 events.

## The living world (Phase 6)

`packages/world-engine/src/politics.ts` holds the rules. Each campaign keeps its own world state (`politics`): only what has changed since generation (who controls each territory that has changed hands, every kingdom's treasury, army, stability and war weariness, the wars, the trade routes and the last 80 events), about 35 KB after 40 seasons. A season of the whole planet takes about 30 ms.

- **Economies**: each kingdom taxes the people it rules now (more when stable), earns from trade and pays its army (0.2 gold per soldier). Recruits refill the army towards its strength at the start, scaled by the people it now rules; an unpaid army melts away and costs stability. Stability settles back towards its original level, less a point a season for each war.
- **Trade** runs between kingdoms whose territories touch and who are at peace. A route's value grows with both peoples (merchant powers more), and each kingdom keeps its four best routes. War closes trade at once.
- **War**: a stable, rested kingdom without a war may declare one on a neighbour whose army is at least 30% weaker. Great armies and ancient superpowers are the most ambitious, merchant powers less so, and realms in civil war or famine never. Each season the attacker strikes at up to two of the defender's border territories, weakest first; the odds follow the armies (a² / (a² + d²)), and both sides lose soldiers. The defender may retake the last territory it lost. Taking the defender's royal capital ends the war in capitulation. Wars end in peace at 60 war weariness or after 12 seasons, and the land taken is kept. At most 14 wars burn at once.
- **Free land and revolts**: kingdoms at peace annex unruled neighbouring land (free, abandoned or in revolt). A kingdom whose stability falls below 25 may lose a territory to its own people.
- **The player's empire**: the kingdoms never take the empire's land; the empire's own wars are fought by the conquest rules. Invasions, defences and counter-attacks use who holds each territory now and the crowns' current armies, so a frontier that changed hands is defended by its new master.
- **Time**: the world moves a season whenever the player ends one, and while the player is away it lives a season every hour (up to 36), so the kingdoms keep running when no one is playing. The server rolls every die with the campaign's secret salt.
- **On the planet**: territories that changed hands are painted in their new kingdom's colour and marked occupied, or marked in revolt; trade routes are drawn as gold lines between the kingdoms' heartlands and wars as red lines (*Trade & wars* toggles them). The planet panel lists the wars, the richest routes and the news; each kingdom's panel shows its treasury, army, stability, war weariness, gains and losses, enemies and trading partners as they stand now.

## The people and their cities (Phase 7)

`packages/world-engine/src/demographics.ts` holds the rules.

- **Every territory's people** (derived, the same each time): ages by race (long-lived elves, dragonkin and celestials have few children; goblins and orcs many; the undead are raised, not born); livelihoods from the land and the town (farmers on fertile land, miners in mining regions, artisans, merchants and labourers in cities, soldiers from the garrison, clergy at religious centres, scholars where magic is strong, nobles in capitals); health from fertility, crowding, rivers, shrines and temples, famine and volcanic air.
- **The empire's people** are tracked for each of its territories (`realm.demography`): every people's count and loyalty, the three age bands and health. Each season:
  - births and deaths come from health and each race's birth rate;
  - children grow up, adults grow old and elders die;
  - health drifts towards what the land and the times allow (lower under occupation, unrest and an empty treasury), and below 35 plague may strike;
  - loyalty drifts towards the empire's loyalty, adjusted by policy (pluralism and tolerance favour minorities, imperial unity the majority, local autonomy everyone; occupation costs 25), and a people below 30 loyalty emigrates;
  - neighbouring peoples arrive, drawn by the empire's appeal, ten times as many when they flee war or revolt.

  The empire's population and its conquests' populations follow the people. Integration now brings in the people as they are at the time, migrants included.
- **Districts**: each town's, city's, metropolis's and megalopolis's districts (from 2 up to 60) are generated from its data: the keep, citadel or royal palace; residential wards, outskirts, slums in the great cities, docks by water; market, guild, temple, arcane and noble quarters; and the garrison. Each district has its name, its ring (outer wards, inner city, citadel) and its people.
- **Sieges**: a city (tier 4 and up) falls ring by ring. Each assault meets one ring's share of the defenders: the outer wards hold 30%, the inner city 35% behind walls (+20% to their quality) and the citadel 35% behind stronger walls (+40%). The city is conquered only when its citadel falls. A siege holds as long as the army assaults at least every other season; otherwise it is lifted and the rings are lost.
- **On the planet**: a territory's panel shows its districts ring by ring (with any siege) and its people: ages, health, livelihoods and, under the empire, each people's count and loyalty. The empire panel sums them up with last season's births, deaths, arrivals, departures and plague.

## Administration (Phase 8)

`packages/world-engine/src/administration.ts` holds the rules; the server applies the actions (`appoint`, `dismiss`, `orders`, `auto-appoint`, `depot`).

- **Governors**: each season three candidates come forward in every territory of the empire, mostly from its main people and sometimes from a minority. They are named in their people's style from the civilization's ruler names and houses. Each has administration, martial skill and stewardship (0–10), loyalty and a salary (3–18 gold a season).
  - **Administration** raises taxes (+3% a point) and speeds integration.
  - **Martial skill** lowers unrest and raises recruits.
  - **Stewardship** improves health and harvests.
  - A governor of the land's own main people calms it further.
  - **Loyalty** drifts towards the empire's and their own people's, and falls when salaries go unpaid. Below 25 a governor skims a tenth of the territory's taxes; below 10 they may defect, leaving unrest behind.
- **Standing orders** for a territory, or for all of the empire's territories in a province:
  - *Taxes*: +20% taxes, a little unrest.
  - *Harvest*: a third more food and better health.
  - *Order*: unrest falls faster.
  - *Levies*: half again as many recruits.
  - *Integration*: occupied land joins faster.
  - *Balanced*: no single aim.
- **Automatic appointment**: when ordered, every vacancy in a territory of at least 2,000 people is filled each season with the ablest candidate (smaller lands do not repay a salary).
- **Supply**: integrated land and supply depots feed the army. A depot costs 200 gold and 15 a season, with one allowed per four territories (plus one). An assault one step from supply is at full strength; each step further weakens the army by 10% (at most 50%, also when no supply line reaches it). A siege more than two steps from supply costs 4% of the army each season.
- **Granaries**: the army eats a measure of food per soldier each season. The empire's farmers, herders and fishers fill the granaries by their numbers, health, governors and orders, with occupied land requisitioned at half. Empty granaries cost 8% of the army.
- **On the planet**: each of the empire's territories shows its governor or candidates, its standing orders (for it or its province) and its supply, with a button to build a depot. The empire panel shows governors and salaries, depots, the granaries and last season's administration. The invasion card warns when the army would fight far from supply.

## Planetary conquest (Phase 9)

- **Across the oceans** (`naval.ts`): the continents are parted by wide seas, so armies cross them by ship. A harbour (300 gold, 20 a season; one plus one more for every six territories) on one of the empire's coasts lets its fleets reach any coast within 120 steps (about 7,600 km), enough to reach every continent. Shipping the army costs 2 gold a soldier, and it lands 25% weaker. Beyond the beach there is no supply until the land is integrated or given a depot.
- **The road to dominion** (`victory.ts`): shares are measured in the planet's people as the world was established. The titles, in order:
  - *Founder*
  - *Lord of Lands*: five territories.
  - *Prince*: a whole province.
  - *King*: a kingdom's royal capital taken; the kingdom is *humbled*.
  - *High King*: half the people of a continent.
  - *Emperor of the Seas*: land on three continents.
  - *Sovereign of Aetheryon*: half the planet's people, with land on all twelve continents. This is victory. The campaign records the season, shows a banner once, and lets the player rule on.

  Titles are checked at the end of each season and never lost once earned.
- **Campaign events** (`events.ts`), rolled by the server at the start of each season:
  - a bountiful harvest or a great plague sweeping a whole continent (granaries, treasuries, health, armies and stability);
  - omens in the sky of the twin suns: a moon crossing Solenne, welcomed by pluralist and tolerant empires, feared under imperial unity;
  - a gold rush in one of the empire's lands;
  - sea raiders on its coasts;
  - succession crises in the kingdoms.

  Each is written to the empire's chronicle and the world's news.
- **The great coalition**: when the empire rules 3% of the planet's people or has humbled two kingdoms, its three strongest neighbours swear a coalition against it. They go to war with the empire, and their armies strike at occupied land on their borders half again as hard.
- **On the planet**: the empire panel shows the road to dominion (title, share of the planet's people against the 50% goal, continents held, the list of titles and the coalition). Coasts of the empire offer a harbour. The invasion card shows a landing's passage and penalty ("sail and land").

## Divine systems (Phase 10)

- **Rare encounters** (`world-engine/src/encounters.ts`, public): the first time the empire holds a territory with something old or strange in it, something happens, once:
  - ancient ruins yield relics (150–400 gold);
  - the archives of an abandoned civilization raise appeal and speed integration;
  - pilgrims at sacred lands and religious centres bring stability and loyalty;
  - old arms on an ancient battlefield bring volunteers;
  - one of the four primordial creatures guards a legendary habitat, costing soldiers but spreading the empire's fame;
  - a magical anomaly blesses or harms its people;
  - a forbidden region costs patrols and stirs unrest.
- **Sanctuaries and boons**: an ancient sanctuary (75 on the planet) grants one of the twelve public boons, always the same one for that sanctuary, applied across the empire:
  - faster integration, a harder-fighting army, more recruits;
  - longer supply lines and cheaper landings;
  - better health, more taxes, calmer occupied land;
  - fewer successful counter-attacks, weaker walls against the empire's assaults;
  - cheaper governors, larger granaries and harvests, an army that eats less.
- **What is revealed** (`apps/server/src/divine.ts`, server only, the second module besides `chronicle.ts` that reads `@aetheryon/lore/restricted`):
  - A sanctuary the empire truly holds is told as in single play: the people who raised it, their writing and tongue, the order, and the land beyond every map.
  - Once a sanctuary has been found, the titles *King*, *High King*, *Emperor of the Seas* and *Sovereign of Aetheryon* are each answered once by *the watchers*: glyphs cut into the capital's gate, strangers speaking the First Tongue on the empire's roads, a light beyond the charted sea, every held sanctuary shining at once.
  - These tell only of the watchers. Nothing reveals who or what the sovereign is, where he comes from or where he dwells; those facts stay sealed, and a test checks the narrations for them.
- **Delivery**: revelations are written by the server when an action or season brings them about, kept in the campaign (`revelations`, newest first, the last 50) and audited (`source: "campaign"`). The browser shows them in a dialog as they arrive and lists them in the empire panel with the boons and encounters. Their words exist only in the server's responses, never in the web bundle (the bundle scan checks this).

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
