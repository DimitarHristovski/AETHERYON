import { defineConfig } from "vitest/config";

// The socket tests run real games at 20 ticks per second, and the campaign tests generate the
// full planet once in their setup.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 60_000 } });
