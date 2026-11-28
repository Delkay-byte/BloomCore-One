"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, MailCheck, KeyRound, ShieldCheck } from "lucide-react";
import { requestPlatformPasswordRecovery } from "@/lib/actions/platform-password-recovery.actions";
import TurnstileWidget from "@/components/security/TurnstileWidget";
import { TURNSTILE_ACTIONS } from "@/lib/security/turnstile-actions";
import { BrandLockup } from "@/components/brand/Brand";
import BloomCoreAttribution from "@/components/brand/BloomCoreAttribution";
import Notice from "@/components/ui/Notice";

/**
 * Public Platform Super Admin recovery request. Isolated from tenant
 * authentication: this page never carries or reads a tenant session.
 */
export default function PlatformForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [challenge, setChallenge] = useState(0);
  const submittingRef = useRef(false);
  const turnstileConfigured = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const result = await requestPlatformPasswordRecovery(email, turnstileToken);
      if (!result.success) {
        setError(result.error || "The request could not be completed.");
        setTurnstileToken("");
        setChallenge((value) => value + 1);
        return;
      }
      setSent(true);
    } catch {
      setError("The request could not be completed. Please try again.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-brand-950 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-7">
          <BrandLockup size={56} tone="dark" className="justify-center" />
          <p className="text-gold-400 mt-3 text-xs font-semibold tracking-[0.2em] uppercase">
            Platform Administration
          </p>
          <p className="text-brand-300 mt-1 text-xs">Recovery for platform operators only</p>
        </div>

        <div className="card bg-white">
          <div className="flex items-center gap-2 mb-1">
            <KeyRound size={18} className="text-brand-600" aria-hidden />
            <h1 className="text-xl font-semibold text-slate-900">Forgot platform password?</h1>
          </div>
          <p className="text-xs text-slate-500 mb-6">
            Enter the email address registered to the Platform Super Admin account.
            Recovery is sent only to that existing address and never changes it.
          </p>

          {error && (
            <Notice type="error" className="mb-4" message={error}>
              {error}
            </Notice>
          )}

          {sent ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4" role="status">
              <p className="flex items-center gap-2 text-sm font-semibold text-emerald-950">
                <MailCheck size={16} aria-hidden /> Check the registered inbox
              </p>
              <p className="mt-1 text-sm text-emerald-900">
                If an eligible platform administrator account matches that email
                address, password recovery instructions will be sent. The link
                expires after 15 minutes and works once.
              </p>
              <p className="mt-2 text-xs text-emerald-900">
                Nothing arrived after a few minutes? Check spam, then wait a
                moment and submit the form again. Delivery can occasionally be
                delayed; a new request replaces the previous link.
              </p>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div className="form-group">
                <label className="form-label" htmlFor="recovery-email">
                  Platform operator email
                </label>
                <input
                  id="recovery-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="Operator email address"
                />
              </div>
              <TurnstileWidget
                action={TURNSTILE_ACTIONS.platformPasswordReset}
                resetSignal={challenge}
                onTokenChange={setTurnstileToken}
              />
              <button
                type="submit"
                className="btn btn-primary w-full"
                disabled={submitting || (turnstileConfigured && !turnstileToken)}
                aria-busy={submitting}
              >
                {submitting ? "Sending recovery instructions…" : "Send recovery instructions"}
              </button>
            </form>
          )}

          <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
            <p className="flex items-center gap-2 font-semibold text-slate-900">
              <ShieldCheck size={14} aria-hidden /> Multi-factor authentication stays on
            </p>
            <p className="mt-1">
              Recovery replaces the password only. After signing in, the normal
              multi-factor challenge still applies. Recovery never disables or
              resets your authenticator or recovery codes.
            </p>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 text-center">
            <Link
              href="/platform/login"
              className="inline-flex items-center gap-1.5 text-sm text-brand-700 hover:text-brand-800"
            >
              <ArrowLeft size={14} aria-hidden /> Return to Platform Sign In
            </Link>
          </div>
        </div>

        <div className="mt-8 text-center">
          <BloomCoreAttribution />
        </div>
      </div>
    </div>
  );
}
