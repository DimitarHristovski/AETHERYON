/**
 * Place names in each race's style, built from syllables that follow the phonology of its
 * language in the lore (Arathian's clear vowels, Khardunic's stacked consonants, Ghorak's glottal
 * stops…). Deterministic: the same seed always yields the same names.
 */
import type { Rng } from "@aetheryon/game-engine";

type Style = {
  start: string[];
  mid: string[];
  end: string[];
  /** Province name patterns ({n} = generated name). */
  province: string[];
  /** Settlement name patterns. */
  settlement: string[];
  /** Territory name patterns. */
  territory: string[];
};

const STYLES: Record<string, Style> = {
  humans: {
    start: ["Ash", "Bel", "Bram", "Cal", "Dun", "Eld", "Fen", "Gar", "Hal", "Kel", "Mar", "Nor", "Ost", "Ros", "Stan", "Thorn", "Wes", "Wyn", "Ald", "Bray"],
    mid: ["", "", "e", "a", "in", "ar", "en", "or"],
    end: ["ford", "wick", "mere", "ham", "ton", "bury", "dale", "field", "brook", "stead", "crest", "gate", "moor", "vale", "holm"],
    province: ["March of {n}", "{n}shire", "Duchy of {n}", "County of {n}", "{n} Vale", "Barony of {n}"],
    settlement: ["{n}", "{n}", "{n}", "Old {n}", "{n} Cross", "Saint {n}"],
    territory: ["{n} Downs", "{n} Fields", "{n} Reach", "{n} Hundred", "{n} Wold", "{n}"],
  },
  elves: {
    start: ["Ael", "Cael", "Eil", "Fae", "Ith", "Lir", "Lua", "Mir", "Nim", "Quel", "Sil", "Syl", "Tha", "Vae", "Yl", "El"],
    mid: ["a", "e", "ia", "ae", "o", "", "il", "an"],
    end: ["thas", "ndel", "wen", "lith", "ras", "nor", "vara", "riel", "lin", "dor", "sil", "thien", "mar"],
    province: ["{n} Weald", "Glades of {n}", "{n} Ithil", "Realm of {n}", "{n} Vael"],
    settlement: ["{n}", "{n}", "Sil'{n}", "Quel'{n}", "{n} Ardh"],
    territory: ["{n} Glade", "{n} Wood", "{n} Mere", "{n}", "{n} Hollow"],
  },
  dwarves: {
    start: ["Bar", "Dur", "Kaz", "Khar", "Grim", "Thor", "Mor", "Zhar", "Dum", "Brok", "Kar", "Gund", "Tor", "Ulf"],
    mid: ["", "", "a", "u", "ak", "un", "or"],
    end: ["dum", "grim", "rak", "hold", "duin", "zak", "bar", "dor", "thrum", "gund", "mak", "rek"],
    province: ["Hold of {n}", "{n} Deeps", "Karak {n}", "{n} Thanedom", "{n} Delvings"],
    settlement: ["Karak {n}", "{n}", "{n}hold", "Barak {n}", "{n} Gate"],
    territory: ["{n} Shafts", "{n} Crags", "{n} Pass", "{n}", "{n} Heights"],
  },
  orcs: {
    start: ["Gor", "Grom", "Rak", "Mok", "Ur", "Ghor", "Kar", "Dro", "Zug", "Thar", "Bor", "Krag", "Og"],
    mid: ["'", "", "a", "u", "'k", "o"],
    end: ["gash", "thar", "zul", "mok", "rak", "gor", "dar", "tash", "kesh", "lok", "grim", "nak"],
    province: ["{n} Clanlands", "Warlands of {n}", "{n} Totem", "{n} Horde-reach"],
    settlement: ["{n}", "Grom'{n}", "{n} Camp", "{n}"],
    territory: ["{n} Canyon", "{n} Steppe", "{n} Bluffs", "{n}", "{n} Wastes"],
  },
  beastfolk: {
    start: ["Rha", "Ka", "Sha", "Ursa", "Tala", "Fen", "Lio", "Cer", "Vul", "Aqui", "Bris", "Ophi", "Hru"],
    mid: ["", "a", "ri", "o", "na", "ru"],
    end: ["kar", "mane", "ruk", "shan", "wen", "taal", "dar", "rha", "lorn", "khan", "vah"],
    province: ["{n} Huntlands", "Pride of {n}", "{n} Spirit-ground", "{n} Range"],
    settlement: ["{n}", "Den of {n}", "{n} Rock", "{n}"],
    territory: ["{n} Savannah", "{n} Grove", "{n} Trail", "{n}", "{n} Hunting-ground"],
  },
  dragonkin: {
    start: ["Ig", "Pyr", "Vhal", "Drak", "Thun", "Cry", "Terra", "Vyr", "Hydr", "Aur", "Noct", "Astr", "Gorm"],
    mid: ["a", "", "o", "ath", "ra", "u"],
    end: ["thul", "rax", "gorn", "thar", "zor", "nath", "kar", "drax", "lion", "mor", "thos"],
    province: ["{n} Dominion", "Aerie of {n}", "{n} Brood-lands", "Wyrm-march of {n}"],
    settlement: ["{n}", "Vhal {n}", "{n} Spire", "{n}"],
    territory: ["{n} Caldera", "{n} Peaks", "{n} Scorch", "{n}", "{n} Talons"],
  },
  undead: {
    start: ["Mor", "Ves", "Cal", "Noc", "Gra", "Sep", "Wra", "Mour", "Lach", "Ossu", "Pall", "Dre"],
    mid: ["", "a", "e", "i", "u", "en"],
    end: ["varium", "ghast", "fall", "mire", "shade", "crypt", "veil", "thorn", "grave", "rest", "holme"],
    province: ["Barrow-march of {n}", "{n} Mournlands", "Crypt-county of {n}", "{n} Twilight"],
    settlement: ["{n}", "Castel {n}", "{n}", "Necro {n}"],
    territory: ["{n} Moor", "{n} Barrows", "{n} Mistwood", "{n}", "{n} Fen"],
  },
  demons: {
    start: ["Mal", "Pyr", "Vhorr", "Brim", "Khao", "Sang", "Umbr", "Dread", "Vel", "Nath", "Ash", "Hell"],
    mid: ["", "a", "o", "ra", "u", "'"],
    end: ["gath", "hold", "rax", "spire", "gor", "moth", "zar", "pit", "maw", "rion", "thul"],
    province: ["Fief of {n}", "{n} Contract-lands", "Pit-domain of {n}", "{n} Seal"],
    settlement: ["{n}", "{n}", "{n} Citadel", "Vhorr {n}"],
    territory: ["{n} Rift", "{n} Cinders", "{n} Obsidian", "{n}", "{n} Chasm"],
  },
  celestials: {
    start: ["Aur", "Ser", "Sol", "Lum", "Cael", "Ast", "Sanc", "Dawn", "Cher", "Ign", "Cust"],
    mid: ["e", "a", "i", "o", "ar", ""],
    end: ["lia", "phor", "rium", "ion", "aris", "tum", "spire", "rest", "ael", "elle"],
    province: ["{n} Sanctum", "Order-lands of {n}", "{n} Radiance", "Cloudreach of {n}"],
    settlement: ["{n}", "Aegis {n}", "{n} Sanctus", "{n}"],
    territory: ["{n} Cliffs", "{n} Cloudwood", "{n} Terrace", "{n}", "{n} Heights"],
  },
  goblins: {
    start: ["Griz", "Snag", "Fiz", "Bram", "Cop", "Mire", "Hex", "Rust", "Gob", "Nack", "Twig", "Zap"],
    mid: ["", "ble", "le", "wick", "per", "o"],
    end: ["port", "bury", "hole", "wick", "spark", "bottom", "nook", "pit", "warren", "ditch", "market"],
    province: ["{n} Guild-lands", "{n} Compact", "Free Port of {n}", "{n} Warrens"],
    settlement: ["{n}", "{n}", "{n} Market", "Little {n}"],
    territory: ["{n} Bog", "{n} Scrub", "{n} Diggings", "{n}", "{n} Harbour"],
  },
  trolls: {
    start: ["Zul", "Vash", "Mak", "Ronk", "Ras", "Ama", "Kel", "Zen", "Oz", "Tak", "Ver", "Isk"],
    mid: ["'", "a", "u", "'z", "", "o"],
    end: ["zul", "teka", "kar", "amba", "tal", "zhal", "gash", "ruk", "neth", "ari", "tak"],
    province: ["{n} Tribe-lands", "Temple-reach of {n}", "{n} Causeway", "{n} Spirit-wood"],
    settlement: ["{n}", "{n}'zul", "{n}", "{n} Pyramid"],
    territory: ["{n} Jungle", "{n} Terraces", "{n} Ruins", "{n}", "{n} Reef"],
  },
  abyssals: {
    start: ["Xal", "Vor", "Nul", "Zith", "Thal", "Khaos", "Chron", "Az", "Ul", "Ny", "Qa", "Seth"],
    mid: ["'", "", "a", "o", "'th", "y"],
    end: ["vorn", "goth", "theris", "nul", "morath", "zith", "noct", "veris", "orr", "azoth", "yx"],
    province: ["{n} Fracture", "Conclave-reach of {n}", "{n} Fold", "{n} Beyond"],
    settlement: ["{n}", "{n} Absolute", "{n}", "Xal'{n}"],
    territory: ["{n} Rift", "{n} Expanse", "{n} Distortion", "{n}", "{n} Hollow"],
  },
};

