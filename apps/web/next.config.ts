import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Internal workspace packages ship TypeScript source.
  transpilePackages: [
    "@aetheryon/lore",
    "@aetheryon/asset-engine",
    "@aetheryon/game-engine",
    "@aetheryon/terrain-engine",
    "@aetheryon/map-engine",
    "@aetheryon/camera-engine",
    "@aetheryon/game-config",
    "@aetheryon/simulation",
    "@aetheryon/rendering-engine",
    "@aetheryon/networking",
    "@aetheryon/world-engine",
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
