"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PlanetRenderer, PlanetView } from "@aetheryon/rendering-engine/planet";
import type { PlanetRenderer3D } from "@aetheryon/rendering-engine/planet3d";
import { useGameUi } from "@/game/store";
import { heavens } from "@aetheryon/lore/heavens";
import { NONE } from "@aetheryon/world-engine";
import { serverUrl } from "@/game/server";
import { count, ELIGIBLE_CODE, EMPIRE_SLOT, FOUNDING_PATHS, OCCUPIED_SLOT, PATH_LABEL, STATE_LABEL } from "./format";
import type { Act } from "./Conquest";
import { VictoryBanner } from "./Dominion";
import { RevelationDialog, type Revelation } from "./Revelations";
import { EmpirePanel, FoundingDialog, type Campaign } from "./Founding";
import { GroundView, openGround, saveGround, type GroundKind, type OpenedGround } from "./Settlement";
import { Inspector, type Selection } from "./Inspector";
import { STATE_CODES, STATE_COLORS } from "./planetData";
import type { CampaignWorld, WorldWorkerResult } from "./world.worker";

const WORLD_SEED = "aetheryon";

type Loaded = { world: CampaignWorld; planet: WorldWorkerResult["planet"]; centres: WorldWorkerResult["kingdomCentres"]; eligibility: Uint8Array; ms: number };
const CAMPAIGN_KEY = "aetheryon.campaign";

const button = "frame bg-stone-900/90 px-2.5 py-1.5 font-display text-[11px] tracking-widest hover:text-gold-bright disabled:opacity-40";

/**
 * The campaign's planet: explore the established world from orbit down to single territories.
 * The planet is generated in a worker; the renderer draws it; React shows the panels.
 */
