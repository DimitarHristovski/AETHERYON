import { DEFAULT_SERVER_PORT } from "@aetheryon/networking";

/** Where the browser finds the game server (multiplayer and the chronicle). */
export function serverUrl() {
  return process.env.NEXT_PUBLIC_GAME_SERVER_URL ?? `${window.location.protocol}//${window.location.hostname}:${DEFAULT_SERVER_PORT}`;
}