function word(rng: Rng, s: Style): string {
  const w = rng.pick(s.start) + rng.pick(s.mid) + rng.pick(s.end);
  return w.replace(/'+/g, "'").replace(/^(.)/, (c) => c.toUpperCase());
}

/** A namer that never repeats a name within one race. */
export class Namer {
  private used = new Set<string>();
  constructor(private readonly rng: Rng) {}

  private unique(race: string, pattern: (n: string) => string): string {
    const s = STYLES[race] ?? STYLES.humans!;
    for (let i = 0; i < 40; i++) {
      const name = pattern(word(this.rng, s));
      if (!this.used.has(name)) {
        this.used.add(name);
        return name;
      }
    }
    // Exhausted: add a distinguishing ordinal.
    const base = pattern(word(this.rng, s));
    let n = 2;
    while (this.used.has(`${base} ${n}`)) n++;
    this.used.add(`${base} ${n}`);
    return `${base} ${n}`;
  }

  province(race: string) {
    const s = STYLES[race] ?? STYLES.humans!;
    const p = this.rng.pick(s.province);
    return this.unique(race, (n) => p.replace("{n}", n));
  }

  territory(race: string) {
    const s = STYLES[race] ?? STYLES.humans!;
    const p = this.rng.pick(s.territory);
    return this.unique(race, (n) => p.replace("{n}", n));
  }

  settlement(race: string) {
    const s = STYLES[race] ?? STYLES.humans!;
    const p = this.rng.pick(s.settlement);
    return this.unique(race, (n) => p.replace("{n}", n));
  }

  /** Reserve a name that comes from the lore (capitals) so it is never generated again. */
  reserve(name: string) {
    this.used.add(name);
  }
}
