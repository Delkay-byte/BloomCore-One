"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowRight,
  CalendarCheck2,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  MapPin,
  PlayCircle,
} from "lucide-react";
import CediAmount from "@/components/CediAmount";
import OfflineMomoCapture from "@/components/OfflineMomoCapture";
import DailyReportingTimeline from "@/components/momo/DailyReportingTimeline";
import QuickTransactionPanel from "@/components/momo/QuickTransactionPanel";
import StartOfDayCard from "@/components/momo/StartOfDayCard";

import Notice from "@/components/ui/Notice";
import { useRedirectHandler } from "@/hooks/useRedirectHandler";
import { createDailyAccount } from "@/lib/actions/daily-account.actions";
import { resolveStoredDifference } from "@/lib/momo-reconciliation";
import { formatDate, getDailyQuote, getGreeting } from "@/lib/utils";
import { ghanaBusinessDate, isLateEntry } from "@/lib/momo-daily-reporting";

export interface DailyAccountView {
  id: string;
  businessDate: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  calculatedDifference: number;
  differenceStatus: string;
  calculatedMomoVariance: number;
  calculatedCashVariance: number;
  location: { name: string };
}

interface Props {
  userName: string;
  locationId: string | null;
  locationName: string | null;
  userId: string;
  accounts: DailyAccountView[];
}

function statusBadge(status: string) {
  if (status === "draft") return { className: "badge badge-yellow", label: "Draft saved" };
  if (status === "submitted") return { className: "badge badge-green", label: "Submitted" };
  if (status === "reviewed") return { className: "badge badge-blue", label: "Reviewed" };
  return { className: "badge", label: status };
}

