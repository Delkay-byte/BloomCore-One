"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { verifyMfaLoginAction } from "@/lib/security/mfa.actions";
import Notice from "@/components/ui/Notice";
import { isRedirectError } from "@/lib/errors";
import {
  clearMfaChallenge,
  completeTabLogin,
  getMfaChallenge,
} from "@/lib/security/tab-session-client";
import { BrandLockup } from "@/components/brand/Brand";
import { rememberPasswordChangeChallenge } from "@/lib/security/password-change-client";

export default function MfaVerifyForm() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [challenge, setChallenge] = useState("");
  // A code is single-use per TOTP time step. Without a synchronous guard a
  // duplicate submit (double click, or Enter twice) reaches the server after
  // the first has already succeeded and is answered with a replay rejection,
  // which used to surface as "Invalid verification code" after a valid login.
  const submitting = useRef(false);

  useEffect(() => {
    const token = getMfaChallenge();
    if (!token) {
      router.replace("/login");
      return;
    }
    setChallenge(token);
  }, [router]);

  async function handleSubmit(formData: FormData) {
    if (submitting.current) return;
    submitting.current = true;
    setLoading(true);
    setError("");
    try {
      const result = await verifyMfaLoginAction(formData);
      if (!result.success) {
        setError(result.error || "Verification failed");
        return;
      }
      if (result.passwordChangeRequired && result.challengeToken && result.redirectTo) {
        clearMfaChallenge();
        rememberPasswordChangeChallenge(result.challengeToken);
        window.location.assign(result.redirectTo);
        return;
      }
      if (!result.sessionToken || !result.redirectTo) {
        setError("Verification could not open a session. Please sign in again.");
        return;
      }
      clearMfaChallenge();
      const ready = await completeTabLogin(result.sessionToken, result.redirectTo);
      if (!ready) {
        setError(
          "This browser could not establish an isolated tab session. Reload the page and sign in again."
        );
      }
    } catch (err) {
      if (isRedirectError(err)) throw err;
      setError("Verification failed. Please try again.");
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100 px-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-6">
          <BrandLockup size={52} className="justify-center" />
        </div>
        <div className="card">
          <h1 className="text-xl font-semibold text-slate-900">
            Two-factor verification
          </h1>
          <p className="text-sm text-slate-500 mt-1 mb-5">
            Enter the 6-digit code from your authenticator app. You can also use
            one of your saved recovery codes.
          </p>

          {error && (
            <Notice type="error" className="mb-4 text-sm" message={error}>
              {error}
            </Notice>
          )}

          <form action={handleSubmit} className="space-y-4">
            <input type="hidden" name="challenge" value={challenge} />
            <div className="form-group">
              <label className="form-label" htmlFor="code">
                Verification code
              </label>
              <input
                id="code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                required
                maxLength={20}
                placeholder="123456"
              />
            </div>
            <button type="submit" className="btn btn-primary w-full" disabled={loading}>
              {loading ? "Verifying..." : "Verify and continue"}
            </button>
          </form>

          <button
            type="button"
            onClick={() => router.push("/login")}
            className="mt-5 text-sm text-slate-500 hover:text-slate-700"
          >
            Cancel and sign in again
          </button>
        </div>
      </div>
    </div>
  );
}
