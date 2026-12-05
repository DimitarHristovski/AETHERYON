/**
 * Single-player saves in the browser (IndexedDB). A save is the game's setup and command log plus
 * a checksum (see `@aetheryon/simulation` save format); loading replays it and refuses damaged or
 * incompatible files.
 */
import { inspectSave, SaveLoader, type GameSession, type SaveGame } from "@aetheryon/simulation";

export const MANUAL_SLOTS = ["slot-1", "slot-2", "slot-3", "slot-4", "slot-5"] as const;
export const AUTOSAVE_SLOT = "autosave";
export type SlotId = (typeof MANUAL_SLOTS)[number] | typeof AUTOSAVE_SLOT;

export type SaveSummary = { slot: SlotId; name: string; savedAt: number; tick: number; ticksPerSecond: number; kingdoms: number };
type Row = SaveSummary & { data: SaveGame };

const DB = "aetheryon";
const STORE = "saves";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("this browser cannot store saves"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "slot" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("could not open save storage"));
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("save storage failed"));
    });
  } finally {
    db.close();
  }
}

export async function listSaves(): Promise<SaveSummary[]> {
  const rows = await tx<Row[]>("readonly", (s) => s.getAll() as IDBRequest<Row[]>);
  return rows
    .map((r) => ({ slot: r.slot, name: r.name, savedAt: r.savedAt, tick: r.tick, ticksPerSecond: r.ticksPerSecond, kingdoms: r.kingdoms }))
    .sort((a, b) => b.savedAt - a.savedAt);
}

export async function writeSave(slot: SlotId, save: SaveGame) {
  const row: Row = {
    slot,
    name: save.name,
    savedAt: save.savedAt,
    tick: save.tick,
    ticksPerSecond: save.setup.ticksPerSecond ?? 20,
    kingdoms: save.setup.players.length,
    data: save,
  };
  await tx("readwrite", (s) => s.put(row));
}

export async function readSave(slot: SlotId): Promise<unknown> {
  const row = await tx<Row | undefined>("readonly", (s) => s.get(slot) as IDBRequest<Row | undefined>);
  if (!row) throw new Error("that slot is empty");
  return row.data;
}

export async function deleteSave(slot: SlotId) {
  await tx("readwrite", (s) => s.delete(slot));
}

/**
 * Validates and replays a save a slice per animation frame (long games take a few seconds),
 * reporting progress. Resolves with the restored game or rejects with the reason it is unusable.
 */
export function restore(data: unknown, onProgress: (fraction: number) => void): Promise<{ session: GameSession; save: SaveGame }> {
  const inspected = inspectSave(data);
  if (!inspected.ok) return Promise.reject(new Error(inspected.reason));
  const loader = new SaveLoader(inspected.save);
  return new Promise((resolve, reject) => {
    const slice = () => {
      try {
        const r = loader.run(1500);
        onProgress(loader.progress);
        if (r === null) return void requestAnimationFrame(slice);
        if ("ok" in r) return reject(new Error(r.reason));
        resolve({ session: r, save: inspected.save });
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    };
    requestAnimationFrame(slice);
  });
}

/** Offers the save as a file the player can keep or move to another browser. */
export function exportSave(save: SaveGame) {
  const blob = new Blob([JSON.stringify(save)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${save.name.replace(/[^\w -]+/g, "").trim() || "aetheryon"}.aetheryon.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readSaveFile(file: File): Promise<unknown> {
  if (file.size > 32 * 1024 * 1024) throw new Error("that file is too large to be a save");
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error("that file is not a save (unreadable JSON)");
  }
}

export function gameTime(tick: number, tps: number) {
  const s = Math.floor(tick / tps);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
