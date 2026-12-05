"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import CediAmount from "@/components/CediAmount";
import { formatDate } from "@/lib/utils";
import {
  getMomoDailyReportingControls,
  resolveDailyAccountReconciliationFlag,
} from "@/lib/actions/daily-account.actions";

interface LocationOption {
  id: string;
  name: string;
  code: string;
}

interface ControlAccount {
  id: string;
  businessDate: string;
  status: string;
  lateEntry: boolean;
  location: { id: string; name: string; code: string };
  worker: { id: string; fullName: string; email: string };
  openingTotal: number;
  closingTotal: number;
  openingAdjustmentRecorded: boolean;
  openFlagCount: number;
  flags: Array<{
    id: string;
    businessDate: string;
    sourceBusinessDate: string;
    difference: number;
    status: string;
  }>;
}

interface Controls {
  accounts: ControlAccount[];
  missingDates: Array<{ locationId: string; locationName: string; businessDate: string }>;
  summary: {
    total: number;
    drafts: number;
    lateEntries: number;
    withOpenFlags: number;
    withFloatAdjustments: number;
  };
}

/**
 * Management controls for daily MoMo reporting.
 *
 * Read-only visibility plus a resolution note for late-entry reconciliation.
 * Resolving a flag never edits the affected report; a figure change still
 * requires the authorised correction workflow.
 */
