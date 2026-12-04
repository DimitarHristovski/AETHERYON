import type { Charge, Heraldry as HeraldryData } from "@aetheryon/lore";
import { tinctureColor, tinctureName } from "@/lib/heraldry";

const SHIELD = "M10 8 H90 V58 C90 88 50 112 50 112 C50 112 10 88 10 58 Z";

const DIVISION_SECOND_FIELD: Record<string, string | null> = {
  plain: null,
  "per-pale": "M50 0 H100 V120 H50 Z",
  "per-fess": "M0 60 H100 V120 H0 Z",
  "per-bend": "M0 0 L100 120 H0 Z",
  quarterly: "M50 0 H100 V60 H50 Z M0 60 H50 V120 H0 Z",
  chevron: "M0 120 L50 54 L100 120 Z",
};

function starPoints(cx: number, cy: number, outer: number, inner: number, n = 5) {
  return Array.from({ length: n * 2 }, (_, i) => {
    const r = i % 2 === 0 ? outer : inner;
    const a = (Math.PI / n) * i - Math.PI / 2;
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
}

const sunRays = Array.from({ length: 12 }, (_, i) => {
  const a = (Math.PI / 6) * i;
  const p = (r: number) => `${(50 + r * Math.cos(a)).toFixed(1)} ${(58 + r * Math.sin(a)).toFixed(1)}`;
  return `M${p(13)} L${p(22)}`;
}).join(" ");

/** Charges are drawn in a 100×120 shield space, centred on (50, 58). */
function ChargeGlyph({ charge, fill }: { charge: Charge; fill: string }) {
  const outline = { stroke: "rgb(0 0 0 / 0.45)", strokeWidth: 1.2 };
  const line = { stroke: fill, strokeWidth: 4, strokeLinecap: "round" as const, fill: "none" };
  switch (charge) {
    case "crown":
      return <path d="M30 72 V48 L40 60 L50 42 L60 60 L70 48 V72 Z" fill={fill} {...outline} />;
    case "tower":
      return (
        <path
          d="M37 80 V52 H33 V42 H39 V47 H45 V42 H55 V47 H61 V42 H67 V52 H63 V80 Z"
          fill={fill}
          {...outline}
        />
      );
    case "sword":
      return (
        <path d="M48 32 L50 28 L52 32 V66 H62 V70 H52 V82 H48 V70 H38 V66 H48 Z" fill={fill} {...outline} />
      );
    case "star":
      return <polygon points={starPoints(50, 58, 21, 9)} fill={fill} {...outline} />;
    case "moon":
      return (
        <path d="M58 38 A21 21 0 1 0 58 78 A16 16 0 1 1 58 38 Z" fill={fill} {...outline} />
      );
    case "sun":
      return (
        <g>
          <path d={sunRays} {...line} strokeWidth={3} />
          <circle cx={50} cy={58} r={11} fill={fill} {...outline} />
        </g>
      );
    case "tree":
      return (
        <g fill={fill} {...outline}>
          <rect x={47} y={58} width={6} height={24} />
          <circle cx={50} cy={50} r={17} />
        </g>
      );
    case "mountain":
      return <path d="M26 80 L44 46 L52 58 L61 40 L76 80 Z" fill={fill} {...outline} />;
    case "wave":
      return (
        <path
          d="M28 48 q5.5 -7 11 0 t11 0 t11 0 t11 0 M28 60 q5.5 -7 11 0 t11 0 t11 0 t11 0 M28 72 q5.5 -7 11 0 t11 0 t11 0 t11 0"
          {...line}
        />
      );
    case "flame":
      return (
        <path
          d="M50 32 C62 48 68 56 63 69 C60 77 55 82 50 82 C44 82 37 77 37 68 C37 59 43 54 46 46 C48 54 52 57 53 57 C55 50 53 41 50 32 Z"
          fill={fill}
          {...outline}
        />
      );
    case "skull":
      return (
        <path
          fillRule="evenodd"
          d="M50 38 A15 15 0 0 1 65 53 C65 60 61 63 59 65 V74 H41 V65 C39 63 35 60 35 53 A15 15 0 0 1 50 38 Z M44 50 a4 4 0 1 0 0.01 0 Z M56 50 a4 4 0 1 0 0.01 0 Z M48 62 L50 58 L52 62 Z"
          fill={fill}
          {...outline}
        />
      );
    case "eye":
      return (
        <path
          fillRule="evenodd"
          d="M26 58 Q50 36 74 58 Q50 80 26 58 Z M50 50 a8 8 0 1 0 0.01 0 Z"
          fill={fill}
          {...outline}
        />
      );
    case "hammer":
      return <path d="M34 38 H66 V52 H53 V82 H47 V52 H34 Z" fill={fill} {...outline} />;
    case "axe":
      return (
        <path
          d="M48 32 H52 V40 Q70 40 70 58 Q62 54 52 56 V82 H48 Z"
          fill={fill}
          {...outline}
        />
      );
    case "key":
      return (
        <path
          fillRule="evenodd"
          d="M50 32 a10 10 0 1 1 -0.01 0 Z M50 38 a4 4 0 1 0 0.01 0 Z M47.5 51 H52.5 V84 H47.5 Z M52.5 70 H60 V74 H52.5 Z M52.5 78 H58 V82 H52.5 Z"
          fill={fill}
          {...outline}
        />
      );
    case "leaf":
      return (
        <g>
          <path d="M50 32 C71 45 71 71 50 84 C29 71 29 45 50 32 Z" fill={fill} {...outline} />
          <path d="M50 38 V80" stroke="rgb(0 0 0 / 0.35)" strokeWidth={1.5} />
        </g>
      );
    case "gem":
      return (
        <g>
          <path d="M34 50 L42 40 H58 L66 50 L50 78 Z" fill={fill} {...outline} />
          <path d="M34 50 H66 M42 40 L46 50 L50 78 L54 50 L58 40" stroke="rgb(0 0 0 / 0.35)" strokeWidth={1} fill="none" />
        </g>
      );
    case "fang":
      return <path d="M38 38 Q50 44 62 38 Q56 62 50 84 Q44 62 38 38 Z" fill={fill} {...outline} />;
    case "rune":
      return <path d="M42 34 V82 M42 44 L60 56 L42 68 M60 34 V82" {...line} />;
  }
}

export function Heraldry({
  id,
  heraldry,
  size = 64,
  title,
}: {
  /** Unique per page; used for the clip path id. */
  id: string;
  heraldry: HeraldryData;
  size?: number;
  title?: string;
}) {
  const [first, second] = heraldry.field;
  const secondPath = DIVISION_SECOND_FIELD[heraldry.division];
  const clipId = `shield-${id}`;
  const blazon = `${heraldry.division === "plain" ? "" : heraldry.division.replace("-", " ") + " "}${heraldry.field
    .map((t) => tinctureName[t])
    .join(" and ")}, a ${heraldry.charge} ${tinctureName[heraldry.chargeTincture]}`;

  return (
    <svg
      viewBox="0 0 100 120"
      width={size}
      height={size * 1.2}
      role="img"
      aria-label={title ? `${title}: ${blazon}` : blazon}
      className="shrink-0 drop-shadow-[0_3px_4px_rgba(0,0,0,0.6)]"
    >
      <title>{blazon}</title>
      <defs>
        <clipPath id={clipId}>
          <path d={SHIELD} />
        </clipPath>
        <linearGradient id={`${clipId}-sheen`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.18" />
          <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.25" />
        </linearGradient>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect width={100} height={120} fill={tinctureColor[first]} />
        {secondPath && second && <path d={secondPath} fill={tinctureColor[second]} />}
        <ChargeGlyph charge={heraldry.charge} fill={tinctureColor[heraldry.chargeTincture]} />
        <rect width={100} height={120} fill={`url(#${clipId}-sheen)`} />
      </g>
      <path d={SHIELD} fill="none" stroke="#c9a227" strokeWidth={3} />
      <path d={SHIELD} fill="none" stroke="#000" strokeOpacity={0.5} strokeWidth={0.8} transform="translate(50 60) scale(0.93) translate(-50 -60)" />
    </svg>
  );
}
