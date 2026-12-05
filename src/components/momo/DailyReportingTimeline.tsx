"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CediAmount from "@/components/CediAmount";
import { formatDate } from "@/lib/utils";
import { getMomoDailyReportingTimeline } from "@/lib/actions/daily-account.actions";

interface TimelineRow {
  id: string;
  businessDate: string;
  status: string;
  lateEntry: boolean;
  closingTotal: number;
  difference: number;
  differenceStatus: string;
  floatAdjustment: { additions: number; withdrawals: number; note: string | null } | null;
  openFlagCount: number;
  flags: Array<{ id: string; sourceBusinessDate: string; difference: number; status: string }>;
}

function statusLabel(status: string): string {
  if (status === "draft") return "Draft";
  if (status === "submitted") return "Submitted";
  if (status === "reviewed") return "Reviewed";
  return status;
}

/**
 * Daily reconciliation history.
 *
 * Business date is the day the agent traded; a late entry is shown as such
 * because it was created after that date. Figures come straight from saved
 * records and are never fabricated.
 */
export default function DailyReportingTimeline({ limit = 7 }: { limit?: number }) {
  const [rows, setRows] = useState<TimelineRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = (await getMomoDailyReportingTimeline(limit)) as TimelineRow[];
        if (active) setRows(Array.isArray(data) ? data : []);
      } catch {
        if (active) setError("Your reconciliation history could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [limit]);

  return (
    <section
      className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm"
      aria-labelledby="daily-timeline-heading"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="daily-timeline-heading" className="text-lg font-semibold text-slate-900">
            Daily reconciliation history
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Business dates, report status and any float adjustment or late-entry reconciliation.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="mt-4 space-y-2" role="status" aria-label="Loading reconciliation history">
          <div className="skeleton h-10 rounded-lg" />
          <div className="skeleton h-10 rounded-lg" />
          <div className="skeleton h-10 rounded-lg" />
        </div>
      ) : error ? (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {error} Refresh the page to try again.
        </p>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">No daily reports yet.</p>
      ) : (
        <div className="mt-4 space-y-2">
          {rows.map((row) => (
            <Link
              key={row.id}
              href={`/worker/daily/${row.id}`}
              className="block rounded-xl border border-slate-100 p-3 transition-colors hover:border-brand-200 hover:bg-brand-50/40"
            >
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="text-sm font-medium text-slate-900">
                  {formatDate(row.businessDate)}
                </span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs">
                  {row.lateEntry && (
                    <span className="badge badge-amber" title="Entered after the business date">
                      Entered late
                    </span>
                  )}
                  <span
                    className={
                      row.status === "draft"
                        ? "badge badge-yellow"
                        : row.status === "reviewed"
                          ? "badge badge-blue"
                          : "badge badge-green"
                    }
                  >
                    {statusLabel(row.status)}
                  </span>
                  {row.openFlagCount > 0 && (
                    <span className="badge badge-red">Reconciliation needed</span>
                  )}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate-500">
                <span>
                  Closing <CediAmount amount={row.closingTotal} />
                  {row.differenceStatus === "shortage" ? " · shortage recorded" : ""}
                </span>
                <span className="text-right">
                  {row.floatAdjustment ? (
                    <>
                      Float added <CediAmount amount={row.floatAdjustment.additions} /> · collected{" "}
                      <CediAmount amount={row.floatAdjustment.withdrawals} />
                    </>
                  ) : row.openFlagCount > 0 ? (
                    "A late close affects this day. Review the difference."
                  ) : (
                    "No float adjustment"
                  )}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
