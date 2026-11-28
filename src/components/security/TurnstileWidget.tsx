"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { activeTokenForAction } from "@/lib/security/turnstile-actions";
import {
  isRetryableTurnstileError,
  normalizeTurnstileErrorCode,
  retryDelayForAttempt,
} from "@/lib/security/turnstile-client";

/**
 * Cloudflare Turnstile widget.
 *
 * The component only renders when NEXT_PUBLIC_TURNSTILE_SITE_KEY is present.
 * The server independently enforces TURNSTILE_ENABLED, so hiding or removing
 * this component in the browser never disables verification.
 *
 * The widget exposes loading, success, failure and expiry states. Both `action`
 * and `resetSignal` are part of the widget identity: changing either unmounts
 * the old challenge and mounts a fresh one.
 *
 * A rendered widget is not a solved challenge. `ready` means a token was
 * actually issued; until then the submit button that consumes this widget must
 * stay disabled, otherwise the server correctly rejects the empty submission.
 * Retryable Cloudflare failures (300*, 600*, 110600, 110620, 200500) are
 * retried with backoff because Cloudflare documents them as retryable;
 * configuration failures surface a manual retry instead of looping forever.
 */

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      theme?: "light" | "dark" | "auto";
      size?: "normal" | "compact" | "flexible";
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: (code?: string | number) => void;
      "timeout-callback"?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
    __bloomcoreTurnstileLoading?: Promise<void>;
  }
}

const SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (window.__bloomcoreTurnstileLoading) {
    return window.__bloomcoreTurnstileLoading;
  }

  window.__bloomcoreTurnstileLoading = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${SCRIPT_SRC}"]`
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject();
    document.head.appendChild(script);
  });

  return window.__bloomcoreTurnstileLoading;
}

type WidgetStatus = "loading" | "ready" | "error";

/**
 * Owns exactly one Turnstile widget. The parent keys this component by action
 * and reset signal, so a change unmounts the old widget (and its challenge)
 * before the replacement is rendered. No duplicate widget can survive.
 */
function TurnstileRenderer({
  action,
  siteKey,
  onToken,
  onStatus,
}: {
  action: string;
  siteKey: string;
  onToken: (token: string) => void;
  onStatus: (status: WidgetStatus) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let widgetId: string | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retries = 0;

    const clearRetry = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const fail = () => {
      if (cancelled) return;
      onToken("");
      onStatus("error");
    };

    /** Retry only the codes Cloudflare marks as retryable, with backoff. */
    const retryOrFail = (retryable: boolean) => {
      if (cancelled) return;
      const delay = retryable ? retryDelayForAttempt(retries) : null;
      if (delay === null) {
        fail();
        return;
      }
      retries += 1;
      onStatus("loading");
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (cancelled || !widgetId || !window.turnstile) return;
        try {
          window.turnstile.reset(widgetId);
        } catch {
          fail();
        }
      }, delay);
    };

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        widgetId = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action,
          theme: "light",
          size: "flexible",
          callback: (value) => {
            if (cancelled) return;
            retries = 0;
            onToken(value);
            onStatus("ready");
          },
          "expired-callback": () => {
            if (cancelled) return;
            onToken("");
            retries = 0;
            retryOrFail(true);
          },
          "timeout-callback": () => {
            if (cancelled) return;
            onToken("");
            retryOrFail(true);
          },
          "error-callback": (code) => {
            if (cancelled) return;
            onToken("");
            retryOrFail(isRetryableTurnstileError(normalizeTurnstileErrorCode(code)));
          },
        });
        // Status intentionally stays "loading": a mounted iframe is not a
        // solved challenge, only the token callback is.
      })
      .catch(() => {
        if (!cancelled) onStatus("error");
      });

    return () => {
      cancelled = true;
      clearRetry();
      if (widgetId && window.turnstile) {
        try {
          window.turnstile.remove(widgetId);
        } catch {
          // Already removed by Cloudflare; nothing else to clean up.
        }
        widgetId = null;
      }
    };
  }, [action, siteKey, onToken, onStatus]);

  return <div ref={containerRef} />;
}

