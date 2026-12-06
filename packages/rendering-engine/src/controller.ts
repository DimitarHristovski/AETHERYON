/**
 * What the player's clicks and keys mean, independent of how the world is drawn: selection,
 * right-click orders, targeted command modes, building placement and wall lines. The 3D renderer
 * drives it with tile coordinates from its raycasts. (It carries the same rules as the 2D renderer.)
 */
import { Footprint, Kind, Order, Ownership, Position, Renderable, Worker, type Entity } from "@aetheryon/game-engine";
import { DEPOSIT_RESOURCE, type GameSession, type PlacementCheck } from "@aetheryon/simulation";
import type { CommandMode, Formation, PlacementMode, RendererCallbacks, SimulationDriver } from "./renderer";

export class GameController {
  selected = new Set<Entity>();
  placement: PlacementMode | null = null;
  placementCheck: { key: string; at: { x: number; y: number }; check: PlacementCheck } | null = null;
  lineStart: { x: number; y: number } | null = null;
  commandMode: CommandMode | null = null;
  formation: Formation = "line";
  shiftHeld = false;
  hoverTile: { x: number; y: number } | null = null;
  private groups = new Map<string, Entity[]>();
  private lastGroupKey: { key: string; at: number } | null = null;

  constructor(
    private readonly session: GameSession,
    private readonly driver: SimulationDriver,
    readonly player: number,
    private readonly callbacks: RendererCallbacks,
    /** Changes the cursor of the view (placement and targeted commands use a crosshair). */
    private readonly setCursor: (cursor: string) => void,
  ) {}

  getSelection(): Entity[] {
    return [...this.selected].filter((e) => this.session.world.isAlive(e)).sort((a, b) => a - b);
  }

  setSelection(entities: Entity[]) {
    this.selected = new Set(entities);
  }

  setPlacement(mode: PlacementMode | null) {
    this.placement = mode;
    this.placementCheck = null;
    this.lineStart = null;
    this.setCursor(mode ? "crosshair" : "");
    this.refreshPlacement(true);
  }

  rotatePlacement() {
    if (this.placement) this.setPlacement({ ...this.placement, rotated: !this.placement.rotated });
  }

  setCommandMode(mode: CommandMode | null) {
    this.commandMode = mode;
    this.setCursor(mode ? "crosshair" : "");
    this.callbacks.onCommandMode?.(mode);
  }

  orderSelected(order: "hold" | "stop" | "retreat") {
    const units = this.getSelection().filter((e) => !this.session.world.has(e, Footprint));
    const r = this.driver.submit({ type: "order", player: this.player, units, order, formation: this.formation });
    const label = order === "hold" ? "Holding position" : order === "stop" ? "Stopped" : "Retreating to the capital";
    this.callbacks.onCommand?.(r.ok, r.ok ? label : r.reason);
  }

  /** Left click on the world: completes a placement or command, or selects. */
  leftClick(wx: number, wy: number, add: boolean, double: boolean, visible: (e: Entity) => boolean) {
    if (this.placement) {
      if (this.placementDef()?.wall) {
        if (!this.lineStart && this.hoverTile) this.lineStart = { ...this.hoverTile };
        else this.confirmLine();
        this.refreshPlacement(true);
      } else this.confirmPlacement();
      return;
    }
    if (this.commandMode) return this.completeCommand(wx, wy);
    const e = this.session.pick(wx, wy);
    if (e === undefined) {
      if (!add) this.selected.clear();
    } else if (double) this.selectSameType(e, visible);
    else if (add) this.selected.has(e) ? this.selected.delete(e) : this.selected.add(e);
    else this.selected = new Set([e]);
  }

  /** Box selection, given which entities are inside the box on screen. */
  selectBox(inside: (e: Entity) => boolean, add: boolean) {
    const w = this.session.world;
    const all = w.query(Ownership, Position, Renderable).filter((e) => w.get(e, Ownership)!.player === this.player && !w.has(e, Footprint) && inside(e));
    const soldiers = all.filter((e) => w.has(e, Order));
    const picked = soldiers.length > 0 ? soldiers : all;
    this.selected = add ? new Set([...this.selected, ...picked]) : new Set(picked);
  }

  private selectSameType(e: Entity, visible: (e: Entity) => boolean) {
    const w = this.session.world;
    const kind = w.get(e, Kind)?.defId;
    this.selected = new Set(w.query(Kind, Ownership, Position).filter((u) => w.get(u, Ownership)!.player === this.player && w.get(u, Kind)!.defId === kind && !w.has(u, Footprint) && visible(u)));
  }

