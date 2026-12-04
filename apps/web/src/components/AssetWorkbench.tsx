"use client";

import { useMemo, useState } from "react";
import {
  buildPrompt,
  catalog,
  DIRECTIONS,
  groupLabels,
  PromptError,
  RARITIES,
  TIERS,
  type AssetGroup,
  type Direction,
  type Rarity,
} from "@aetheryon/asset-engine";
import { kingdoms, races } from "@aetheryon/lore";
import { getVisualProfile } from "@aetheryon/lore/visual";
import { Heraldry } from "@/components/Heraldry";

const field =
  "frame w-full rounded-none bg-stone-900 px-3 py-2 text-base text-parchment focus-visible:outline focus-visible:outline-gold";
const groups = Object.keys(groupLabels) as AssetGroup[];

function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("copied");
        } catch {
          setState("failed");
        }
        setTimeout(() => setState("idle"), 1500);
      }}
      className="frame frame-link px-3 py-1 font-display text-xs tracking-widest text-gold-bright"
    >
      {state === "copied" ? "COPIED" : state === "failed" ? "COPY FAILED" : label}
    </button>
  );
}

export function AssetWorkbench() {
  const [raceSlug, setRaceSlug] = useState(races[0]!.slug);
  const raceKingdoms = useMemo(() => kingdoms.filter((k) => k.race.slug === raceSlug), [raceSlug]);
  const [kingdomSlug, setKingdomSlug] = useState(raceKingdoms[0]!.slug);
  const [group, setGroup] = useState<AssetGroup>("buildings");
  const groupSlots = useMemo(() => catalog.filter((s) => s.group === group), [group]);
  const [slotKey, setSlotKey] = useState(groupSlots[0]!.key);
  const [tier, setTier] = useState(1);
  const [rarity, setRarity] = useState<Rarity>("common");
  const [purpose, setPurpose] = useState<"gameplay" | "concept">("gameplay");
  const [direction, setDirection] = useState<Direction | "">("");
  const [entityName, setEntityName] = useState("");
  const [entityDescription, setEntityDescription] = useState("");

  const kingdom = kingdoms.find((k) => k.slug === kingdomSlug)!;
  const slot = groupSlots.find((s) => s.key === slotKey) ?? groupSlots[0]!;
  const profile = getVisualProfile(kingdom.slug)!;
  const facingAllowed = purpose === "gameplay" && (slot.preset === "character" || slot.preset === "creature");

  const result = (() => {
    try {
      return {
        ok: true as const,
        value: buildPrompt({
          kingdom: kingdom.slug,
          group: slot.group,
          slot: slot.key,
          tier: slot.tiered ? tier : undefined,
          rarity: slot.rarities ? rarity : undefined,
          purpose,
          direction: facingAllowed && direction ? direction : undefined,
          entityName: entityName.trim() || undefined,
          entityDescription: entityDescription.trim() || undefined,
        }),
      };
    } catch (e) {
      return { ok: false as const, error: e instanceof PromptError ? e.message : String(e) };
    }
  })();

  return (
    <div className="grid gap-8 lg:grid-cols-[22rem_1fr]">
      {/* Selection */}
      <form className="space-y-4" onSubmit={(e) => e.preventDefault()} aria-label="Asset selection">
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Civilization</span>
          <select
            className={field}
            value={raceSlug}
            onChange={(e) => {
              setRaceSlug(e.target.value);
              setKingdomSlug(kingdoms.find((k) => k.race.slug === e.target.value)!.slug);
            }}
          >
            {races.map((r) => (
              <option key={r.slug} value={r.slug}>
                {r.plural}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Subrace / kingdom</span>
          <select className={field} value={kingdomSlug} onChange={(e) => setKingdomSlug(e.target.value)}>
            {raceKingdoms.map((k) => (
              <option key={k.slug} value={k.slug}>
                {k.subrace} — {k.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Category</span>
          <select
            className={field}
            value={group}
            onChange={(e) => {
              const g = e.target.value as AssetGroup;
              setGroup(g);
              setSlotKey(catalog.find((s) => s.group === g)!.key);
            }}
          >
            {groups.map((g) => (
              <option key={g} value={g}>
                {groupLabels[g]} ({catalog.filter((s) => s.group === g).length})
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Asset</span>
          <select className={field} value={slot.key} onChange={(e) => setSlotKey(e.target.value)}>
            {groupSlots.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {slot.tiered && (
          <label className="block">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">Upgrade tier</span>
            <select className={field} value={tier} onChange={(e) => setTier(Number(e.target.value))}>
              {TIERS.map((t, i) => (
                <option key={t} value={i + 1}>
                  Tier {["I", "II", "III", "IV", "V"][i]} — {t}
                </option>
              ))}
            </select>
          </label>
        )}
        {slot.rarities && (
          <label className="block">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">Rarity</span>
            <select className={field} value={rarity} onChange={(e) => setRarity(e.target.value as Rarity)}>
              {RARITIES.map((r) => (
                <option key={r} value={r}>
                  {r[0]!.toUpperCase() + r.slice(1)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">View</span>
          <select className={field} value={purpose} onChange={(e) => setPurpose(e.target.value as "gameplay" | "concept")}>
            <option value="gameplay">Gameplay sprite (strict top-down)</option>
            <option value="concept">Concept reference (angled)</option>
          </select>
        </label>
        {facingAllowed && (
          <label className="block">
            <span className="font-display text-xs tracking-widest text-bronze uppercase">Facing</span>
            <select className={field} value={direction} onChange={(e) => setDirection(e.target.value as Direction | "")}>
              <option value="">Unspecified</option>
              {DIRECTIONS.map((d) => (
                <option key={d} value={d}>
                  {d[0]!.toUpperCase() + d.slice(1)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Entity name (optional)</span>
          <input
            className={field}
            value={entityName}
            onChange={(e) => setEntityName(e.target.value)}
            placeholder="e.g. Glacial Sabercat"
          />
        </label>
        <label className="block">
          <span className="font-display text-xs tracking-widest text-bronze uppercase">Entity description (optional)</span>
          <textarea
            className={`${field} min-h-24`}
            value={entityDescription}
            onChange={(e) => setEntityDescription(e.target.value)}
            placeholder="Anatomy, materials, distinguishing features…"
          />
        </label>
      </form>

      {/* Identity + prompt */}
      <div className="min-w-0 space-y-6">
        <section className="frame p-5" aria-label="Visual identity profile">
          <div className="flex items-start gap-4">
            <Heraldry id={`wb-${kingdom.slug}`} heraldry={kingdom.heraldry} size={56} />
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-2xl text-gold-bright">{kingdom.subrace}</h2>
              <p className="text-sm text-bronze">
                {kingdom.name} · {kingdom.race.continent.name} · profile{" "}
                <span className={profile.detail === "complete" ? "text-gold-bright" : "text-parchment-dim"}>
                  {profile.detail}
                </span>
              </p>
            </div>
            <div className="flex gap-1" aria-label="Palette">
              {(["primary", "secondary", "accent"] as const).map((k) => (
                <div key={k} className="text-center">
                  <div
                    className="h-10 w-10 border border-bronze/60"
                    style={{ background: profile.palette[k] }}
                    title={`${k} ${profile.palette[k]}`}
                  />
                  <span className="text-[10px] text-parchment-dim">{profile.palette[k]}</span>
                </div>
              ))}
            </div>
          </div>
          <dl className="mt-4 grid gap-x-6 gap-y-2 text-base md:grid-cols-2">
            {(
              [
                ["Materials", profile.materials.join(", ")],
                ["Architecture", profile.architecture],
                ["Anatomy", profile.anatomy],
                ["Attire", profile.attire],
                ["Magic", profile.magic],
                ["Atmosphere", profile.atmosphere],
                ["Flora", profile.flora],
                ["Fauna", profile.fauna],
              ] as const
            ).map(([t, v]) => (
              <div key={t}>
                <dt className="font-display text-xs tracking-widest text-bronze uppercase">{t}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        {result.ok ? (
          <section className="space-y-4" aria-label="Generated prompt">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-xl text-gold-bright">{result.value.label}</h2>
              <p className="text-sm text-parchment-dim">
                {result.value.width}×{result.value.height} · {result.value.background} · hash{" "}
                <code>{result.value.inputHash}</code> · engine v{result.value.engineVersion}
              </p>
            </div>
            <div className="frame p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-display text-xs tracking-widest text-bronze uppercase">Prompt</h3>
                <CopyButton text={result.value.prompt} label="COPY PROMPT" />
              </div>
              <pre className="font-serif text-base whitespace-pre-wrap">{result.value.prompt}</pre>
            </div>
            <div className="frame p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-display text-xs tracking-widest text-bronze uppercase">Negative prompt</h3>
                <CopyButton text={result.value.negativePrompt} label="COPY NEGATIVE" />
              </div>
              <p className="text-base text-parchment-dim">{result.value.negativePrompt}</p>
            </div>
          </section>
        ) : (
          <p role="alert" className="frame border-ember p-4 text-ember">
            {result.error}
          </p>
        )}
      </div>
    </div>
  );
}
