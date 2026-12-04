import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Divine lore is server-only and must never be bundled for players (ADR 0002).
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@aetheryon/lore/restricted", "@aetheryon/lore/src/restricted/*"],
              message: "Restricted divine lore must not be imported by the web app.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;
