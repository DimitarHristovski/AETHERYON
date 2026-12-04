import { resources as resourceDefs } from "@aetheryon/game-config";

export function Panel({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`frame pointer-events-auto bg-stone-900/90 p-3 backdrop-blur ${className}`} aria-label={title}>
      <h2 className="mb-2 font-display text-[11px] tracking-[0.25em] text-bronze uppercase">{title}</h2>
      {children}
    </section>
  );
}

export const resName = (id: string) => resourceDefs.find((r) => r.id === id)?.name ?? id;

export function Cost({ cost, have }: { cost: Record<string, number>; have?: Record<string, number> }) {
  const entries = Object.entries(cost);
  if (entries.length === 0) return <span className="text-parchment-dim">free</span>;
  return (
    <span className="tabular-nums">
      {entries.map(([k, v], i) => (
        <span key={k} className={have && (have[k] ?? 0) < v ? "text-ember" : undefined}>
          {i > 0 && " · "}
          {v} {resName(k).toLowerCase()}
        </span>
      ))}
    </span>
  );
}

export const actionButton =
  "frame frame-link px-2 py-1.5 font-display text-[11px] tracking-widest disabled:cursor-not-allowed disabled:opacity-40";