export interface TurnstileWidgetProps {
  action: string;
  /** Increment after a failed submission to request a fresh token. */
  resetSignal?: number;
  /**
   * Called with the token when the challenge is solved and with an empty string
   * whenever the token is cleared (reset, expiry, error). Forms must keep their
   * submit button disabled while this value is empty and a site key is set.
   */
  onTokenChange?: (token: string) => void;
}

export default function TurnstileWidget({
  action,
  resetSignal = 0,
  onTokenChange,
}: TurnstileWidgetProps) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  // Token and status are tagged with the action and reset generation that
  // produced them. A role change or reset can therefore never submit the
  // previous challenge, even before React finishes the remount.
  const [challenge, setChallenge] = useState<{
    action: string;
    resetSignal: number;
    token: string;
  }>({ action, resetSignal, token: "" });
  const [statusState, setStatusState] = useState<{
    action: string;
    resetSignal: number;
    status: WidgetStatus;
  }>({ action, resetSignal, status: "loading" });
  const [identity, setIdentity] = useState({ action, resetSignal });
  const [retrySignal, setRetrySignal] = useState(0);

  // Keep the latest caller callback without making it an effect dependency:
  // an inline arrow in the parent must not remount the challenge on every
  // keystroke of the form around it.
  const onTokenChangeRef = useRef(onTokenChange);
  useEffect(() => {
    onTokenChangeRef.current = onTokenChange;
  }, [onTokenChange]);

  // React's "adjust state when a prop changes" pattern. Switching roles (or
  // resetting) must permanently discard the previous challenge: returning to
  // the earlier role must not resurrect its old token.
  if (identity.action !== action || identity.resetSignal !== resetSignal) {
    setIdentity({ action, resetSignal });
    setChallenge({ action, resetSignal, token: "" });
    setStatusState({ action, resetSignal, status: "loading" });
  }

  const token =
    challenge.action === action && challenge.resetSignal === resetSignal
      ? activeTokenForAction(challenge.action, challenge.token, action)
      : "";
  const status =
    statusState.action === action && statusState.resetSignal === resetSignal
      ? statusState.status
      : "loading";
  const statusId = useId();

  // A role switch or an explicit reset invalidates whatever token the parent is
  // still holding, so it cannot keep a submit button enabled for a challenge
  // that no longer exists in the DOM.
  useEffect(() => {
    onTokenChangeRef.current?.("");
  }, [action, resetSignal]);

  const handleToken = useCallback(
    (value: string) => {
      setChallenge({ action, resetSignal, token: value });
      onTokenChangeRef.current?.(value);
    },
    [action, resetSignal]
  );
  const handleStatus = useCallback(
    (next: WidgetStatus) => {
      setStatusState({ action, resetSignal, status: next });
    },
    [action, resetSignal]
  );
  const handleManualRetry = useCallback(() => {
    setChallenge({ action, resetSignal, token: "" });
    setStatusState({ action, resetSignal, status: "loading" });
    onTokenChangeRef.current?.("");
    setRetrySignal((value) => value + 1);
  }, [action, resetSignal]);

  if (!siteKey) return null;

  return (
    <div
      className="turnstile-wrap"
      data-turnstile-action={action}
      data-turnstile-state={status}
    >
      <TurnstileRenderer
        key={`${action}:${resetSignal}:${retrySignal}`}
        action={action}
        siteKey={siteKey}
        onToken={handleToken}
        onStatus={handleStatus}
      />
      <input type="hidden" name="turnstileToken" value={token} />
      <p
        id={statusId}
        className="turnstile-status"
        role="status"
        aria-live="polite"
      >
        {status === "error"
          ? "The security check could not complete. Retry the check, or refresh the page if it keeps failing."
          : token
            ? "Security check complete."
            : "Complete the security check to continue."}
      </p>
      {status === "error" && (
        <button
          type="button"
          className="turnstile-retry"
          onClick={handleManualRetry}
        >
          Retry security check
        </button>
      )}
      <noscript>
        <p className="turnstile-status">
          JavaScript is required to complete the security check.
        </p>
      </noscript>
    </div>
  );
}
