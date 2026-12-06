/**
 * The heavens of Aetheryon (public lore). The planet circles a binary pair of suns, the golden
 * Solenne and its smaller ember companion Vyr, which turn about each other in a slow dance; three
 * moons attend the planet, five sister worlds wander the system, and the night sky holds the
 * constellations every people of the known world steers and tells stories by.
 *
 * Sky positions are fractions of the night sky's span (x from the left, y from the top).
 */

export type Sun = {
  slug: string;
  name: string;
  title: string;
  description: string;
  color: string;
  /** Share of the light that reaches Aetheryon. */
  light: number;
  /** Apparent radius in screen pixels at the planet view's scale. */
  radius: number;
};

export type Moon = {
  slug: string;
  name: string;
  title: string;
  description: string;
  color: string;
  /** Radius, as a share of the planet's. */
  size: number;
  /** Orbit radius, in planet radii. */
  orbit: number;
  /** Seconds of real time per orbit in the planet view. */
  period: number;
  /** Tilt of the orbit towards the viewer, in degrees. */
  inclination: number;
  /** Where in its orbit the moon starts, in degrees. */
  phase: number;
};

export type Planet = {
  slug: string;
  name: string;
  title: string;
  description: string;
  color: string;
  /** Apparent radius in screen pixels. */
  radius: number;
  sky: [number, number];
  ringed: boolean;
};

export type Constellation = {
  slug: string;
  name: string;
  description: string;
  stars: [number, number][];
  /** Pairs of star indices joined by the figure's lines. */
  lines: [number, number][];
};

export const suns: Sun[] = [
  {
    slug: "solenne",
    name: "Solenne",
    title: "The Golden Sun",
    description: "The greater of the twin suns, whose light ripens every harvest of the known world.",
    color: "#fff1cf",
    light: 1,
    radius: 26,
  },
  {
    slug: "vyr",
    name: "Vyr",
    title: "The Ember Sun",
    description: "Solenne's smaller, redder companion. The two suns turn about each other; when Vyr rides high, the evenings burn crimson.",
    color: "#ff8a5c",
    light: 0.42,
    radius: 13,
  },
];

export const moons: Moon[] = [
  {
    slug: "seren",
    name: "Seren",
    title: "The Silver Moon",
    description: "The great pale moon that rules the tides and the calendars of most peoples.",
    color: "#d9dde6",
    size: 0.2,
    orbit: 2.6,
    period: 140,
    inclination: 18,
    phase: 40,
  },
  {
    slug: "orrin",
    name: "Orrin",
    title: "The Red Moon",
    description: "A rust-red moon on a wide, slow orbit; soldiers call its rising the war-lamp.",
    color: "#c0694a",
    size: 0.12,
    orbit: 3.6,
    period: 230,
    inclination: -12,
    phase: 200,
  },
  {
    slug: "lysa",
    name: "Lysa",
    title: "The Pale Wanderer",
    description: "A small, swift moon of blue ice that crosses the sky several times a night.",
    color: "#a9cdf0",
    size: 0.07,
    orbit: 1.75,
    period: 55,
    inclination: 30,
    phase: 120,
  },
];

export const planets: Planet[] = [
  {
    slug: "veyl",
    name: "Veyl",
    title: "The Evening Star",
    description: "The innermost world, a white blaze close to the suns at dusk and dawn.",
    color: "#f6f1e4",
    radius: 4,
    sky: [0.2, 0.3],
    ringed: false,
  },
  {
    slug: "caldris",
    name: "Caldris",
    title: "The Rust World",
    description: "A red desert world, nearer the suns than Aetheryon.",
    color: "#c8613d",
    radius: 6,
    sky: [0.08, 0.62],
    ringed: false,
  },
  {
    slug: "ithrael",
    name: "Ithrael",
    title: "The Ringed Giant",
    description: "A banded giant of storms and gold, girdled by a great ring of ice.",
    color: "#d8b57a",
    radius: 15,
    sky: [0.14, 0.86],
    ringed: true,
  },
  {
    slug: "morvayne",
    name: "Morvayne",
    title: "The Drowned Giant",
    description: "A deep-blue giant far beyond the moons, wrapped in endless cloud.",
    color: "#5b86c9",
    radius: 9,
    sky: [0.9, 0.9],
    ringed: false,
  },
  {
    slug: "nymeris",
    name: "Nymeris",
    title: "The Green Wanderer",
    description: "A faint sea-green world at the edge of the suns' reach.",
    color: "#7fc4a6",
    radius: 3,
    sky: [0.58, 0.07],
    ringed: false,
  },
];