  /** Ctrl/Cmd+digit stores the selection; digit recalls it. Returns true when it should be focused. */
  controlGroup(digit: string, store: boolean): boolean {
    if (store) {
      this.groups.set(digit, this.getSelection());
      this.callbacks.onCommand?.(true, `Control group ${digit} set`);
      return false;
    }
    const g = (this.groups.get(digit) ?? []).filter((e) => this.session.world.isAlive(e));
    if (g.length === 0) return false;
    this.selected = new Set(g);
    const now = performance.now();
    const again = this.lastGroupKey?.key === digit && now - this.lastGroupKey.at < 400;
    this.lastGroupKey = { key: digit, at: now };
    return again;
  }

  private completeCommand(wx: number, wy: number) {
    const mode = this.commandMode!;
    if (mode.startsWith("cast:")) {
      const spell = mode.slice(5);
      const r = this.driver.submit({ type: "cast", player: this.player, spell, x: Math.floor(wx), y: Math.floor(wy) });
      const name = this.session.players[this.player]!.civ.spells.find((x) => x.id === spell)?.name ?? "Spell";
      this.callbacks.onCommand?.(r.ok, r.ok ? `${name} cast` : r.reason);
      if (r.ok || !this.shiftHeld) this.setCommandMode(null);
      return;
    }
    const units = this.getSelection().filter((e) => !this.session.world.has(e, Footprint));
    const x = Math.floor(wx);
    const y = Math.floor(wy);
    const target = this.session.pick(wx, wy);
    let r: { ok: boolean; reason?: string };
    let msg = "";
    if (mode === "rally") {
      const b = this.getSelection().find((e) => this.session.world.has(e, Footprint));
      r = b === undefined ? { ok: false, reason: "select a building" } : this.driver.submit({ type: "set-rally", player: this.player, building: b, x, y });
      msg = "Rally point set";
    } else if (mode === "guard" || mode === "follow") {
      r = target === undefined ? { ok: false, reason: `click a unit or building to ${mode}` } : this.driver.submit({ type: "order", player: this.player, units, order: mode, target });
      msg = mode === "guard" ? "Guarding" : "Following";
    } else {
      const order = mode as "move" | "attack-move" | "patrol";
      r = this.driver.submit({ type: "order", player: this.player, units, order, x, y, formation: this.formation });
      msg = order === "attack-move" ? "Attack-moving" : order === "patrol" ? "Patrolling" : "Moving";
    }
    this.callbacks.onCommand?.(r.ok, r.ok ? msg : (r.reason ?? "cannot do that"));
    if (!this.shiftHeld) this.setCommandMode(null);
  }

  placementDef() {
    return this.placement ? this.session.cultureCiv(this.player, this.placement.civ)?.buildings.find((b) => b.id === this.placement!.building) : undefined;
  }

  /** Top-left tile of the building being placed, centred on the hovered tile. */
  placementOrigin(): { x: number; y: number; w: number; h: number } | null {
    if (!this.placement || !this.hoverTile) return null;
    const def = this.placementDef();
    if (!def) return null;
    const rot = this.placement.rotated && def.rotatable;
    const w = rot ? def.footprint.h : def.footprint.w;
    const h = rot ? def.footprint.w : def.footprint.h;
    return { x: this.hoverTile.x - Math.floor((w - 1) / 2), y: this.hoverTile.y - Math.floor((h - 1) / 2), w, h };
  }

  refreshPlacement(force: boolean) {
    if (!this.placement) {
      if (force) this.callbacks.onPlacement?.(null, null);
      return;
    }
    if (this.lineStart && this.hoverTile) {
      const tiles = this.session.checkLine(this.player, this.placement.building, this.lineStart.x, this.lineStart.y, this.hoverTile.x, this.hoverTile.y, this.placement.civ);
      const ok = tiles.filter((t) => t.ok).length;
      const firstBad = tiles.find((t) => !t.ok)?.reasons[0];
      this.callbacks.onPlacement?.(this.placement, { ok: ok > 0, reasons: [`${ok} of ${tiles.length} segments can be built${firstBad ? ` (${firstBad})` : ""}`], tiles: [], w: 1, h: 1 });
      return;
    }
    const at = this.placementOrigin();
    if (!at) {
      this.placementCheck = null;
      if (force) this.callbacks.onPlacement?.(this.placement, null);
      return;
    }
    const check = this.session.checkPlacement(this.player, this.placement.building, at.x, at.y, this.placement.rotated, this.placement.civ);
    const key = `${at.x},${at.y},${this.placement.rotated}|${check.ok}|${check.reasons.join(";")}`;
    if (!force && this.placementCheck?.key === key) return;
    this.placementCheck = { key, at, check };
    this.callbacks.onPlacement?.(this.placement, check);
  }

