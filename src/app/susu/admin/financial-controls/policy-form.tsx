"use client";

import { useState, useTransition } from "react";
import {
  publishFinancialControlPolicy,
  updateFinancialControlPolicyDraft,
  type ControlPolicyOverview,
  type PolicyActionResponse,
} from "@/lib/actions/financial-control.actions";

type PolicyRow = ControlPolicyOverview["operations"][number]["policies"][number];

interface Props {
  overview: ControlPolicyOverview;
  initial?: PolicyRow | null;
}

export function PolicyForm({ overview, initial = null }: Props) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<PolicyActionResponse | null>(null);
  const [lastMode, setLastMode] = useState<"draft" | "active">("active");
  type Operation = ControlPolicyOverview["operations"][number]["operation"];
  const editing = initial !== null;
  const knownOperation = (value: string | undefined): Operation | undefined =>
    overview.operations.find((row) => row.operation === value)?.operation;
  const [operation, setOperation] = useState<Operation>(
    knownOperation(initial?.operation) ?? overview.operations[0]?.operation ?? "susu.withdrawal"
  );
  const [scopeType, setScopeType] = useState(initial?.scopeType ?? "tenant");
  const [scopeId, setScopeId] = useState(initial?.scopeId ?? "");
  const [riskCategory, setRiskCategory] = useState(initial?.riskCategory ?? "routine");
  const [minAmount, setMinAmount] = useState(initial?.minAmountPesewa?.toString() ?? "");
  const [maxAmount, setMaxAmount] = useState(initial?.maxAmountPesewa?.toString() ?? "");
  const [dailyLimit, setDailyLimit] = useState(initial?.dailyCumulativeLimitPesewa?.toString() ?? "");
  const [requiredApprovals, setRequiredApprovals] = useState(initial?.requiredApprovals?.toString() ?? "0");
  const [requireStepUp, setRequireStepUp] = useState(initial?.requireStepUp ?? false);
  const [allowException, setAllowException] = useState(initial?.allowSingleAdministratorException ?? false);
  const [changeReason, setChangeReason] = useState(initial?.changeReason ?? "");
  const [effectiveFrom, setEffectiveFrom] = useState(initial?.effectiveFrom?.toISOString().slice(0, 16) ?? "");

  const selected = overview.operations.find((row) => row.operation === operation);
  const floor = selected?.floor ?? false;

  function submit(mode: "draft" | "active") {
    setResult(null);
    setLastMode(mode);
    startTransition(async () => {
      const common = {
        riskCategory,
        minAmountPesewa: minAmount,
        maxAmountPesewa: maxAmount,
        dailyCumulativeLimitPesewa: dailyLimit,
        requiredApprovals: floor ? "1" : requiredApprovals,
        requireStepUp: floor ? true : requireStepUp,
        allowSingleAdministratorException: allowException,
        changeReason,
        effectiveFrom,
      };
      const response = editing && initial
        ? await updateFinancialControlPolicyDraft({ ...common, policyId: initial.id })
        : await publishFinancialControlPolicy({
            ...common,
            operation,
            scopeType,
            scopeId: scopeType === "tenant" ? null : scopeId,
            status: mode,
          });
      setResult(response);
    });
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {editing ? `Edit draft version ${initial?.version}` : "Draft or publish a policy version"}
          </h2>
          <p className="mt-1 max-w-2xl text-xs text-slate-600">
            {editing
              ? "Editing keeps this row a draft: it has no effect until it is published. The operation, scope and version stay fixed so the edit cannot collide with another version group."
              : "Saving a draft records the proposed rules without making them effective. A different administrator publishes it from the version history; publishing closes the previous active version and makes this immutable version the one new postings cite. The mandatory floor is applied by the engine even when a legacy row says otherwise."}
          </p>
        </div>
        {floor ? (
          <span className="rounded-full bg-amber-50 px-3 py-1 text-[11px] font-medium text-amber-800">
            Mandatory approval floor
          </span>
        ) : null}
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <label className="text-xs font-medium text-slate-700">
          Operation
          <select
            className="input mt-1 block w-full"
            value={operation}
            disabled={editing}
            onChange={(event) => setOperation(event.target.value as Operation)}
          >
            {overview.operations.map((row) => (
              <option key={row.operation} value={row.operation}>
                {row.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium text-slate-700">
          Scope
          <select
            className="input mt-1 block w-full"
            value={scopeType}
            disabled={editing}
            onChange={(event) => {
              setScopeType(event.target.value);
              setScopeId("");
            }}
          >
            <option value="tenant">Whole business</option>
            <option value="branch">One branch</option>
            <option value="actor">One administrator</option>
          </select>
        </label>
        {scopeType !== "tenant" ? (
          <label className="text-xs font-medium text-slate-700">
            {scopeType === "branch" ? "Branch" : "Administrator"}
            <select
              className="input mt-1 block w-full"
              value={scopeId}
              disabled={editing}
              onChange={(event) => setScopeId(event.target.value)}
            >
              <option value="">Choose…</option>
              {(scopeType === "branch" ? overview.branches : overview.administrators).map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="text-xs font-medium text-slate-700">
          Risk category
          <select
            className="input mt-1 block w-full"
            value={riskCategory}
            onChange={(event) => setRiskCategory(event.target.value)}
          >
            <option value="routine">Routine</option>
            <option value="elevated">Elevated</option>
            <option value="high_value">High value</option>
            <option value="critical">Critical</option>
          </select>
        </label>
        <label className="text-xs font-medium text-slate-700">
          Effective from (optional)
          <input
            type="datetime-local"
            className="input mt-1 block w-full"
            value={effectiveFrom}
            onChange={(event) => setEffectiveFrom(event.target.value)}
          />
        </label>
        <label className="text-xs font-medium text-slate-700">
          Minimum amount (pesewa)
          <input
            inputMode="numeric"
            className="input mt-1 block w-full"
            value={minAmount}
            onChange={(event) => setMinAmount(event.target.value)}
            placeholder="No minimum"
          />
        </label>
        <label className="text-xs font-medium text-slate-700">
          Maximum amount (pesewa)
          <input
            inputMode="numeric"
            className="input mt-1 block w-full"
            value={maxAmount}
            onChange={(event) => setMaxAmount(event.target.value)}
            placeholder="No maximum"
          />
        </label>
        {operation === "susu.withdrawal" ? (
          <label className="text-xs font-medium text-slate-700">
            Daily cumulative limit (pesewa)
            <input
              inputMode="numeric"
              className="input mt-1 block w-full"
              value={dailyLimit}
              onChange={(event) => setDailyLimit(event.target.value)}
              placeholder="Not configured"
            />
          </label>
        ) : null}
        <label className="text-xs font-medium text-slate-700">
          Required approvals
          <select
            className="input mt-1 block w-full bg-slate-50"
            value={floor ? "1" : requiredApprovals}
            disabled={floor}
            onChange={(event) => setRequiredApprovals(event.target.value)}
          >
            <option value="0">0 — no additional approval</option>
            <option value="1">1 — one independent approval</option>
          </select>
          {floor ? (
            <span className="mt-1 block text-[11px] text-slate-500">
              Fixed at one independent approval by the floor.
            </span>
          ) : null}
        </label>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="flex items-start gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={floor ? true : requireStepUp}
            disabled={floor}
            onChange={(event) => setRequireStepUp(event.target.checked)}
          />
          <span>Require a fresh step-up authentication before applying</span>
        </label>
        <label className="flex items-start gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={allowException}
            onChange={(event) => setAllowException(event.target.checked)}
          />
          <span>
            Allow the audited single-administrator exception when no second
            administrator exists (never automatic for a new tenant)
          </span>
        </label>
      </div>

      <label className="mt-4 block text-xs font-medium text-slate-700">
        Why is this changing?
        <textarea
          className="input mt-1 block min-h-20 w-full"
          value={changeReason}
          onChange={(event) => setChangeReason(event.target.value)}
          placeholder="Required. This appears in the immutable policy history."
        />
      </label>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {editing ? (
          <button
            type="button"
            onClick={() => submit("draft")}
            disabled={pending}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {pending ? "Updating…" : "Update draft"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => submit("draft")}
            disabled={pending}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {pending && lastMode === "draft" ? "Saving…" : "Save draft for independent publication"}
          </button>
        )}
        {editing ? (
          <a href="/susu/admin/financial-controls" className="text-xs font-medium text-slate-600 underline">
            Cancel edit
          </a>
        ) : null}
        {result ? (
          <p
            role="status"
            className={result.success ? "text-xs text-emerald-700" : "text-xs text-red-700"}
          >
            {result.success
              ? editing
                ? `Updated draft version ${result.version}. It still has no effect until published.`
                : lastMode === "draft"
                  ? `Saved draft version ${result.version}. It has no effect until published.`
                  : `Published version ${result.version}. New postings cite it immediately.`
              : result.error}
          </p>
        ) : null}
      </div>
    </section>
  );
}