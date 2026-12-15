"use client";

import { useCallback, useEffect, useState } from "react";

type Phase = "working" | "failed";

/**
 * Wait briefly for a service worker to control this page.
 *
 * A worker that has just been installed (or that has just finished an update
 * after a deployment) claims existing clients in a later task, so
 * `navigator.serviceWorker.controller` can still be null on the first render.
 * Treating that as a hard failure left a page loaded while the browser was
 * "still finishing an update" with no way to refresh at all.
 */
function waitForController(timeoutMs: number): Promise<ServiceWorker | null> {
  const existing = navigator.serviceWorker?.controller;
  if (existing) return Promise.resolve(existing);
  const container = navigator.serviceWorker;
  if (!container) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: ServiceWorker | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      container.removeEventListener("controllerchange", onChange);
      resolve(value);
    };
    const onChange = () => finish(container.controller ?? null);
    const timer = window.setTimeout(
      () => finish(container.controller ?? null),
      timeoutMs
    );
    container.addEventListener("controllerchange", onChange);
  });
}

export default function RefreshBridge({
  next,
  again,
}: {
  next: string;
  again: boolean;
}) {
  const [phase, setPhase] = useState<Phase>(again ? "failed" : "working");

  useEffect(() => {
    if (again) return;
    let cancelled = false;
    let channel: MessageChannel | null = null;
    let timer: number | undefined;

    const fail = () => {
      if (!cancelled) setPhase("failed");
    };

    void (async () => {
      const controller = await waitForController(4000);
      if (cancelled) return;
      if (!controller) {
        fail();
        return;
      }
      channel = new MessageChannel();
      timer = window.setTimeout(fail, 8000);
      channel.port1.onmessage = (event: MessageEvent) => {
        window.clearTimeout(timer);
        if (cancelled) return;
        const data = event.data as { refreshed?: boolean } | null;
        if (data && data.refreshed) {
          window.location.replace(next);
          return;
        }
        setPhase("failed");
      };
      controller.postMessage(
        { type: "refresh-assertion", requestId: crypto.randomUUID() },
        [channel.port2]
      );
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      channel?.port1.close();
    };
  }, [again, next]);

  const retry = useCallback(() => {
    setPhase("working");
    window.location.replace("/auth/refresh?next=" + encodeURIComponent(next));
  }, [next]);

  if (phase === "working") {
    return (
      <p className="mt-6 text-sm text-slate-500" role="status">
        Preparing your workspace...
      </p>
    );
  }

  return (
    <div className="mt-6 space-y-3" role="alert">
      <p className="text-sm text-slate-700">
        We could not refresh access automatically. Your session may have
        ended, or the browser may still be finishing an update.
      </p>
      <button type="button" onClick={retry} className="btn btn-primary w-full">
        Try again
      </button>
      <a href="/login" className="block text-sm font-medium text-slate-700 underline">
        Sign in again
      </a>
    </div>
  );
}
