import { defineConfig } from "vitest/config";

// Several tests simulate minutes of game time; give them room when the whole workspace runs at once.
export default defineConfig({ test: { testTimeout: 30_000 } });