export default function WorkerDashboardClient({
  userName,
  locationId,
  locationName,
  userId,
  accounts,
}: Props) {
  const handleRedirect = useRedirectHandler();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [dayVersion, setDayVersion] = useState(0);
  const [quote] = useState(() => getDailyQuote("momo"));
  // The server validates the date again; this only drives the form.
  const today = ghanaBusinessDate();
  const [businessDate, setBusinessDate] = useState(today);

  const selectedAccount = accounts.find(
    (account) => account.businessDate.slice(0, 10) === businessDate
  );
  const isPreviousDate = businessDate < today;

  async function handleCreateAccount() {
    if (!locationId || !businessDate) return;
    if (businessDate > today) {
      setError("You cannot enter a report for a future business date.");
      return;
    }
    setCreating(true);
    setError("");
    try {
      const result = await createDailyAccount(locationId, businessDate);
      if (result.success) {
        const account = result.data as { id: string };
        router.push(`/worker/daily/${account.id}`);
      } else {
        // An existing report is offered instead of creating a duplicate.
        const existingId = (result.data as { existingId?: string } | undefined)?.existingId;
        if (existingId) {
          router.push(`/worker/daily/${existingId}`);
          return;
        }
        setError(result.error || "Failed to open the daily account");
      }
    } catch (err) {
      if (handleRedirect(err, setError, "An unexpected error occurred")) return;
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          {getGreeting()}, {userName || "Agent"}
        </h1>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-slate-500">
          <MapPin size={14} aria-hidden />
          {locationName ? (
            <span>
              Location: <span className="font-medium text-slate-700">{locationName}</span>
            </span>
          ) : (
            <span>No location assigned to your account yet</span>
          )}
        </p>
        <p className="mt-2 text-sm italic text-emerald-700">&ldquo;{quote}&rdquo;</p>
      </section>

      {error && (
        <Notice type="error" className="text-sm" message={error}>
          {error}
        </Notice>
      )}

      {/* 1 · Start the business day. Quick Transaction and End-of-Day come after. */}
      <StartOfDayCard onStarted={() => setDayVersion((value) => value + 1)} />

      {/* 2 · Individual customer transactions. Optional: an agent can skip this
          and enter remaining totals at End-of-Day. */}
      <QuickTransactionPanel refreshKey={dayVersion} />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
        <span className="text-slate-600">
          Need to check an earlier customer transaction?
        </span>
        <Link
          href="/worker/transactions"
          className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:text-brand-900"
        >
          Open Transaction History <ArrowRight size={14} aria-hidden />
        </Link>
      </div>

      <section className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700">
              End of day
            </p>
            <h2 className="mt-0.5 text-lg font-semibold text-slate-900">End-of-Day Report</h2>
            <p className="mt-1 text-sm text-slate-500">
              Count your closing cash and E-cash and finish the day. Use this once, at the end
              of business — not for each customer. You can also report a previous day you missed.
            </p>
          </div>
          <span className="hidden rounded-full bg-brand-50 p-2 text-brand-700 sm:block">
            <CalendarCheck2 size={18} aria-hidden />
          </span>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div>
            <label htmlFor="business-date" className="form-label">
              Business date
            </label>
            <div className="relative">
              <span
                className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400"
                aria-hidden
              >
                <CalendarDays size={16} />
              </span>
              <input
                id="business-date"
                type="date"
                className="w-full with-leading-icon"
                value={businessDate}
                max={today}
                onChange={(event) => {
                  setBusinessDate(event.target.value);
                  setError("");
                }}
                aria-describedby="business-date-help"
              />
            </div>
            <p id="business-date-help" className="mt-1 text-xs text-slate-500">
              Choose today, or an earlier day you were unable to record. Future dates are not
              allowed.
            </p>
          </div>
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Today is <span className="font-semibold text-slate-800">{formatDate(today)}</span>
          </p>
        </div>

        {isPreviousDate && (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            You are entering a report for an earlier business date. The figures will belong to
            that day, while the system records the real time you entered and submitted it.
          </p>
        )}

        {selectedAccount ? (
          <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={statusBadge(selectedAccount.status).className}>
                  {statusBadge(selectedAccount.status).label}
                </span>
                <span className="text-sm text-slate-500">
                  {formatDate(selectedAccount.businessDate)}
                </span>
              </div>
              <Link href={`/worker/daily/${selectedAccount.id}`} className="btn btn-primary btn-sm">
                {selectedAccount.status === "draft" ? "Continue report" : "View report"}{" "}
                <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
            {selectedAccount.status !== "draft" ? (
              <div className="mt-3 flex items-center gap-2 text-sm text-emerald-800">
                <CheckCircle2 size={16} aria-hidden />
                This day has been submitted. Your administrator can now review it.
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-2 text-sm text-amber-800">
                <ClipboardList size={16} aria-hidden />
                Draft saved. Finish entering balances and submit when your cash and float are
                counted.
              </div>
            )}
          </div>
        ) : !locationId ? (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-medium">No location assigned</p>
            <p className="mt-1">
              Your account needs a MoMo location before you can open a daily account. Ask your
              administrator to assign one.
            </p>
          </div>
        ) : (
          <div className="mt-4 flex flex-col items-center gap-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center">
            <PlayCircle size={26} className="text-brand-600" aria-hidden />
            <div>
              <p className="font-medium text-slate-800">
                No report for {formatDate(businessDate)}
              </p>
              <p className="text-sm text-slate-500">
                Start now and your progress saves as a draft automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCreateAccount}
              className="btn btn-primary"
              disabled={creating || !businessDate}
              aria-busy={creating}
            >
              {creating ? (
                <>
                  <span className="spinner" aria-hidden /> Opening…
                </>
              ) : (
                `Start report for ${formatDate(businessDate)}`
              )}
            </button>
          </div>
        )}
      </section>

      {/* Counter Companion retired from the normal launch workflow. See docs/product/counter-companion.md. */}
      <OfflineMomoCapture locationId={locationId} userId={userId} />

      <section className="rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">Recent reports</h2>
        {accounts.length === 0 ? (
          <div className="mt-4 flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center">
            <ClipboardList size={24} className="text-slate-400" aria-hidden />
            <p className="text-sm text-slate-500">
              No reports yet. Your first submitted account will appear here.
            </p>
          </div>
        ) : (
          <ul className="mt-4 space-y-2">
            {accounts.slice(0, 10).map((account) => {
              const stored = resolveStoredDifference(account);
              const shortage = stored.status === "shortage";
              return (
                <li key={account.id}>
                  <Link
                    href={`/worker/daily/${account.id}`}
                    className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 p-3 transition-colors hover:border-brand-200 hover:bg-brand-50/40"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800">
                        {formatDate(account.businessDate)}
                        {isLateEntry({
                          businessDate: account.businessDate,
                          createdAt: account.createdAt,
                        }) && (
                          <span className="badge badge-amber ml-1.5">Entered late</span>
                        )}
                      </p>
                      <p className="truncate text-xs text-slate-500">{account.location.name}</p>
                    </div>
                    <div className="text-right">
                      <span className={statusBadge(account.status).className}>
                        {statusBadge(account.status).label}
                      </span>
                      {account.status === "draft" ? (
                        <div className="mt-1 text-xs text-slate-500">
                          Last saved{" "}
                          {new Date(account.updatedAt).toLocaleTimeString("en-GB", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </div>
                      ) : (
                        <div className="mt-1 text-xs">
                          {stored.difference === 0 ? (
                            <span className="text-emerald-700">Balanced</span>
                          ) : shortage ? (
                            <span className="text-red-600">
                              Short <CediAmount amount={Math.abs(stored.difference)} /> · explanation
                              required
                            </span>
                          ) : (
                            <span className="text-emerald-700">
                              Positive <CediAmount amount={stored.difference} showSign />
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <DailyReportingTimeline limit={7} />
    </div>
  );
}
