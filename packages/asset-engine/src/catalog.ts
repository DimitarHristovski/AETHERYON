/**
 * The foundational asset catalog: 101 slots every subrace must fill.
 * Slots are generic roles; `adaptations.ts` reinterprets them per race and subrace.
 */

export type PresetKey = "building" | "character" | "creature" | "item" | "heraldry";

export type AssetGroup =
  | "buildings"
  | "civilians"
  | "military"
  | "wildlife"
  | "magical-creatures"
  | "mounts"
  | "legendary-creatures"
  | "bosses"
  | "weapons"
  | "armor"
  | "royals"
  | "artifacts"
  | "siege"
  | "heraldry";

export type Slot = {
  group: AssetGroup;
  /** Unique within the group; used in storage keys. */
  key: string;
  label: string;
  /** Generic brief; the prompt engine adds culture, identity and framing. */
  brief: string;
  preset: PresetKey;
  /** Buildings: five visible upgrade tiers. */
  tiered?: boolean;
  /** Weapons and armour: five rarities. */
  rarities?: boolean;
};

type Def = [key: string, label: string, brief: string];

const make = (
  group: AssetGroup,
  preset: PresetKey,
  defs: Def[],
  extra: Partial<Slot> = {},
): Slot[] => defs.map(([key, label, brief]) => ({ group, key, label, brief, preset, ...extra }));

const numbered = (group: AssetGroup, n: number, label: string, brief: string): Slot[] =>
  Array.from({ length: n }, (_, i) => ({
    group,
    key: `${group}-${String(i + 1).padStart(2, "0")}`,
    label: `${label} ${i + 1}`,
    brief,
    preset: "creature" as const,
  }));

