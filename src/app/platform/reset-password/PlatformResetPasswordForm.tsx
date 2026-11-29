"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, KeyRound, ShieldCheck } from "lucide-react";
import { completePlatformPasswordRecovery } from "@/lib/actions/platform-password-recovery.actions";
import PasswordInput from "@/components/PasswordInput";
import PasswordPolicyChecklist from "@/components/PasswordPolicyChecklist";
import { BrandLockup } from "@/components/brand/Brand";
import BloomCoreAttribution from "@/components/brand/BloomCoreAttribution";
import Notice from "@/components/ui/Notice";

export default function PlatformResetPasswordForm({ token }: { token: string }) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const submittingRef = useRef(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    try {
      const result = await completePlatformPasswordRecovery({
        token,
        newPassword,
        confirmPassword,
      });
      if (!result.success) {
        setError(result.error || "The password could not be changed.");
        return;
      }
      setDone(true);
      setNewPassword("");
      setConfirmPassword("");
      // The token is spent; drop it from the visible URL and history entry.
      window.history.replaceState(null, "", "/platform/reset-password");
    } catch {
      setError("The password could not be changed. Please try again.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const invalidToken = !token;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-brand-950 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-7">
          <BrandLockup size={56} tone="dark" className="justify-center" />
          <p className="text-gold-400 mt-3 text-xs font-semibold tracking-[0.2em] uppercase">
            Platform Administration
          </p>
          <p className="text-brand-300 mt-1 text-xs">Secure password recovery</p>
        </div>

        <div className="card bg-white">
          <div className="flex items-center gap-2 mb-1">
            <KeyRound size={18} className="text-brand-600" aria-hidden />
            <h1 className="text-xl font-semibold text-slate-900">Choose a new platform password</h1>
          </div>

          {invalidToken ? (
            <>
              <Notice type="error" className="mt-4" message="This recovery link is incomplete.">
                This recovery link is incomplete. Request a new link and open it
                from the email.
              </Notice>
              <p className="mt-5 text-center">
                <Link href="/platform/forgot-password" className="text-sm text-brand-700 hover:text-brand-800">
                  Request a new recovery link
                </Link>
              </p>
            </>
          ) : done ? (
            <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4" role="status">
              <p className="flex items-center gap-2 text-sm font-semibold text-emerald-950">
                <CheckCircle2 size={16} aria-hidden /> Password updated
              </p>
              <p className="mt-1 text-sm text-emerald-900">
                The new password is active. Every previous platform session has
                been signed out. Multi-factor authentication and your recovery
                codes are unchanged.
              </p>
              <p className="mt-2 text-sm text-emerald-900">
                Sign in again with the new password and complete the normal
                multi-factor challenge.
              </p>
              <Link
                href="/platform/login"
                className="btn btn-primary mt-4 inline-flex w-full items-center justify-center"
              >
                Return to Platform Sign In
              </Link>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-4 space-y-4">
              <p className="text-xs text-slate-500">
                The link is single use and expires 15 minutes after it was
                requested. Setting a new password signs out every existing
                platform session.
              </p>
              {error && (
                <Notice type="error" message={error}>
                  {error}
                </Notice>
              )}
              <div className="form-group">
                <label className="form-label" htmlFor="newPassword">New password</label>
                <PasswordInput
                  id="newPassword"
                  name="newPassword"
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
              </div>
              <PasswordPolicyChecklist password={newPassword} />
              <div className="form-group">
                <label className="form-label" htmlFor="confirmPassword">Confirm new password</label>
                <PasswordInput
                  id="confirmPassword"
                  name="confirmPassword"
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
              </div>
              <button
                type="submit"
                className="btn btn-primary w-full"
                disabled={submitting || !newPassword || !confirmPassword}
                aria-busy={submitting}
              >
                {submitting ? "Updating password…" : "Set new password"}
              </button>
            </form>
          )}

          <div className="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
            <p className="flex items-center gap-2 font-semibold text-slate-900">
              <ShieldCheck size={14} aria-hidden /> MFA is required at sign-in
            </p>
            <p className="mt-1">
              This page never signs you in and never marks MFA as completed.
            </p>
          </div>

          {!done && (
            <div className="mt-6 pt-4 border-t border-slate-100 text-center">
              <Link
                href="/platform/login"
                className="inline-flex items-center gap-1.5 text-sm text-brand-700 hover:text-brand-800"
              >
                <ArrowLeft size={14} aria-hidden /> Return to Platform Sign In
              </Link>
            </div>
          )}
        </div>

        <div className="mt-8 text-center">
          <BloomCoreAttribution />
        </div>
      </div>
    </div>
  );
}
