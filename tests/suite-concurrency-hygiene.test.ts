import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { coordinateDatabaseClosure } from "@/lib/offline/coordination";

/**
 * Regression tests for the intermittent full-suite timeouts.
 *
 * Two independent causes were found and fixed:
 *
 *  1. The shared test suite opened one SQLite connection per file and never
 *     closed it. Writers then queued behind each other inside better-sqlite3's
 *     default 5000 ms busy timeout, which is also Vitest's default per-test
 *     budget, so a blocked write consumed the whole test and was reported as a
 *     timeout. `tests/setup.ts` now disconnects per file and the preparation
 *     script puts the file in WAL mode so a commit costs ~0.02 ms instead of
 *     ~2.1 ms.
 *
 *  2. `coordinateDatabaseClosure` waited a fixed `probeMs` (the tests asked for
 *     50 ms) for a BroadcastChannel reply that measures ~53 ms locally, so a
 *     live peer was missed at random. The window now extends while replies are
 *     still arriving, with a bounded ceiling.
 *
 * These tests pin both behaviours so a future change cannot quietly reintroduce
 * a fixed-wait race or a per-file connection leak.
 */

function source(relative: string): string {
  return readFileSync(path.join(process.cwd(), relative), "utf8");
}

describe("test suite database hygiene", () => {
  it("closes this file's connection when the file finishes", () => {
    const setup = source("tests/setup.ts");
    expect(setup).toContain("afterAll");
    expect(setup).toMatch(/\$disconnect\(\)/);
  });

  it("puts the shared suite database into WAL mode during preparation", () => {
    const prepare = source("scripts/prepare-unit-db.mjs");
    expect(prepare).toContain("journal_mode = WAL");
  });
});

describe("cross-tab closure coordination", () => {
  it("does not rely on a fixed wait for the first presence reply", async () => {
    const coordination = source("src/lib/offline/coordination.ts");
    // The old shape was a single `await delay(probeMs)` before sending close.
    expect(coordination).toMatch(/probeCeiling/);
    expect(coordination).toMatch(/quietSince/);
  });

  it("still coordinates a peer whose reply arrives after the nominal window", async () => {
    // A peer that only answers after the requested probe window has elapsed.
    // Delivery itself is asynchronous (~50 ms on this platform), so the reply
    // lands later still. The old implementation had already given up at
    // `probeMs` and reported zero peers; the current one keeps listening inside
    // a bounded ceiling and finds it.
    const channel = "bloomcore-offline-coordination-v1";
    const peer = new BroadcastChannel(channel);
    let closed = false;
    try {
      peer.onmessage = (event: MessageEvent) => {
        const message = event.data;
        if (message.type === "probe") {
          // Answer after the nominal window, not before it. The answer then
          // crosses the channel asynchronously on top of this delay, which is
          // exactly the case the old fixed sleep got wrong.
          setTimeout(() => {
            if (closed) return;
            peer.postMessage({ type: "presence", requestId: message.requestId, tabId: "slow-peer" });
          }, 400);
        }
        if (message.type === "close") {
          peer.postMessage({
            type: "closed",
            requestId: message.requestId,
            tabId: "slow-peer",
            databaseName: message.databaseName,
            ok: true,
          });
        }
      };

      const result = await coordinateDatabaseClosure("db-slow-peer", {
        probeMs: 350,
        closeMs: 1500,
      });
      expect(result.peers).toBe(1);
      expect(result.coordinated).toBe(true);
    } finally {
      closed = true;
      peer.close();
    }
  });

  it("does not block forever when a peer never answers", async () => {
    const channel = "bloomcore-offline-coordination-v1";
    const peer = new BroadcastChannel(channel);
    try {
      peer.onmessage = (event: MessageEvent) => {
        const message = event.data;
        if (message.type === "probe") {
          peer.postMessage({ type: "presence", requestId: message.requestId, tabId: "silent-tab" });
        }
        // Deliberately never acknowledges the close request.
      };

      const started = Date.now();
      const result = await coordinateDatabaseClosure("db-silent-peer", {
        probeMs: 50,
        closeMs: 150,
      });
      const elapsed = Date.now() - started;

      expect(result.coordinated).toBe(false);
      expect(result.missing).toEqual(["silent-tab"]);
      // Bounded: the probe window must terminate, not wait indefinitely.
      expect(elapsed).toBeLessThan(4000);
    } finally {
      peer.close();
    }
  });
});