export const catalog: Slot[] = [
  ...make(
    "buildings",
    "building",
    [
      ["castle", "Royal castle or palace", "the seat of the ruling dynasty, a royal castle or palace"],
      ["town-hall", "Town hall", "the civic hall where the settlement is governed"],
      ["house", "Residential house", "an ordinary family dwelling"],
      ["barracks", "Barracks", "a barracks housing and training soldiers"],
      ["archery-range", "Archery range", "a range for training archers or ranged specialists"],
      ["stables", "Stables or creature sanctuary", "stables or a sanctuary for mounts and beasts"],
      ["blacksmith", "Blacksmith", "a smithy where arms and tools are forged by hand"],
      ["mage-tower", "Mage tower", "a tower for the study and practice of magic"],
      ["temple", "Temple", "a temple of the ancestral faith"],
      ["marketplace", "Marketplace", "a marketplace where goods are traded"],
      ["tavern", "Tavern or gathering hall", "a tavern or communal gathering hall"],
      ["farm", "Farm or food production", "a structure that produces food for the settlement"],
      ["workshop", "Magical workshop", "a workshop for enchanting, alchemy or magical craft"],
      ["library", "Library or knowledge sanctuary", "a place where knowledge is kept"],
      ["watchtower", "Defensive watchtower", "a defensive watchtower"],
      ["sanctuary", "Exclusive sanctuary", "a sanctuary found only in this subrace's lands, expressing its unique identity"],
    ],
    { tiered: true },
  ),
  ...make("civilians", "character", [
    ["gatherer", "Farmer or gatherer", "a farmer or resource gatherer at work"],
    ["merchant", "Merchant", "a merchant with their wares"],
    ["artisan", "Artisan", "an artisan with the tools of their craft"],
    ["scholar", "Scholar", "a scholar with books or records"],
    ["priest", "Religious representative", "a representative of the faith"],
    ["citizen", "Ordinary citizen", "an ordinary citizen in everyday clothing"],
  ]),
  ...make("military", "character", [
    ["light-infantry", "Light infantry", "a light infantry soldier"],
    ["heavy-infantry", "Heavy infantry", "a heavy infantry soldier"],
    ["shield-guardian", "Shield guardian", "a shield guardian holding the line"],
    ["spear-warrior", "Spear warrior", "a spear warrior"],
    ["ranged", "Archer or ranged specialist", "an archer or ranged specialist"],
    ["mounted", "Mounted warrior", "a mounted warrior on a native mount"],
    ["assassin", "Assassin", "an assassin"],
    ["battle-mage", "Battle mage", "a battle mage casting"],
    ["healer", "Healer", "a battlefield healer"],
    ["summoner", "Summoner", "a summoner with a summoned entity"],
    ["royal-guard", "Elite royal guard", "an elite member of the royal guard"],
    ["legendary-unit", "Legendary unit", "the subrace's unique legendary unit"],
  ]),
  ...numbered("wildlife", 8, "Wild animal", "an original native wild animal, anatomically adapted to its habitat"),
  ...numbered("magical-creatures", 12, "Magical creature", "an original magical creature native to these lands"),
  ...numbered("mounts", 6, "Mount", "an original rideable mount, shown with culturally appropriate tack"),
  ...numbered("legendary-creatures", 3, "Legendary creature", "an original legendary creature of myth and great age"),
  ...numbered("bosses", 3, "Boss", "an original formidable boss creature with a distinctive silhouette"),
  ...make(
    "weapons",
    "item",
    [
      ["sword", "Sword", "a one-handed sword"],
      ["greatsword", "Greatsword", "a two-handed greatsword"],
      ["axe", "Axe", "a one-handed axe"],
      ["greataxe", "Greataxe", "a two-handed greataxe"],
      ["dagger", "Dagger", "a dagger"],
      ["spear", "Spear", "a spear"],
      ["hammer", "Hammer", "a war hammer"],
      ["mace", "Mace", "a mace"],
      ["bow", "Bow", "a bow"],
      ["staff", "Staff", "a magical staff"],
      ["focus", "Wand or focus", "a wand or magical focus"],
      ["shield", "Shield", "a shield"],
    ],
    { rarities: true },
  ),
  ...make(
    "armor",
    "character",
    [
      ["civilian", "Civilian clothing", "civilian or adventurer clothing displayed on a neutral mannequin pose"],
      ["light", "Light armour", "a light armour set"],
      ["medium", "Medium armour", "a medium armour set"],
      ["heavy", "Heavy armour", "a heavy armour set"],
      ["royal", "Royal armour", "a royal armour set"],
      ["legendary", "Legendary armour", "a legendary armour set"],
    ],
    { rarities: true },
  ),
  ...make("royals", "character", [
    ["monarch", "Monarch", "the reigning monarch or ruler"],
    ["consort", "Consort, heir or co-ruler", "the royal consort, heir or co-ruler"],
    ["commander", "Military commander", "the supreme military commander"],
    ["spiritual-leader", "Spiritual leader", "the high priest, archmage or spiritual leader"],
  ]),
  ...make("artifacts", "item", [
    ["crown", "Royal crown", "the royal crown"],
    ["sacred-weapon", "Sacred weapon", "a sacred weapon of legend"],
    ["grimoire", "Ancient grimoire", "an ancient grimoire"],
    ["relic", "Religious relic", "a religious relic"],
    ["gemstone", "Magical gemstone", "a magical gemstone"],
    ["treasure", "Ancestral treasure", "an ancestral treasure"],
  ]),
  ...make("siege", "building", [
    ["ram", "Battering ram", "a hand-built battering ram with a protective roof"],
    ["catapult", "Catapult", "a torsion catapult of wood and rope"],
    ["siege-tower", "Siege tower", "a wheeled timber siege tower"],
    ["magical-siege", "Magical siege work", "a magical siege work unique to this culture"],
  ]),
  ...make("heraldry", "heraldry", [
    ["flag", "National flag", "the national flag"],
    ["coat-of-arms", "Royal coat of arms", "the royal coat of arms"],
    ["banner", "Military banner", "the military war banner"],
  ]),
];

export const slotsByGroup = catalog.reduce<Record<AssetGroup, Slot[]>>(
  (acc, s) => {
    (acc[s.group] ??= []).push(s);
    return acc;
  },
  {} as Record<AssetGroup, Slot[]>,
);

export const getSlot = (group: string, key: string) =>
  catalog.find((s) => s.group === group && s.key === key);

export const groupLabels: Record<AssetGroup, string> = {
  buildings: "Buildings",
  civilians: "Civilians",
  military: "Military units",
  wildlife: "Wild animals",
  "magical-creatures": "Magical creatures",
  mounts: "Mounts",
  "legendary-creatures": "Legendary creatures",
  bosses: "Bosses",
  weapons: "Weapons",
  armor: "Armour sets",
  royals: "Royal characters",
  artifacts: "Sacred artifacts",
  siege: "Siege structures",
  heraldry: "Heraldry",
};

export const TIERS = ["Basic", "Established", "Advanced", "Royal", "Legendary"] as const;
export const RARITIES = ["common", "rare", "epic", "legendary", "mythic"] as const;
export type Rarity = (typeof RARITIES)[number];