export default function DailyReportingControls({ locations }: { locations: LocationOption[] }) {
  const [data, setData] = useState<Controls | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [locationId, setLocationId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [workerQuery, setWorkerQuery] = useState("");
  const [status, setStatus] = useState("");
  const [lateOnly, setLateOnly] = useState(false);
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState("");
  const [resolveError, setResolveError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = (await getMomoDailyReportingControls({
        locationId: locationId || undefined,
        from: from || undefined,
        to: to || undefined,
        status: status || undefined,
        workerQuery: workerQuery.trim() || undefined,
        lateOnly,
        flaggedOnly,
      })) as Controls;
      setData(result);
    } catch {
      setError("The daily reporting controls could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [locationId, from, to, status, workerQuery, lateOnly, flaggedOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleResolve(flagId: string) {
    setResolveError("");
    const result = await resolveDailyAccountReconciliationFlag(flagId, resolutionNote);
    if (!result.success) {
      setResolveError(result.error ?? "The item could not be resolved.");
      return;
    }
    setResolvingId(null);
    setResolutionNote("");
    await load();
  }

  return (
    <section className="card mb-6" aria-labelledby="daily-controls-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="daily-controls-heading" className="text-lg font-semibold text-slate-900">
            Daily reporting controls
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Late entries, drafts, float adjustments and reconciliation differences.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="btn btn-secondary btn-sm">
          Refresh
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="form-group">
          <label className="form-label" htmlFor="controls-location">
            Branch
          </label>
          <select
            id="controls-location"
            value={locationId}
            onChange={(event) => setLocationId(event.target.value)}
          >
            <option value="">All branches</option>
            {locations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name}
              </option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="controls-status">
            Status
          </label>
          <select
            id="controls-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="submitted">Submitted</option>
            <option value="reviewed">Reviewed</option>
          </select>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="controls-agent">
            Agent
          </label>
          <input
            id="controls-agent"
            type="search"
            placeholder="Name or email"
            value={workerQuery}
            onChange={(event) => setWorkerQuery(event.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="form-group">
            <label className="form-label" htmlFor="controls-from">
              From
            </label>
            <input
              id="controls-from"
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="controls-to">
              To
            </label>
            <input
              id="controls-to"
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            />
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
        <label className="inline-flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={lateOnly}
            onChange={(event) => setLateOnly(event.target.checked)}
          />
          Late entries only
        </label>
        <label className="inline-flex items-center gap-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={flaggedOnly}
            onChange={(event) => setFlaggedOnly(event.target.checked)}
          />
          Reconciliation needed only
        </label>
      </div>

      {error && (
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}{" "}
          <button type="button" className="font-semibold underline" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}

      {loading ? (
        <div className="mt-4 space-y-2" role="status" aria-label="Loading daily reporting controls">
          <div className="skeleton h-16 rounded-lg" />
          <div className="skeleton h-24 rounded-lg" />
        </div>
      ) : !data ? null : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { label: "Reports", value: data.summary.total },
              { label: "Drafts", value: data.summary.drafts },
              { label: "Late entries", value: data.summary.lateEntries },
              { label: "Reconciliation needed", value: data.summary.withOpenFlags },
            ].map((item) => (
              <div key={item.label} className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{item.label}</p>
                <p className="mt-0.5 text-xl font-bold tnum text-slate-900">{item.value}</p>
              </div>
            ))}
          </div>

          {data.missingDates.length > 0 && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-sm font-semibold text-amber-900">Missing daily reports</p>
              <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto text-xs text-amber-900">
                {data.missingDates.slice(0, 12).map((missing) => (
                  <li key={`${missing.locationId}-${missing.businessDate}`}>
                    {missing.locationName} · {formatDate(missing.businessDate)}
                  </li>
                ))}
              </ul>
              {data.missingDates.length > 12 && (
                <p className="mt-1 text-xs text-amber-800">
                  +{data.missingDates.length - 12} more in the selected window.
                </p>
              )}
            </div>
          )}

          {data.accounts.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No reports match these filters.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <caption className="sr-only">
                  Daily reports with late-entry, float adjustment and reconciliation status
                </caption>
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                    <th scope="col" className="py-2 pr-3">Business date</th>
                    <th scope="col" className="py-2 pr-3">Branch</th>
                    <th scope="col" className="py-2 pr-3">Agent</th>
                    <th scope="col" className="py-2 pr-3">Status</th>
                    <th scope="col" className="py-2 pr-3 text-right">Opening</th>
                    <th scope="col" className="py-2 pr-3 text-right">Closing</th>
                    <th scope="col" className="py-2 pr-3">Reconciliation</th>
                  </tr>
                </thead>
                <tbody>
                  {data.accounts.map((account) => {
                    const openFlags = account.flags.filter((flag) => flag.status === "open");
                    return (
                      <tr key={account.id} className="border-b border-slate-100 align-top">
                        <td className="py-2.5 pr-3">
                          <Link
                            href={`/admin/reports/${account.id}`}
                            className="font-medium text-brand-700 hover:underline"
                          >
                            {formatDate(account.businessDate)}
                          </Link>
                        </td>
                        <td className="py-2.5 pr-3">{account.location.name}</td>
                        <td className="py-2.5 pr-3">{account.worker.fullName}</td>
                        <td className="py-2.5 pr-3">
                          <span className="badge badge-gray capitalize">{account.status}</span>
                          {account.lateEntry && (
                            <span className="badge badge-amber ml-1">Late</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-right tnum">
                          <CediAmount amount={account.openingTotal} />
                          {account.openingAdjustmentRecorded && (
                            <span className="block text-[11px] text-slate-500">float adjusted</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 text-right tnum">
                          <CediAmount amount={account.closingTotal} />
                        </td>
                        <td className="py-2.5 pr-3">
                          {openFlags.length === 0 ? (
                            <span className="text-xs text-slate-500">No open difference</span>
                          ) : (
                            <div className="space-y-1.5">
                              {openFlags.map((flag) => (
                                <div key={flag.id}>
                                  <p className="text-xs font-medium text-red-800">
                                    Late close differs by{" "}
                                    <CediAmount amount={flag.difference} showSign />
                                  </p>
                                  {resolvingId === flag.id ? (
                                    <div className="mt-1 space-y-1">
                                      <label
                                        htmlFor={`resolution-${flag.id}`}
                                        className="text-[11px] font-medium text-slate-700"
                                      >
                                        How was it resolved? (at least 10 characters)
                                      </label>
                                      <textarea
                                        id={`resolution-${flag.id}`}
                                        rows={2}
                                        value={resolutionNote}
                                        onChange={(event) => setResolutionNote(event.target.value)}
                                        className="w-full text-xs"
                                      />
                                      {resolveError && (
                                        <p className="text-[11px] text-red-700">{resolveError}</p>
                                      )}
                                      <div className="flex gap-2">
                                        <button
                                          type="button"
                                          className="btn btn-primary btn-sm"
                                          onClick={() => void handleResolve(flag.id)}
                                        >
                                          Save explanation
                                        </button>
                                        <button
                                          type="button"
                                          className="btn btn-secondary btn-sm"
                                          onClick={() => {
                                            setResolvingId(null);
                                            setResolutionNote("");
                                            setResolveError("");
                                          }}
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      className="text-[11px] font-semibold text-brand-700 underline"
                                      onClick={() => {
                                        setResolvingId(flag.id);
                                        setResolutionNote("");
                                        setResolveError("");
                                      }}
                                    >
                                      Record resolution
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