  private confirmLine() {
    if (!this.placement || !this.lineStart || !this.hoverTile) return;
    const builders = this.getSelection().filter((e) => this.session.world.has(e, Worker));
    const r = this.driver.submit({
      type: "place-line",
      player: this.player,
      building: this.placement.building,
      x1: this.lineStart.x,
      y1: this.lineStart.y,
      x2: this.hoverTile.x,
      y2: this.hoverTile.y,
      builders,
      ...(this.placement.civ ? { civ: this.placement.civ } : {}),
    });
    this.lineStart = null;
    this.callbacks.onCommand?.(r.ok, r.ok ? `${r.count ?? 1} wall segment${(r.count ?? 1) === 1 ? "" : "s"} placed` : r.reason);
    if (r.ok && !this.shiftHeld) this.setPlacement(null);
    else this.refreshPlacement(true);
  }

  private confirmPlacement() {
    const at = this.placementOrigin();
    if (!this.placement || !at) return;
    const builders = this.getSelection().filter((e) => this.session.world.has(e, Worker));
    const r = this.driver.submit({
      type: "place",
      player: this.player,
      building: this.placement.building,
      x: at.x,
      y: at.y,
      rotated: this.placement.rotated,
      builders,
      queue: this.shiftHeld,
      ...(this.placement.civ ? { civ: this.placement.civ } : {}),
    });
    const name = this.placementDef()?.name ?? "Building";
    this.callbacks.onCommand?.(r.ok, r.ok ? `${name} placed` : r.reason);
    if (r.ok && !this.shiftHeld) this.setPlacement(null);
    else this.refreshPlacement(true);
  }

  /** Right-click: the contextual order for the selected units. */
  contextOrder(wx: number, wy: number) {
    const w = this.session.world;
    const selection = this.getSelection();
    const units = selection.filter((e) => !w.has(e, Footprint));
    if (units.length === 0) {
      const b = selection.find((e) => w.has(e, Footprint) && (this.session.defOf(e)?.trains.length ?? 0) > 0);
      if (b === undefined) return;
      const r = this.driver.submit({ type: "set-rally", player: this.player, building: b, x: Math.floor(wx), y: Math.floor(wy) });
      this.callbacks.onCommand?.(r.ok, r.ok ? "Rally point set" : r.reason);
      return;
    }
    const target = this.session.pick(wx, wy);
    const soldiers = units.filter((u) => w.has(u, Order));
    const targetOwner = target === undefined ? undefined : w.get(target, Ownership)?.player;
    const workers = units.filter((u) => w.has(u, Worker));
    const submit = (c: Parameters<SimulationDriver["submit"]>[0], ok: string) => {
      const r = this.driver.submit(c);
      this.callbacks.onCommand?.(r.ok, r.ok ? ok : r.reason);
    };
    if (target !== undefined && w.get(target, Kind)?.category === "site") {
      const p = w.get(target, Position)!;
      const x = Math.floor(p.x / 1000);
      const y = Math.floor(p.y / 1000);
      return soldiers.length > 0
        ? submit({ type: "order", player: this.player, units, order: "move", x, y, formation: this.formation }, "Heading for the sanctuary")
        : submit({ type: "move", player: this.player, units, x, y, queue: this.shiftHeld }, "Heading for the sanctuary");
    }
    if (target !== undefined && w.get(target, Kind)?.category === "creature" && workers.length > 0 && soldiers.length === 0) {
      return submit({ type: "hunt", player: this.player, units: workers, target, queue: this.shiftHeld }, "Hunting");
    }
    if (target !== undefined && targetOwner !== undefined && targetOwner !== this.player && soldiers.length > 0) {
      return submit({ type: "order", player: this.player, units: soldiers, order: "attack", target }, "Attacking");
    }
    if (target !== undefined && targetOwner === this.player && soldiers.length > 0 && soldiers.length === units.length && !selection.includes(target)) {
      const order = w.has(target, Footprint) ? "guard" : "follow";
      return submit({ type: "order", player: this.player, units: soldiers, order, target }, order === "guard" ? "Guarding" : "Following");
    }
    if (target !== undefined && w.has(target, Footprint) && w.get(target, Ownership)?.player === this.player) {
      return submit({ type: "assign", player: this.player, units, target, queue: this.shiftHeld }, "Workers assigned");
    }
    const tx = Math.floor(wx);
    const ty = Math.floor(wy);
    const map = this.session.map;
    const res = map.inBounds(tx, ty) ? DEPOSIT_RESOURCE[map.deposit[map.idx(tx, ty)]!] : undefined;
    if (res && units.some((u) => w.has(u, Worker))) return submit({ type: "gather", player: this.player, units, x: tx, y: ty, queue: this.shiftHeld }, `Gathering ${res}`);
    return soldiers.length > 0
      ? submit({ type: "order", player: this.player, units, order: "move", x: tx, y: ty, formation: this.formation }, "Moving")
      : submit({ type: "move", player: this.player, units, x: tx, y: ty, queue: this.shiftHeld }, "Moving");
  }
}
