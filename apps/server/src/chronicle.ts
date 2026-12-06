/**
 * The chronicle: what an ancient sanctuary reveals, narrated only by the game server and only
 * after the discovery is verified. This is the one place the game reads restricted divine lore.
 *
 * - A sanctuary reveals the Aevaryn, the order that raised it and the land beyond every map
 *   (restricted lore, revealed by a narrative trigger).
 * - The presence is never named. The sealed record is consulted for its rules (an encounter needs a
 *   narrative trigger, power is never shown, it cannot be summoned) but none of its facts are sent.
 *
 * Every narration is written to the audit log.
 */
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { aevaryn, divineOrders, vaelUnar } from "@aetheryon/lore/restricted";
import type { Chronicle } from "@aetheryon/networking";
import { inspectSave, SaveLoader, type GameSession } from "@aetheryon/simulation";
import { Sanctuary } from "@aetheryon/game-engine";

// The sealed rules this module relies on; a change to them must be a deliberate code change here.
if (!vaelUnar.gameplay.encounterPolicy.requiresNarrativeTrigger || vaelUnar.gameplay.showPowerLevel || vaelUnar.gameplay.summonable) {
  throw new Error("chronicle: sealed encounter rules changed; review the presence narration");
}

export function sanctuaryChronicle(index: number, site: number): Chronicle {
  const order = divineOrders[index % divineOrders.length]!;
  return {
    kind: "sanctuary",
    site,
    title: `A sanctuary of the ${order.name}`,
    paragraphs: [
      `The stones bear no tool marks. Your scholars find glyphs older than any script they know; the few elders who will speak of them call them the ${aevaryn.writingSystem}.`,
      `The glyphs name a people, the ${aevaryn.race.plural}, whose tongue is ${aevaryn.language.name}, ${aevaryn.language.epithet}. This place was raised by those among them called the ${order.name}: ${lowerFirst(order.description)}`,
      `The glyphs point beyond every map your cartographers have drawn, to a land called ${aevaryn.homeland.name}. It lies on no chart, and your envoys can find no road to it.`,
      `Whatever was kept here has passed to your kingdom.`,
    ],
  };
}

export function presenceChronicle(site: number): Chronicle {
  return {
    kind: "presence",
    site,
    title: "The stillness",
    paragraphs: [
      "At the sanctuary every weapon was lowered at once. No one gave the order, and no one could raise a blade again until it had passed.",
      "Someone stood among the stones. No witness saw them arrive; afterwards no two witnesses agreed on the face, the voice, or how tall they were.",
      "They asked for nothing, claimed nothing and gave no name. They looked at your people for a while, as one might look at an interesting stone, and then they were no longer there.",
    ],
  };
}

function lowerFirst(s: string) {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

export type ChronicleRequest = { save: unknown; kind: "sanctuary" | "presence"; site: number };

/**
 * Verifies that the saved game really contains the discovery (by replaying it) and returns its
 * narration. Replays a slice at a time so other games on the server keep running.
 */
export async function verifyAndNarrate(req: ChronicleRequest): Promise<{ ok: true; chronicle: Chronicle; player: number } | { ok: false; reason: string }> {
  if ((req.kind !== "sanctuary" && req.kind !== "presence") || !Number.isSafeInteger(req.site) || req.site <= 0) {
    return { ok: false, reason: "malformed request" };
  }
  const inspected = inspectSave(req.save);
  if (!inspected.ok) return inspected;
  const loader = new SaveLoader(inspected.save);
  let session: GameSession | null = null;
  for (;;) {
    const r = loader.run(2000);
    if (r !== null) {
      if ("ok" in r) return r;
      session = r;
      break;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  const player = inspected.save.player;
  const sc = session.world.get(req.site, Sanctuary);
  if (!sc || !sc.discoveredBy.includes(player)) return { ok: false, reason: "your kingdom has not reached that sanctuary" };
  if (req.kind === "presence") {
    const pr = session.presence;
    if (!pr || pr.player !== player || pr.site !== req.site) return { ok: false, reason: "nothing of the kind happened there" };
    return { ok: true, chronicle: presenceChronicle(req.site), player };
  }
  return { ok: true, chronicle: sanctuaryChronicle(sc.index, req.site), player };
}

/** Append-only record of every revelation. */
export class ChronicleAudit {
  constructor(private readonly file: string | null) {}
  async record(entry: { source: "room" | "save" | "campaign"; kind: Chronicle["kind"] | "reaction"; site: number; player?: number; room?: string; tick?: number; campaign?: string }) {
    if (!this.file) return;
    await mkdir(dirname(this.file), { recursive: true });
    await appendFile(this.file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  }
}
