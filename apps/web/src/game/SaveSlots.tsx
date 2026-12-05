"use client";

import { useEffect, useState } from "react";
import { getKingdom } from "@aetheryon/lore";
import { createSave, type GameSession } from "@aetheryon/simulation";
import { AUTOSAVE_SLOT, deleteSave, exportSave, gameTime, listSaves, MANUAL_SLOTS, readSave, readSaveFile, writeSave, type SaveSummary, type SlotId } from "./saves";
import { actionButton } from "./ui";

const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });

export function saveName(session: GameSession) {
  const kingdom = session.players[0]!.kingdom;
  return `${getKingdom(kingdom)?.name ?? kingdom} · ${gameTime(session.tick, session.ticksPerSecond)}`;
}

/**
 * Save slots. With `session`, each manual slot can be written; every filled slot (and the
 * autosave) can be loaded, deleted or exported, and a save file can be imported.
 */
export function SaveSlots({ session, onLoad }: { session?: GameSession; onLoad: (data: unknown) => void }) {
  const [saves, setSaves] = useState<SaveSummary[] | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    listSaves()
      .then((s) => live && setSaves(s))
      .catch((e: Error) => live && (setSaves([]), setMessage({ text: e.message, bad: true })));
    return () => {
      live = false;
    };
  }, [version]);

  const act = async (work: () => Promise<string | void>) => {
    try {
      const text = await work();
      if (text) setMessage({ text, bad: false });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : String(e), bad: true });
    }
    setVersion((v) => v + 1);
  };

  const slots: SlotId[] = [AUTOSAVE_SLOT, ...MANUAL_SLOTS];
  return (
    <div className="space-y-1.5 text-sm">
      {saves === null && <p className="text-parchment-dim">Reading saves…</p>}
      {saves !== null && (
        <ul className="space-y-1">
          {slots.map((slot) => {
            const s = saves.find((x) => x.slot === slot);
            const label = slot === AUTOSAVE_SLOT ? "Autosave" : `Slot ${slot.slice(5)}`;
            if (!s && slot === AUTOSAVE_SLOT) return null;
            return (
              <li key={slot} className="flex flex-wrap items-center justify-between gap-2 border-b border-bronze/20 py-1">
                <span className="min-w-0">
                  <span className="font-display text-[11px] tracking-widest text-bronze uppercase">{label}</span>{" "}
                  {s ? (
                    <span>
                      {s.name} <span className="text-xs text-parchment-dim">· {when(s.savedAt)}</span>
                    </span>
                  ) : (
                    <span className="text-parchment-dim">empty</span>
                  )}
                </span>
                <span className="flex gap-1">
                  {session && slot !== AUTOSAVE_SLOT && (
                    <button
                      type="button"
                      className={actionButton}
                      onClick={() =>
                        act(async () => {
                          await writeSave(slot, createSave(session, { name: saveName(session), player: 0, savedAt: Date.now() }));
                          return `Saved to ${label.toLowerCase()}`;
                        })
                      }
                    >
                      {s ? "OVERWRITE" : "SAVE"}
                    </button>
                  )}
                  {s && (
                    <>
                      <button type="button" className={actionButton} onClick={() => act(async () => onLoad(await readSave(slot)))}>
                        LOAD
                      </button>
                      <button
                        type="button"
                        className={actionButton}
                        onClick={() =>
                          act(async () => {
                            const data = await readSave(slot);
                            exportSave(data as Parameters<typeof exportSave>[0]);
                          })
                        }
                      >
                        EXPORT
                      </button>
                      <button type="button" className={actionButton} aria-label={`Delete ${label}`} onClick={() => act(async () => (await deleteSave(slot), `${label} deleted`))}>
                        DELETE
                      </button>
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <label className={`${actionButton} inline-block cursor-pointer`}>
        IMPORT SAVE FILE
        <input
          type="file"
          accept=".json,application/json"
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void act(async () => onLoad(await readSaveFile(file)));
          }}
        />
      </label>
      {message && (
        <p role={message.bad ? "alert" : "status"} className={message.bad ? "text-ember" : "text-parchment-dim"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
