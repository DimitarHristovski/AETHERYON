import { defineConfig } from "vitest/config";

// Generating a full planet takes a few seconds.
export default defineConfig({ test: { testTimeout: 60_000 } });
