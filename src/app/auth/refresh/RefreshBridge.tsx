"use client";

import { useCallback, useEffect, useState } from "react";

type Phase = "working" | "failed";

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
    const controller = navigator.serviceWorker?.controller;
    if (!controller) {
      setPhase("failed");
      return;
    }
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => {
      if (!cancelled) setPhase("failed");
    }, 8000);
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
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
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
