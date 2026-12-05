import { defineConfig } from "vitest/config";

// The socket tests run real games at 20 ticks per second.
export default defineConfig({ test: { testTimeout: 30_000 } });
