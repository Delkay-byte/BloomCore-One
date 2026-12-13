import { defineConfig } from "vitest/config";
import path from "path";
import { unitDatabase } from "./scripts/test-database-paths.cjs";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    exclude: ["node_modules", ".next", "src", "tests/pg-*.test.ts"],
    fileParallelism: false,
    // A per-test budget, not a per-test invitation to be slow.
    //
    // Vitest defaults to 5000 ms, which is also better-sqlite3's default busy
    // timeout. That coincidence hid a real problem: a write that blocked on the
    // database consumed the entire test budget and was reported as a timeout,
    // making the cause look like slow test logic. The underlying contention is
    // now fixed (per-file disconnect, WAL journal, adaptive cross-tab probe).
    //
    // What remains is honest work: the security suite runs real bcrypt at cost
    // 12 (~395 ms per hash, measured) and several tests hash more than once.
    // Those tests measure 1.7-3.0 s on an idle machine, so a 5 s ceiling left no
    // headroom and failed intermittently purely from machine load. 15 s is not a
    // weakened assertion — no expectation changed and nothing is skipped — it is
    // headroom above measured worst-case behaviour.
    testTimeout: 15_000,
    // Preparation hooks create tenants and run migrations; give them the same
    // headroom rather than a tighter implicit default.
    hookTimeout: 30_000,
    maxWorkers: 1,
    env: {
      JWT_SECRET: "test-secret-for-vitest",
      // One explicit repo-local disposable database. The helper is shared with
      // scripts/prepare-unit-db.mjs so preparation and runtime always agree.
      DATABASE_URL: `${unitDatabase().url}?connection_limit=1&socket_timeout=30`,
      NODE_ENV: "test",
      // Migration bridge for pre-existing cookie-seeded unit tests. Production
      // never sets this; new tests exercise the tab header directly.
      ALLOW_LEGACY_COOKIE_SESSIONS: "1",
    },
  },
  resolve: {
    alias: {
      "@/lib": path.resolve(__dirname, "./src/lib"),
      "@": path.resolve(__dirname, "./src"),
      "@shared": path.resolve(__dirname, "../shared/core"),
    },
  },
});