export function CampaignView() {
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<PlanetRenderer | PlanetRenderer3D | null>(null);
  // Rising from the ground: the globe keeps climbing once it appears.
  const rising = useRef(false);
  // The territory's living ground set into the 3D globe as you come down to it, and whether the
  // camera is down on it (the game is then played on the globe itself).
  const opened = useRef<OpenedGround | null>(null);
  const opening = useRef<number | null>(null);
  const [landed, setLanded] = useState<OpenedGround | null>(null);
  // A territory chosen to go down to (its ground is opened at its town, then the globe lands there).
  const goingDown = useRef<number | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Selection>({ level: "planet" });
  const [hover, setHover] = useState<{ territory: number; x: number; y: number } | null>(null);
  const [view, setView] = useState<PlanetView & { mode: "globe" | "map" }>({ cx: 0, cy: 0, zoom: 0.5, mode: "globe" });
  const [political, setPolitical] = useState(true);
  const [query, setQuery] = useState("");
  const pointer = useRef({ x: 0, y: 0 });
  // The territory seen at ground level (the planet's renderer is unmounted meanwhile).
  const [ground, setGround] = useState<{ territory: number; kind: GroundKind } | null>(null);
  const inGround = ground !== null;
  // Where the planet view was, so rising from the ground returns to it.
  const lastView = useRef<PlanetView | null>(null);
  const [ready, setReady] = useState(false);
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [campaignNote, setCampaignNote] = useState<string | null>(null);
  const [founding, setFounding] = useState<number | null>(null);
  const [showEligible, setShowEligible] = useState(false);
  const [showLinks, setShowLinks] = useState(true);
  const [reading, setReading] = useState<Revelation[] | null>(null);

  // A campaign begun in this browser is kept on the game server; fetch it with its token.
  useEffect(() => {
    if (!data) return;
    const saved = localStorage.getItem(CAMPAIGN_KEY);
    if (!saved) return;
    const { id, token } = JSON.parse(saved) as { id: string; token: string };
    fetch(`${serverUrl()}/campaign/${id}`, { headers: { "x-campaign-token": token } })
      .then(async (res) => {
        const body = (await res.json()) as { ok: boolean; reason?: string; campaign?: { createdAt: string; empire: Campaign["empire"]; origin?: Campaign["origin"]; capital?: Campaign["capital"]; politics?: Campaign["politics"]; revelations?: Campaign["revelations"] } };
        if (body.ok && body.campaign)
          setCampaign({ id, token, createdAt: body.campaign.createdAt, empire: body.campaign.empire, origin: body.campaign.origin, capital: body.campaign.capital, politics: body.campaign.politics, revelations: body.campaign.revelations });
        else {
          localStorage.removeItem(CAMPAIGN_KEY);
          setCampaignNote(`Your saved campaign could not be loaded: ${body.reason ?? "unknown reason"}.`);
        }
      })
      .catch(() => setCampaignNote("The game server is not reachable, so your campaign cannot be loaded. Start it with pnpm dev."));
  }, [data]);

  // The empire's lands in its own colours; occupied lands in a paler shade, bordered apart.
  useEffect(() => {
    const r = rendererRef.current;
    if (!ready || !campaign || !r) return;
    // Borders the kingdoms' wars have moved, then the empire on top.
    const politics = campaign.politics;
    if (politics) {
      r.setOwners(
        Object.entries(politics.owners).map(([t, k]) => ({ territory: Number(t), kingdom: k, state: STATE_CODES.indexOf(k >= 0 ? "occupied" : "rebellious") })),
      );
    }
    const e = campaign.empire;
    const holdings = e.realm?.holdings ?? {};
    const occupied = e.territories.filter((t) => holdings[t]?.status === "occupied");
    const own = e.territories.filter((t) => holdings[t]?.status !== "occupied");
    const primary = parseInt(e.identity.colors.primary.slice(1), 16);
    const pale = [16, 8, 0].reduce((c, shift) => c | (Math.round(((primary >> shift) & 255) * 0.72 + 255 * 0.28) << shift), 0);
    r.setRealm(occupied, OCCUPIED_SLOT, pale, false);
    r.setRealm(own, EMPIRE_SLOT, primary);
  }, [ready, campaign]);

  // Trade routes and wars between the kingdoms' heartlands.
  useEffect(() => {
    const r = rendererRef.current;
    const politics = campaign?.politics;
    if (!ready || !r || !data || !politics) return;
    const at = (k: number) => data.centres[k]!;
    const top = Math.max(1, ...politics.trade.map((t) => t.value));
    r.setLinks(
      [
        ...politics.trade.map((t) => ({ ax: at(t.a).x, ay: at(t.a).y, bx: at(t.b).x, by: at(t.b).y, kind: "trade" as const, weight: t.value / top })),
        ...politics.wars.map((w) => ({ ax: at(w.attacker).x, ay: at(w.attacker).y, bx: at(w.defender).x, by: at(w.defender).y, kind: "war" as const, weight: 1 })),
      ],
      showLinks,
    );
  }, [ready, data, campaign, showLinks]);

  // The 3D globe opens the ground of the territory under the view as you come down to it, and puts
  // it away again (saved, if it is the empire's) when you fly off.
  const campaignRef = useRef(campaign);
  useEffect(() => {
    campaignRef.current = campaign;
  });
  useEffect(() => {
    const r = rendererRef.current;
    if (!ready || !r || !data || !campaign || !("setGround" in r)) return;
    const W = data.world.width;
    // A flight down that the player interrupted no longer chooses the land.
    if (goingDown.current !== null && !r.isGoingDown() && !r.isLanded()) goingDown.current = null;
    const chosen = goingDown.current;
    const t = chosen ?? data.world.cells.territory[Math.floor(view.cy) * W + Math.floor(view.cx)] ?? NONE;
    const close = (g: OpenedGround) => {
      void saveGround(campaign, g);
      r.setGround(null);
      opened.current = null;
    };
    if (chosen === null && view.zoom < 200 && opened.current && !r.isLanded()) return close(opened.current);
    // Down on the ground, crossing into another territory opens that land in turn (the camera stays down).
    const down = r.isLanded();
    if ((chosen === null && !down && view.zoom < 400) || t === NONE || opening.current === t || opened.current?.territory === t) return;
    opening.current = t;
    const kind: GroundKind = t === campaign.empire.founding ? "capital" : campaign.empire.territories.includes(t) ? "play" : "watch";
    // The whole territory is ground: its town stands at its own place in it, wherever the view comes down.
    const at = { x: data.world.territories[t]!.cx, y: data.world.territories[t]!.cy };
    openGround(data.world, campaign, t, kind)
      .then((g) => {
        if (opening.current !== t) return;
        const prev = opened.current;
        if (prev && r.isLanded()) void saveGround(campaign, prev);
        else if (prev) close(prev);
        opened.current = g;
        r.setGround({ session: g.session, driver: g.driver, player: 0, territory: t, x: at.x, y: at.y });
      })
      .catch(() => undefined)
      .finally(() => {
        if (opening.current === t) opening.current = null;
      });
  }, [ready, data, campaign, view]);
  // The empire's land set into the globe is saved every minute.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (opened.current && opened.current.kind !== "watch" && campaignRef.current) void saveGround(campaignRef.current, opened.current);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  /**
   * Goes down to the ground in a territory: the capital and the empire's other lands are played,
   * anyone else's land is watched. Without a campaign there is no empire to play, so every land is watched.
   */
  const descend = (territory: number) => {
    if (!data) return;
    if (!campaign) return setCampaignNote("Found your empire first: the ground opens to a sovereign.");
    // On the 3D globe there is no cut: fly down, open the land at its town and land on it.
    const r = rendererRef.current;
    if (r && "goDown" in r) {
      const t = data.world.territories[territory]!;
      goingDown.current = territory;
      r.goDown(t.cx, t.cy);
      return;
    }
    const kind: GroundKind = territory === campaign.empire.founding ? "capital" : campaign.empire.territories.includes(territory) ? "play" : "watch";
    setGround({ territory, kind });
  };
  const descendRef = useRef(descend);
  useEffect(() => {
    descendRef.current = descend;
  });

  /** Sends a campaign action to the game server and takes the empire it returns. */
  const act: Act = async (a) => {
    if (!campaign) return { ok: false, reason: "no campaign" };
    try {
      const res = await fetch(`${serverUrl()}/campaign/${campaign.id}/act`, { method: "POST", headers: { "content-type": "application/json", "x-campaign-token": campaign.token }, body: JSON.stringify(a) });
      const body = (await res.json()) as { ok: boolean; reason?: string; text?: string; revelations?: Revelation[]; campaign?: { empire: Campaign["empire"]; politics?: Campaign["politics"]; revelations?: Campaign["revelations"] } };
      if (body.ok && body.campaign) setCampaign((c) => (c ? { ...c, empire: body.campaign!.empire, politics: body.campaign!.politics, revelations: body.campaign!.revelations } : c));
      if (body.revelations?.length) setReading(body.revelations);
      return { ok: body.ok, reason: body.reason, text: body.text };
    } catch {
      return { ok: false, reason: "the game server is not reachable" };
    }
  };

  // Eligible lands overlay, coloured by how the empire could be founded there.
  useEffect(() => {
    const r = rendererRef.current;
    if (!ready || !r || !data) return;
    if (!showEligible) return r.setStateOverlay(null);
    FOUNDING_PATHS.forEach((p, i) => r.setStateColor(ELIGIBLE_CODE + i, PATH_LABEL[p].color));
    r.setStateOverlay(Uint8Array.from(data.eligibility, (c) => (c ? ELIGIBLE_CODE + c - 1 : 0)));
  }, [ready, showEligible, data]);

  // Generate the planet in a worker.
  useEffect(() => {
    const worker = new Worker(new URL("./world.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<WorldWorkerResult>) => {
      setData({ world: e.data.world, planet: e.data.planet, centres: e.data.kingdomCentres, eligibility: e.data.eligibility, ms: e.data.ms });
      worker.terminate();
    };
    worker.onerror = (e) => setError(e.message || "the world could not be generated");
    worker.postMessage({ seed: WORLD_SEED });
    return () => worker.terminate();
  }, []);

  // Mount the planet renderer once the world exists (and again on returning from the capital).
  useEffect(() => {
    if (!data || inGround || !hostRef.current) return;
    let cancelled = false;
    let renderer: PlanetRenderer | PlanetRenderer3D | null = null;
    const territoryAt = (cell: number | null) => (cell === null ? NONE : data.world.cells.territory[cell]!);
    (async () => {
      // The 3D globe (the default) or the 2D planet, following the game's view setting.
      const Planet = useGameUi.getState().view3d ? (await import("@aetheryon/rendering-engine/planet3d")).PlanetRenderer3D : (await import("@aetheryon/rendering-engine/planet")).PlanetRenderer;
      if (cancelled || !hostRef.current) return;
      const home = data.world.continents[0]!;
      renderer = new Planet(
        { ...data.planet, sky: heavens },
        {
          onHover: (cell) => {
            const t = territoryAt(cell);
            renderer?.setHover(t === NONE ? -1 : t);
            setHover(t === NONE ? null : { territory: t, x: pointer.current.x, y: pointer.current.y });
          },
          onSelect: (cell) => {
            const t = territoryAt(cell);
            if (t === NONE) return setSel({ level: "planet" });
            const zoom = renderer?.getView().zoom ?? 1;
            // From orbit a click picks the realm; closer in, the territory.
            if (zoom < 2.5) setSel({ level: "kingdom", id: data.world.territories[t]!.kingdom });
            else setSel({ level: "territory", id: t });
          },
          onView: (v) => {
            lastView.current = { cx: v.cx, cy: v.cy, zoom: v.zoom };
            setView(v);
          },
          onDescend: (cell) => {
            const t = territoryAt(cell);
            if (t !== NONE) descendRef.current(t);
          },
          onLanded: (on: boolean) => {
            goingDown.current = null;
            if (on) setLanded(opened.current);
            else {
              setLanded(null);
              if (opened.current && campaignRef.current) void saveGround(campaignRef.current, opened.current);
            }
          },
        },
        lastView.current ?? { cx: home.cx, cy: home.cy, zoom: 0.55 },
      );
      await renderer.mount(hostRef.current);
      if (cancelled) return renderer.destroy();
      rendererRef.current = renderer;
      // Development aid: inspect the globe from the browser console. Never in production.
      if (process.env.NODE_ENV !== "production") (window as unknown as { __planet?: unknown }).__planet = renderer;
      if (rising.current) {
        rising.current = false;
        renderer.zoomBy(0.35);
      }
      setReady(true);
    })().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      renderer?.destroy();
      rendererRef.current = null;
      setReady(false);
    };
  }, [data, inGround]);

  // Selection drives the highlight.
  useEffect(() => {
    const r = rendererRef.current;
    if (!r || !data) return;
    const w = data.world;
    const territory = sel.level === "territory" ? sel.id : -1;
    const province = sel.level === "province" ? sel.id : territory >= 0 ? w.territories[territory]!.province : -1;
    const kingdom = sel.level === "kingdom" ? sel.id : province >= 0 ? w.provinces[province]!.kingdom : -1;
    r.setSelection({ territory, province, kingdom });
  }, [sel, data]);

  useEffect(() => rendererRef.current?.setPolitical(political), [political]);

  /** Selects something and flies the camera to it. */
  const go = (s: Selection) => {
    setSel(s);
    const r = rendererRef.current;
    if (!r || !data) return;
    const w = data.world;
    if (s.level === "planet") return r.flyTo(r.getView().cx, w.height / 2, 0.5);
    if (s.level === "empire") {
      const seat = campaign ? w.territories[campaign.empire.founding] : undefined;
      return seat ? r.flyTo(seat.cx, seat.cy, 14) : undefined;
    }
    if (s.level === "continent") {
      const c = w.continents[s.id]!;
      return r.flyTo(c.cx, c.cy, 0.75);
    }
    if (s.level === "kingdom") {
      const c = data.centres[s.id]!;
      const size = w.kingdoms[s.id]!.territories;
      return r.flyTo(c.x, c.y, Math.max(2.2, Math.min(8, 60 / Math.sqrt(size))));
    }
    if (s.level === "province") {
      const seat = w.territories[w.provinces[s.id]!.seat]!;
      return r.flyTo(seat.cx, seat.cy, 9);
    }
    const t = w.territories[s.id]!;
    r.flyTo(t.cx, t.cy, 18);
  };

  const crumbs = useMemo(() => {
    if (!data) return [];
    const w = data.world;
    const out: { label: string; sel: Selection }[] = [{ label: "Aetheryon", sel: { level: "planet" } }];
    if (sel.level === "empire" && campaign) return [...out, { label: campaign.empire.identity.name, sel }];
    let territory = -1;
    let province = -1;
    let kingdom = -1;
    let continent = -1;
    if (sel.level === "territory") territory = sel.id;
    if (sel.level === "province") province = sel.id;
    if (sel.level === "kingdom") kingdom = sel.id;
    if (sel.level === "continent") continent = sel.id;
    if (territory >= 0) province = w.territories[territory]!.province;
    if (province >= 0) kingdom = w.provinces[province]!.kingdom;
    if (kingdom >= 0) continent = w.kingdoms[kingdom]!.continent;
    if (continent >= 0) out.push({ label: w.continents[continent]!.name, sel: { level: "continent", id: continent } });
    if (kingdom >= 0) out.push({ label: w.kingdoms[kingdom]!.name, sel: { level: "kingdom", id: kingdom } });
    if (province >= 0) out.push({ label: w.provinces[province]!.name, sel: { level: "province", id: province } });
    if (territory >= 0) out.push({ label: w.territories[territory]!.name, sel: { level: "territory", id: territory } });
    return out;
  }, [data, sel, campaign]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!data || q.length < 2) return [];
    const w = data.world;
    const out: { label: string; detail: string; sel: Selection }[] = [];
    for (const c of w.continents) if (c.name.toLowerCase().includes(q)) out.push({ label: c.name, detail: "Continent", sel: { level: "continent", id: c.index } });
    for (const k of w.kingdoms)
      if (k.name.toLowerCase().includes(q) || k.subrace.toLowerCase().includes(q) || k.capital.name.toLowerCase().includes(q))
        out.push({ label: k.name, detail: `Kingdom · ${k.subrace}`, sel: { level: "kingdom", id: k.index } });
    for (const p of w.provinces) if (out.length < 30 && p.name.toLowerCase().includes(q)) out.push({ label: p.name, detail: `Province · ${w.kingdoms[p.kingdom]!.name}`, sel: { level: "province", id: p.id } });
    for (const t of w.territories) {
      if (out.length >= 30) break;
      const town = t.settlements.find((s) => s.name.toLowerCase().includes(q));
      if (t.name.toLowerCase().includes(q) || town)
        out.push({ label: town ? town.name : t.name, detail: `${town ? `in ${t.name}` : "Territory"} · ${w.kingdoms[t.kingdom]!.name}`, sel: { level: "territory", id: t.id } });
    }
    return out.slice(0, 12);
  }, [data, query]);

  const hovered = hover && data ? data.world.territories[hover.territory] : null;

  // Landed on the globe: the game is played on the globe itself, its controls over it.
  const landedView =
    // (Only the 3D globe reports landing, so its renderer is the one in use.)
    landed && data && campaign ? (
      <GroundView
        key={`landed-${landed.territory}`}
        world={data.world}
        campaign={campaign}
        territory={landed.territory}
        kind={landed.kind}
        prepared={landed}
        overlayRenderer={(callbacks, settings) => (rendererRef.current as PlanetRenderer3D).groundControls(callbacks, settings)}
        onSaved={(territory, summary) =>
          setCampaign((c) => (c ? (territory === c.empire.founding ? { ...c, capital: summary } : { ...c, grounds: { ...(c.grounds ?? {}), [territory]: summary } }) : c))
        }
        onExit={() => (rendererRef.current as PlanetRenderer3D).liftOff()}
      />
    ) : null;

  // A territory at ground level replaces the planet while open.
  if (ground && data && campaign)
    return (
      <GroundView
        key={`${ground.territory}-${ground.kind}`}
        world={data.world}
        campaign={campaign}
        territory={ground.territory}
        kind={ground.kind}
        onSaved={(territory, summary) =>
          setCampaign((c) => (c ? (territory === c.empire.founding ? { ...c, capital: summary } : { ...c, grounds: { ...(c.grounds ?? {}), [territory]: summary } }) : c))
        }
        onExit={() => {
          // Rise back to the planet above the land just left.
          const t = data.world.territories[ground.territory]!;
          lastView.current = { cx: t.cx, cy: t.cy, zoom: Infinity }; // the planet clamps this to its closest view
          rising.current = true;
          setGround(null);
        }}
      />
    );

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden bg-stone-950 text-parchment"
      onPointerMove={(e) => {
        pointer.current = { x: e.clientX, y: e.clientY };
      }}
    >
      {/* On wide screens the map ends where the inspector begins, so the globe stays in view. */}
      <div ref={hostRef} className={`absolute inset-0 ${landed ? "" : "lg:right-[23rem]"}`} aria-label="Planet map" />
      {!data && !error && (
        <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-3">
          <p className="title-gilded font-display text-3xl font-bold">Aetheryon</p>
          <p className="text-parchment-dim">The world is taking shape: twelve continents, 144 kingdoms, thousands of provinces…</p>
          <div className="h-1 w-64 overflow-hidden bg-stone-800">
            <div className="h-1 w-1/3 animate-pulse bg-gold" />
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="absolute inset-x-0 top-1/2 text-center text-ember">
          {error}
        </p>
      )}

      {landedView}
      {data && !landed && (
        <>
          {/* Top: breadcrumbs, search and view controls */}
          <header className="pointer-events-none absolute inset-x-0 top-0 flex flex-wrap items-start justify-between gap-2 p-2">
            <nav aria-label="Location" className="frame pointer-events-auto flex flex-wrap items-center gap-1 bg-stone-900/90 px-3 py-2 font-display text-xs tracking-widest">
              {crumbs.map((c, i) => (
                <span key={c.label} className="flex items-center gap-1">
                  {i > 0 && <span className="text-bronze">›</span>}
                  <button type="button" onClick={() => go(c.sel)} className={i === crumbs.length - 1 ? "text-gold-bright" : "hover:text-gold-bright"}>
                    {c.label.toUpperCase()}
                  </button>
                </span>
              ))}
            </nav>
            <div className="pointer-events-auto relative">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find a kingdom, city or territory…"
                aria-label="Search the world"
                className="frame w-72 bg-stone-900/90 px-3 py-2 text-sm text-parchment placeholder:text-parchment-dim focus-visible:outline focus-visible:outline-gold"
              />
              {results.length > 0 && (
                <ul className="frame absolute right-0 z-10 mt-1 w-72 bg-stone-900 py-1 text-sm">
                  {results.map((r) => (
                    <li key={`${r.sel.level}-${"id" in r.sel ? r.sel.id : 0}-${r.label}`}>
                      <button
                        type="button"
                        className="w-full px-3 py-1 text-left hover:bg-stone-800"
                        onClick={() => {
                          go(r.sel);
                          setQuery("");
                        }}
                      >
                        <span className="text-gold-bright">{r.label}</span> <span className="text-xs text-parchment-dim">{r.detail}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="pointer-events-auto flex gap-1.5">
              <button type="button" className={button} onClick={() => go({ level: "planet" })}>
                PLANET
              </button>
              {campaign ? (
                <button type="button" className={`${button} text-gold-bright`} onClick={() => go({ level: "empire" })}>
                  EMPIRE
                </button>
              ) : (
                <button type="button" className={button} aria-pressed={showEligible} onClick={() => setShowEligible(!showEligible)}>
                  {showEligible ? "HIDE ELIGIBLE LANDS" : "ELIGIBLE LANDS"}
                </button>
              )}
              <button
                type="button"
                className={button}
                aria-label="Zoom in"
                title="Zoom in; at the closest view, go down to the ground"
                onClick={() => {
                  const r = rendererRef.current;
                  if (!r) return;
                  if (r.atClosest() && data) {
                    const v = r.getView();
                    const cell = Math.floor(v.cy) * data.world.width + Math.floor(v.cx);
                    const t = data.world.cells.territory[cell]!;
                    if (t !== NONE) descend(t);
                  } else r.zoomBy(1.6);
                }}
              >
                +
              </button>
              <button type="button" className={button} aria-label="Zoom out" onClick={() => rendererRef.current?.zoomBy(1 / 1.6)}>
                −
              </button>
              {campaign?.politics && (
                <button type="button" className={button} aria-pressed={showLinks} onClick={() => setShowLinks(!showLinks)} title="Trade routes and wars between the kingdoms">
                  {showLinks ? "HIDE TRADE & WARS" : "TRADE & WARS"}
                </button>
              )}
              <button type="button" className={button} aria-pressed={political} onClick={() => setPolitical(!political)}>
                {political ? "POLITICAL" : "TERRAIN"}
              </button>
            </div>
          </header>

          {/* Right: inspector */}
          <aside className="frame pointer-events-auto absolute top-16 right-2 bottom-2 w-[22rem] max-w-[calc(100vw-1rem)] overflow-y-auto bg-stone-900/92 p-4 backdrop-blur" aria-label="Inspector">
            {campaignNote && <p className="mb-3 text-sm text-ember">{campaignNote}</p>}
            {sel.level === "empire" && campaign ? (
              <EmpirePanel
                world={data.world}
                campaign={campaign}
                go={(t) => go({ level: "territory", id: t })}
                act={act}
                onRead={(r) => setReading([r])}
                onEnter={() => campaign && descend(campaign.empire.founding)}
                onRaiseAnew={() => {
                  void fetch(`${serverUrl()}/campaign/${campaign.id}/settlement`, { method: "DELETE", headers: { "x-campaign-token": campaign.token } }).then((res) => {
                    if (res.ok) setCampaign({ ...campaign, capital: undefined });
                  });
                }}
                onAbandon={() => {
                  void fetch(`${serverUrl()}/campaign/${campaign.id}`, { method: "DELETE", headers: { "x-campaign-token": campaign.token } }).finally(() => {
                    localStorage.removeItem(CAMPAIGN_KEY);
                    window.location.reload();
                  });
                }}
              />
            ) : (
              <Inspector
                world={data.world}
                sel={sel}
                go={go}
                founding={{ empireTerritories: campaign ? campaign.empire.territories : null, empireName: campaign?.empire.identity.name ?? null, onFound: setFounding, empire: campaign?.empire ?? null, act, politics: campaign?.politics ?? null, descend }}
              />
            )}
          </aside>

          {/* Bottom left: legend and view */}
          <footer className="frame pointer-events-auto absolute bottom-2 left-2 bg-stone-900/90 px-3 py-2 text-xs">
            <p className="font-display tracking-widest text-bronze">
              {view.mode === "globe" ? "ORBIT · DRAG TO TURN, SCROLL TO DESCEND" : `MAP · ×${view.zoom.toFixed(1)} · DRAG TO PAN · KEEP ZOOMING IN TO GO DOWN TO THE GROUND`}
            </p>
            {showEligible && (
              <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                {FOUNDING_PATHS.map((p) => (
                  <li key={p} className="flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5" style={{ background: `#${PATH_LABEL[p].color.toString(16).padStart(6, "0")}` }} />
                    {PATH_LABEL[p].name}
                  </li>
                ))}
              </ul>
            )}
            <ul className={`mt-1 flex flex-wrap gap-x-3 gap-y-0.5 ${showEligible ? "hidden" : ""}`}>
              {Object.entries(STATE_COLORS)
                .filter(([s]) => s !== "integrated" && s !== "vassalized" && s !== "allied" && s !== "occupied")
                .map(([s, c]) => (
                  <li key={s} className="flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5" style={{ background: `#${c.toString(16).padStart(6, "0")}` }} />
                    {STATE_LABEL[s]}
                  </li>
                ))}
              <li className="flex items-center gap-1">
                <span className="text-gold-bright">★</span> Royal capital
              </li>
            </ul>
            <p className="mt-1 text-parchment-dim">World generated in {(data.ms / 1000).toFixed(1)} s</p>
          </footer>

          {campaign && <VictoryBanner campaignId={campaign.id} empire={campaign.empire} />}
          {reading && <RevelationDialog revelations={reading} onClose={() => setReading(null)} />}
          {founding !== null && (
            <FoundingDialog
              world={data.world}
              territory={founding}
              onClose={() => setFounding(null)}
              onFounded={(c) => {
                localStorage.setItem(CAMPAIGN_KEY, JSON.stringify({ id: c.id, token: c.token }));
                setCampaign(c);
                setFounding(null);
                setShowEligible(false);
                setSel({ level: "empire" });
                const seat = data.world.territories[c.empire.founding]!;
                rendererRef.current?.flyTo(seat.cx, seat.cy, 14);
              }}
            />
          )}

          {hovered && hover && (
            <div className="frame pointer-events-none fixed z-10 bg-stone-900/95 px-2 py-1 text-xs" style={{ left: hover.x + 14, top: hover.y + 14 }}>
              <span className="text-gold-bright">{hovered.name}</span> · {data.world.kingdoms[hovered.kingdom]!.name}
              <br />
              <span className="text-parchment-dim">
                {hovered.classes.population} · {count(hovered.population)}
                {hovered.ownership.state !== "integrated" ? ` · ${STATE_LABEL[hovered.ownership.state]}` : ""}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
