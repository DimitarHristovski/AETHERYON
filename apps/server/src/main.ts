/** Entry point: `pnpm --filter @aetheryon/server dev`. */
import { resolve } from "node:path";
import { DEFAULT_SERVER_PORT } from "@aetheryon/networking";
import { FileRoomStore } from "./persistence";
import { GameServer } from "./server";

const log = (msg: string) => console.log(`[${new Date().toISOString()}] ${msg}`);
const port = Number(process.env.PORT ?? process.env.GAME_SERVER_PORT ?? DEFAULT_SERVER_PORT);
const origins = (process.env.CORS_ORIGINS ?? "http://localhost:3000").split(",").map((o) => o.trim());
const dir = resolve(process.env.GAME_SAVE_DIR ?? ".data/rooms");

const auditFile = resolve(process.env.CHRONICLE_AUDIT_FILE ?? ".data/audit/chronicle.log");
const campaignDir = resolve(process.env.CAMPAIGN_DIR ?? ".data/campaigns");
const server = new GameServer({ port, origins, store: new FileRoomStore(dir, log), log, auditFile, campaignDir });
const actual = await server.listen();
log(`Aetheryon game server on :${actual} (origins: ${origins.join(", ")}; saves: ${dir})`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    log("saving games and shutting down");
    void server.close().then(() => process.exit(0));
  });
}
