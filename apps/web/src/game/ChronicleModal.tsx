"use client";

import { Modal } from "./Statecraft";
import { useGameUi } from "./store";
import { actionButton } from "./ui";

/** Narrated discoveries, as told by the game server. The web app carries none of this text itself. */
export function ChronicleModal() {
  const chronicle = useGameUi((s) => s.chronicle);
  const open = useGameUi((s) => s.chronicleOpen);
  const set = useGameUi((s) => s.set);
  if (open === null) return null;
  const entry = chronicle[open];
  return (
    <Modal title="Chronicle" onClose={() => set({ chronicleOpen: null })}>
      {entry ? (
        <article className="mt-3 max-w-2xl">
          <h3 className="font-display text-lg text-gold-bright">{entry.title}</h3>
          {entry.paragraphs.map((p, i) => (
            <p key={i} className="mt-2 leading-relaxed">
              {p}
            </p>
          ))}
        </article>
      ) : (
        <p className="mt-3 text-parchment-dim">Nothing has been recorded yet.</p>
      )}
      {chronicle.length > 1 && (
        <nav aria-label="Chronicle entries" className="mt-4 flex flex-wrap gap-1.5">
          {chronicle.map((c, i) => (
            <button key={`${c.kind}-${c.site}`} type="button" className={`${actionButton} ${i === open ? "text-gold-bright" : ""}`} onClick={() => set({ chronicleOpen: i })}>
              {c.title.toUpperCase()}
            </button>
          ))}
        </nav>
      )}
    </Modal>
  );
}
