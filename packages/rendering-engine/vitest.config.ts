import { defineConfig } from "vitest/config";

// The ground-layer tests run real game sessions.
export default defineConfig({ test: { testTimeout: 30_000 } });
