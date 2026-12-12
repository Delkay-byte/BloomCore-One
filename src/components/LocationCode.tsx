"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

/**
 * A location code with a one-tap copy control.
 *
 * The code is read aloud and copied by hand at a counter, so it is rendered in
 * a monospaced, letter-spaced face and the copy control sits next to it rather
 * than inside a menu. Clipboard access needs a secure context and can be
 * blocked by permissions; the fallback keeps the feature usable there and the
 * confirmation only appears once the text really is on the clipboard.
 */
export default function LocationCode({
  code,
  size = "md",
  className = "",
}: {
  code: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const copy = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    setFailed(false);
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(code);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      // Older browsers and non-secure origins have no async clipboard.
      try {
        const area = document.createElement("textarea");
        area.value = code;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } else {
      setFailed(true);
    }
  }, [code]);

  const textSize =
    size === "lg" ? "text-lg" : size === "sm" ? "text-xs" : "text-sm";
  const buttonSize = size === "lg" ? "h-10 w-10" : size === "sm" ? "h-7 w-7" : "h-8 w-8";

  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <code
        className={`select-all rounded-md bg-slate-100 px-2 py-1 font-mono font-semibold tracking-[0.12em] text-slate-800 ${textSize}`}
      >
        {code}
      </code>
      <button
        type="button"
        onClick={() => void copy()}
        className={`inline-flex ${buttonSize} items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:border-brand-300 hover:text-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600`}
        aria-label={copied ? "Location code copied" : `Copy location code ${code}`}
        title={copied ? "Copied" : "Copy code"}
      >
        {copied ? (
          <Check size={size === "lg" ? 18 : 14} aria-hidden />
        ) : (
          <Copy size={size === "lg" ? 18 : 14} aria-hidden />
        )}
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? "Location code copied to the clipboard." : ""}
        {failed ? "The code could not be copied. Select it and copy manually." : ""}
      </span>
      {failed && (
        <span className="text-[11px] font-medium text-amber-700">Select and copy</span>
      )}
    </span>
  );
}
