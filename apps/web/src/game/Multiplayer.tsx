"use client";

import { useEffect, useState } from "react";
import { pickRivals } from "@aetheryon/game-config";
import { capacity, DEFAULT_ROOM_SETTINGS, DEFAULT_SERVER_PORT, type LobbyState, type RoomSettings } from "@aetheryon/networking";
import { NetworkGame, type ConnectionState } from "@aetheryon/networking/client";
import type { SimulationDriver } from "@aetheryon/rendering-engine";
import type { GameSession } from "@aetheryon/simulation";
import { GameView } from "./GameView";
import { useGameUi } from "./store";
import { KingdomSelect, KingdomTraits, kingdomLabel as kingdomName } from "./KingdomPicker";
import { actionButton } from "./ui";

const field = "frame w-full rounded-none bg-stone-900 px-3 py-2 text-base text-parchment focus-visible:outline focus-visible:outline-gold";
const label = "font-display text-xs tracking-widest text-bronze uppercase";
const NAME_KEY = "aetheryon.player-name";
const SEAT_KEY = "aetheryon.seat";

function serverUrl() {
  return process.env.NEXT_PUBLIC_GAME_SERVER_URL ?? `${window.location.protocol}//${window.location.hostname}:${DEFAULT_SERVER_PORT}`;
}

type Net = { game: NetworkGame; driver: SimulationDriver };
type Live = { session: GameSession; seat: number };

/**
 * Multiplayer: create or join a room by code, agree on the game in the lobby, then play on the
 * authoritative server. Commands go to the server; the local game advances on its tick batches.
 */
