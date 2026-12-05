/**
 * Persistent games: each running room is written to disk as JSON (setup + command log + checksum)
 * so games survive a server restart. Writes are atomic (temp file, then rename).
 */
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { roomCodeSchema } from "@aetheryon/networking";
import { SIMULATION_VERSION } from "@aetheryon/simulation";
import type { Room, RoomRecord } from "./room";

export interface RoomStore {
  loadAll(): Promise<RoomRecord[]>;
  save(room: Room): Promise<void>;
  remove(code: string): Promise<void>;
}

export class FileRoomStore implements RoomStore {
  constructor(
    private readonly dir: string,
    private readonly log: (msg: string) => void = () => {},
  ) {}

  async loadAll(): Promise<RoomRecord[]> {
    await mkdir(this.dir, { recursive: true });
    const out: RoomRecord[] = [];
    for (const file of await readdir(this.dir)) {
      if (!file.endsWith(".json")) continue;
      try {
        const data = JSON.parse(await readFile(join(this.dir, file), "utf8")) as RoomRecord;
        if (data.format !== "aetheryon-room" || data.version !== SIMULATION_VERSION) {
          this.log(`skipping ${file}: saved by an incompatible version`);
          continue;
        }
        out.push(data);
      } catch {
        this.log(`skipping ${file}: unreadable`);
      }
    }
    return out;
  }

  async save(room: Room) {
    const code = roomCodeSchema.parse(room.code);
    await mkdir(this.dir, { recursive: true });
    const path = join(this.dir, `${code}.json`);
    await writeFile(`${path}.tmp`, JSON.stringify(room.record()));
    await rename(`${path}.tmp`, path);
  }

  async remove(code: string) {
    const valid = roomCodeSchema.safeParse(code);
    if (valid.success) await rm(join(this.dir, `${valid.data}.json`), { force: true });
  }
}