export const constellations: Constellation[] = [
  {
    slug: "crown-of-ages",
    name: "The Crown of Ages",
    description: "Five stars in an arc, said to be the crown of the first kings, hung in the sky when the last of them died.",
    stars: [[0.3, 0.12], [0.34, 0.07], [0.38, 0.1], [0.42, 0.06], [0.46, 0.11]],
    lines: [[0, 1], [1, 2], [2, 3], [3, 4]],
  },
  {
    slug: "serpent",
    name: "The Serpent",
    description: "A long winding chain of stars; sailors follow its head to the south.",
    stars: [[0.03, 0.4], [0.06, 0.45], [0.05, 0.5], [0.09, 0.54], [0.08, 0.6], [0.12, 0.66], [0.11, 0.72]],
    lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]],
  },
  {
    slug: "forge",
    name: "The Forge",
    description: "An anvil of four stars with a bright hammer-star above; smiths of every race light their first fire beneath it.",
    stars: [[0.22, 0.48], [0.29, 0.48], [0.27, 0.53], [0.24, 0.53], [0.26, 0.42]],
    lines: [[0, 1], [1, 2], [2, 3], [3, 0], [4, 1]],
  },
  {
    slug: "great-wolf",
    name: "The Great Wolf",
    description: "A running wolf that chases the twin suns across the year and never catches them.",
    stars: [[0.66, 0.16], [0.7, 0.13], [0.74, 0.16], [0.79, 0.15], [0.72, 0.21], [0.8, 0.21], [0.62, 0.13]],
    lines: [[6, 0], [0, 1], [1, 2], [2, 3], [2, 4], [3, 5]],
  },
  {
    slug: "twin-flames",
    name: "The Twin Flames",
    description: "Two bright stars side by side, the heavens' echo of Solenne and Vyr.",
    stars: [[0.88, 0.32], [0.91, 0.33], [0.895, 0.38]],
    lines: [[0, 2], [1, 2]],
  },
  {
    slug: "hourglass",
    name: "The Hourglass",
    description: "Five stars that mark the turning of the seasons; when it stands upright, the year begins.",
    stars: [[0.84, 0.52], [0.9, 0.52], [0.87, 0.58], [0.84, 0.64], [0.9, 0.64]],
    lines: [[0, 1], [1, 2], [2, 0], [2, 3], [3, 4], [4, 2]],
  },
  {
    slug: "lantern",
    name: "The Lantern",
    description: "A small bright box of stars that travellers say never sets for the lost.",
    stars: [[0.4, 0.92], [0.44, 0.92], [0.44, 0.97], [0.4, 0.97], [0.42, 0.88]],
    lines: [[0, 1], [1, 2], [2, 3], [3, 0], [4, 0], [4, 1]],
  },
  {
    slug: "broken-blade",
    name: "The Broken Blade",
    description: "A sword snapped in two, remembered by every army as the sign of a war that no one won.",
    stars: [[0.62, 0.84], [0.66, 0.88], [0.7, 0.92], [0.73, 0.86], [0.76, 0.9]],
    lines: [[0, 1], [1, 2], [3, 4]],
  },
];

export const heavens = {
  summary:
    "Aetheryon circles a binary pair of suns, golden Solenne and the ember Vyr, attended by three moons and five sister worlds.",
  suns,
  moons,
  planets,
  constellations,
};