export function Multiplayer() {
  const [net, setNet] = useState<Net | null>(null);
  const [lobby, setLobby] = useState<LobbyState | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("offline");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Only rendered after choosing the multiplayer tab, so browser storage is available.
  const [name, setName] = useState(() => (typeof window === "undefined" ? "" : (localStorage.getItem(NAME_KEY) ?? "")));
  const [code, setCode] = useState("");
  const [kingdom, setKingdom] = useState("valdoria");
  // The seat of a game this tab was in (survives a page reload).
  const [saved, setSaved] = useState<{ code: string; token: string } | null>(() => {
    const seat = typeof window === "undefined" ? null : sessionStorage.getItem(SEAT_KEY);
    return seat ? (JSON.parse(seat) as { code: string; token: string }) : null;
  });
  const [syncing, setSyncing] = useState<number | null>(null);

  useEffect(() => () => net?.game.leave(), [net]);

  // Rebuild progress while joining or resynchronising.
  useEffect(() => {
    if (!net) return;
    const timer = window.setInterval(() => {
      const l = net.game.lockstep;
      // Rebuilding needs no renderer: on the first snapshot there is none yet.
      if (l.status === "syncing") l.pump(0);
      setSyncing(l.status === "syncing" ? l.progress : null);
    }, 50);
    return () => window.clearInterval(timer);
  }, [net]);

  const connect = (): Net => {
    if (net) return net;
    const game: NetworkGame = new NetworkGame(serverUrl(), {
      onLobby: setLobby,
      onSession: (session, seat) => setLive({ session, seat }),
      onRejected: (reason) => useGameUi.getState().notify(`Order refused: ${reason}`, "bad"),
      onNotice: (text) => useGameUi.getState().notify(text, "info"),
      onConnection: setConnection,
      onClosed: (reason) => {
        sessionStorage.removeItem(SEAT_KEY);
        setError(reason);
        setLive(null);
        setLobby(null);
      },
    });
    const driver: SimulationDriver = {
      submit: (command) => {
        game.send(command);
        return { ok: true };
      },
      advance: (ms, beforeStep) => game.lockstep.pump(ms, beforeStep),
    };
    const created = { game, driver };
    setNet(created);
    return created;
  };

  const enter = async (how: "create" | "join" | "rejoin") => {
    setError(null);
    if (how !== "rejoin") {
      if (!name.trim()) return setError("Enter your name first.");
      localStorage.setItem(NAME_KEY, name.trim());
    }
    setBusy(true);
    const { game } = connect();
    const r =
      how === "create"
        ? await game.createRoom(name.trim(), kingdom, DEFAULT_ROOM_SETTINGS)
        : how === "join"
          ? await game.joinRoom(code, name.trim(), kingdom)
          : await game.rejoin(saved!.code, saved!.token);
    setBusy(false);
    if (!r.ok) {
      if (how === "rejoin") {
        sessionStorage.removeItem(SEAT_KEY);
        setSaved(null);
      }
      return setError(r.reason);
    }
    sessionStorage.setItem(SEAT_KEY, JSON.stringify({ code: r.code, token: r.token }));
  };

  const leave = () => {
    net?.game.leave();
    sessionStorage.removeItem(SEAT_KEY);
    setSaved(null);
    setNet(null);
    setLobby(null);
    setLive(null);
    setConnection("offline");
  };

  if (live && net && lobby && lobby.phase !== "lobby") {
    const names = Object.fromEntries(lobby.seats.map((s) => [s.seat, s.name]));
    return (
      <>
        <GameView
          session={live.session}
          me={live.seat}
          driver={net.driver}
          names={names}
          exitLabel="LEAVE GAME"
          onExit={leave}
          status={<NetStatus connection={connection} lobby={lobby} />}
        />
        {syncing !== null && <SyncOverlay progress={syncing} />}
      </>
    );
  }

  if (lobby && net) return <Lobby lobby={lobby} game={net.game} onLeave={leave} error={error} syncing={syncing} />;

  return (
    <div className="frame mx-auto max-w-xl space-y-4 p-6">
      {saved && (
        <div className="frame flex items-center justify-between gap-3 p-3">
          <span className="text-sm">
            You were in game <strong className="tracking-widest">{saved.code}</strong>.
          </span>
          <button type="button" disabled={busy} onClick={() => enter("rejoin")} className={`${actionButton} text-gold-bright`}>
            REJOIN
          </button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={label}>Your name</span>
          <input className={field} value={name} maxLength={24} onChange={(e) => setName(e.target.value)} autoComplete="nickname" />
        </label>
        <label className="block">
          <span className={label}>Kingdom</span>
          <KingdomSelect className={field} value={kingdom} onChange={setKingdom} />
        </label>
      </div>
      <KingdomTraits slug={kingdom} />
      <button type="button" disabled={busy} onClick={() => enter("create")} className="frame frame-link w-full px-6 py-3 font-display text-sm tracking-widest text-gold-bright">
        CREATE A GAME
      </button>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void enter("join");
        }}
      >
        <label className="block flex-1">
          <span className={label}>Room code</span>
          <input className={`${field} tracking-[0.3em] uppercase`} value={code} maxLength={5} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABCDE" />
        </label>
        <button type="submit" disabled={busy || code.length !== 5} className={`${actionButton} px-4 py-2.5`}>
          JOIN
        </button>
      </form>
      {error && (
        <p role="alert" className="text-ember">
          {error}
        </p>
      )}
      <p className="text-sm text-parchment-dim">
        Multiplayer runs on the Aetheryon game server ({connection === "offline" && net ? "not reachable — is it running?" : "started with pnpm dev"}). The
        server owns the game and checks every order; each player&apos;s browser runs the same simulation in step with it.
      </p>
    </div>
  );
}

function NetStatus({ connection, lobby }: { connection: ConnectionState; lobby: LobbyState }) {
  const away = lobby.seats.filter((s) => !s.connected).map((s) => s.name);
  return (
    <span
      className={`frame flex items-center bg-stone-900/90 px-2 font-display text-[11px] tracking-widest ${connection === "connected" ? "text-parchment" : "text-ember"}`}
      title={away.length ? `Disconnected: ${away.join(", ")}` : "All players connected"}
    >
      {connection === "connected" ? `ROOM ${lobby.code}` : "RECONNECTING…"}
      {away.length > 0 && <span className="ml-2 text-ember">· {away.length} AWAY</span>}
    </span>
  );
}

