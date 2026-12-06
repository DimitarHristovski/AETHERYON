import { defineConfig } from "vitest/config";

// These tests run whole games tick by tick; under a full parallel test run they need more than the
// default five seconds.
export default defineConfig({ test: { testTimeout: 30_000 } });
