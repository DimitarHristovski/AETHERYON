import { DEPOSITS } from "./deposits";
import { terrainDef, type TerrainDef } from "./terrain";

/** Data-oriented tile storage: parallel typed arrays indexed y * width + x. */
export class TileMap {
  readonly size: number;
  readonly terrain: Uint8Array;
  /** Metres above sea level, roughly −200…2000. */
  readonly elevation: Int16Array;
  /** 0–100. */
  readonly fertility: Uint8Array;
  /** Water availability 0–100. */
  readonly water: Uint8Array;
  /** Ambient magical influence 0–100. */
  readonly magic: Uint8Array;
  readonly deposit: Uint8Array;
  readonly depositAmount: Uint16Array;
  /** Owning player index, −1 = unowned. */
  readonly owner: Int8Array;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8) {
      throw new RangeError("map must be at least 8×8 integer tiles");
    }
    this.size = width * height;
    this.terrain = new Uint8Array(this.size);
    this.elevation = new Int16Array(this.size);
    this.fertility = new Uint8Array(this.size);
    this.water = new Uint8Array(this.size);
    this.magic = new Uint8Array(this.size);
    this.deposit = new Uint8Array(this.size);
    this.depositAmount = new Uint16Array(this.size);
    this.owner = new Int8Array(this.size).fill(-1);
  }

  idx(x: number, y: number): number {
    return y * this.width + x;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  def(x: number, y: number): TerrainDef {
    return terrainDef(this.terrain[this.idx(x, y)]!);
  }

  /** A tile can hold a building: buildable terrain, no deposit, unowned by another player. */
  isBuildable(x: number, y: number, player = -1): boolean {
    if (!this.inBounds(x, y)) return false;
    const i = this.idx(x, y);
    const o = this.owner[i]!;
    return terrainDef(this.terrain[i]!).buildable && this.deposit[i] === 0 && (o === -1 || o === player);
  }

  isAreaBuildable(x: number, y: number, w: number, h: number, player = -1): boolean {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (!this.isBuildable(xx, yy, player)) return false;
    return true;
  }

  /**
   * 4-neighbour autotile mask: bit set when the neighbour shares this tile's terrain group
   * (N=1, E=2, S=4, W=8). Out-of-bounds counts as matching so map edges draw no seams.
   */
  autotileMask(x: number, y: number): number {
    const g = this.def(x, y);
    const same = (nx: number, ny: number) =>
      !this.inBounds(nx, ny) || (g.water ? this.def(nx, ny).water : this.def(nx, ny).id === g.id);
    return (same(x, y - 1) ? 1 : 0) | (same(x + 1, y) ? 2 : 0) | (same(x, y + 1) ? 4 : 0) | (same(x - 1, y) ? 8 : 0);
  }

  /** Everything the UI needs to describe a tile. */
  describe(x: number, y: number) {
    const i = this.idx(x, y);
    const d = this.def(x, y);
    const dep = DEPOSITS[this.deposit[i]!]!;
    return {
      x,
      y,
      terrain: d.name,
      terrainKey: d.key,
      moveCost: d.moveCost === 0 ? null : d.moveCost / 10,
      buildable: this.isBuildable(x, y),
      elevation: this.elevation[i]!,
      fertility: this.fertility[i]!,
      water: this.water[i]!,
      magic: this.magic[i]!,
      deposit: dep.id === 0 ? null : { name: dep.name, amount: this.depositAmount[i]! },
      defenseBonus: d.defenseBonus,
      visionModifier: d.visionModifier,
      hazard: d.hazard,
      owner: this.owner[i]!,
    };
  }

  /** Order-stable checksum of all tile data (save corruption detection, determinism tests). */
  checksum(): string {
    let h = 2166136261;
    for (const arr of [this.terrain, this.elevation, this.fertility, this.water, this.magic, this.deposit, this.depositAmount, this.owner]) {
      const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      for (let i = 0; i < bytes.length; i++) {
        h ^= bytes[i]!;
        h = Math.imul(h, 16777619);
      }
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }
}