function SyncOverlay({ progress }: { progress: number }) {
  return (
    <div role="status" className="fixed inset-0 z-[60] flex items-center justify-center bg-stone-950/80">
      <div className="frame w-72 bg-stone-900 p-5 text-center">
        <p className="font-display text-xs tracking-widest text-bronze">SYNCHRONISING WITH THE SERVER</p>
        <div className="mt-3 h-2 bg-stone-800">
          <div className="h-2 bg-gold" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      </div>
    </div>
  );
}

function Lobby({ lobby, game, onLeave, error, syncing }: { lobby: LobbyState; game: NetworkGame; onLeave: () => void; error: string | null; syncing: number | null }) {
  const [problem, setProblem] = useState<string | null>(null);
  const me = lobby.you ?? game.seat;
  const host = me === lobby.host;
  const mine = lobby.seats[me];
  const st = lobby.settings;
  const total = lobby.seats.length + st.aiRivals;
  const change = async (patch: Partial<RoomSettings>) => {
    const r = await game.updateSettings({ ...st, ...patch });
    setProblem(r.ok ? null : r.reason);
  };
  const start = async () => {
    const r = await game.start();
    setProblem(r.ok ? null : r.reason);
  };

  return (
    <div className="frame mx-auto max-w-2xl space-y-5 p-6">
      {syncing !== null && <SyncOverlay progress={syncing} />}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className={label}>Room code — share it with the other players</p>
          <p className="title-gilded font-display text-4xl font-bold tracking-[0.3em]">{lobby.code}</p>
        </div>
        <button type="button" onClick={onLeave} className={actionButton}>
          LEAVE
        </button>
      </div>

      <section>
        <h2 className={label}>
          Kingdoms ({total} of {capacity(st.size)})
        </h2>
        <ul className="mt-2 space-y-1">
          {lobby.seats.map((s) => (
            <li key={s.seat} className="frame flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <span>
                <strong>{s.name}</strong>
                {s.seat === me && <span className="text-parchment-dim"> (you)</span>}
                {s.seat === lobby.host && <span className="ml-2 font-display text-[10px] tracking-widest text-gold">HOST</span>}
                <span className="block text-xs text-parchment-dim">{kingdomName(s.kingdom)}</span>
              </span>
              <span className={`font-display text-[11px] tracking-widest ${!s.connected ? "text-ember" : s.ready || s.seat === lobby.host ? "text-[#9fe07a]" : "text-parchment-dim"}`}>
                {!s.connected ? "DISCONNECTED" : s.seat === lobby.host ? "HOSTING" : s.ready ? "READY" : "NOT READY"}
              </span>
            </li>
          ))}
          {pickRivals(st.seed, st.aiRivals, st.rivals, lobby.seats.map((s) => s.kingdom)).map((k) => (
            <li key={`ai-${k}`} className="frame px-3 py-2 text-sm text-parchment-dim">
              AI: {kingdomName(k)} ({st.difficulty}, {st.aggression})
            </li>
          ))}
        </ul>
      </section>

      {mine && (
        <label className="block">
          <span className={label}>Your kingdom</span>
          <KingdomSelect className={field} value={mine.kingdom} onChange={(k) => game.updateSeat({ kingdom: k })} />
          <KingdomTraits slug={mine.kingdom} />
        </label>
      )}

      {mine && !host && (
        <button type="button" onClick={() => game.updateSeat({ ready: !mine.ready })} className={`${actionButton} px-4 py-2 ${mine.ready ? "" : "text-gold-bright"}`}>
          {mine.ready ? "NOT READY" : "I AM READY"}
        </button>
      )}

      <section className="grid gap-3 sm:grid-cols-2">
        <h2 className={`${label} sm:col-span-2`}>The land {host ? "" : "(chosen by the host)"}</h2>
        <label className="block">
          <span className="text-sm text-parchment-dim">Map seed</span>
          <input className={field} disabled={!host} defaultValue={st.seed} maxLength={64} onBlur={(e) => e.target.value.trim() && e.target.value !== st.seed && change({ seed: e.target.value.trim() })} />
        </label>
        <label className="block">
          <span className="text-sm text-parchment-dim">Map size</span>
          <select className={field} disabled={!host} value={st.size} onChange={(e) => change({ size: Number(e.target.value) as RoomSettings["size"] })}>
            <option value={64}>64×64 — Village (2 kingdoms)</option>
            <option value={128}>128×128 — Town</option>
            <option value={256}>256×256 — City</option>
          </select>
        </label>
        <label className="block">
          <span className="text-sm text-parchment-dim">Climate</span>
          <select className={field} disabled={!host} value={st.climate} onChange={(e) => change({ climate: e.target.value as RoomSettings["climate"] })}>
            {(["temperate", "cold", "arid", "tropical", "volcanic"] as const).map((c) => (
              <option key={c} value={c}>
                {c[0]!.toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-sm text-parchment-dim">Resources</span>
          <select className={field} disabled={!host} value={st.abundance} onChange={(e) => change({ abundance: e.target.value as RoomSettings["abundance"] })}>
            {(["scarce", "normal", "rich"] as const).map((a) => (
              <option key={a} value={a}>
                {a[0]!.toUpperCase() + a.slice(1)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-sm text-parchment-dim">AI kingdoms</span>
          <select className={field} disabled={!host} value={st.aiRivals} onChange={(e) => change({ aiRivals: Number(e.target.value) })}>
            {Array.from({ length: capacity(st.size) - lobby.seats.length + 1 }, (_, n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <select className={`${field} mt-1`} disabled={!host || st.aiRivals === 0} value={st.rivals} onChange={(e) => change({ rivals: e.target.value as RoomSettings["rivals"] })}>
            <option value="mixed">From every race</option>
            <option value="same">Of the host&apos;s race</option>
          </select>
        </label>
        <label className="block">
          <span className="text-sm text-parchment-dim">AI skill and temperament</span>
          <span className="flex gap-1">
            <select className={field} disabled={!host || st.aiRivals === 0} value={st.difficulty} onChange={(e) => change({ difficulty: e.target.value as RoomSettings["difficulty"] })}>
              <option value="easy">Easy</option>
              <option value="normal">Normal</option>
              <option value="hard">Hard</option>
            </select>
            <select className={field} disabled={!host || st.aiRivals === 0} value={st.aggression} onChange={(e) => change({ aggression: e.target.value as RoomSettings["aggression"] })}>
              <option value="passive">Passive</option>
              <option value="balanced">Balanced</option>
              <option value="aggressive">Aggressive</option>
            </select>
          </span>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!host} checked={st.sandbox} onChange={(e) => change({ sandbox: e.target.checked })} className="accent-[#c9a227]" />
          Sandbox stockpile (5,000 of each resource)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!host} checked={st.startAtWar} onChange={(e) => change({ startAtWar: e.target.checked })} className="accent-[#c9a227]" />
          Kingdoms begin at war
        </label>
      </section>

      {host && (
        <button type="button" onClick={start} className="frame frame-link w-full px-6 py-3 font-display text-sm tracking-widest text-gold-bright">
          BEGIN THE GAME
        </button>
      )}
      {lobby.phase !== "lobby" && <p className="text-sm text-parchment-dim">The game has begun; joining…</p>}
      {(problem ?? error) && (
        <p role="alert" className="text-ember">
          {problem ?? error}
        </p>
      )}
    </div>
  );
}
