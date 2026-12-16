"use client";

import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  CheckCircle2,
  ChevronDown,
  Landmark,
  Receipt,
  Save,
  Send,
  Smartphone,
  Wallet,
  X,
} from "lucide-react";
import { useRedirectHandler } from "@/hooks/useRedirectHandler";
import { isRedirectError } from "@/lib/errors";

import { useEffect, useMemo, useState } from "react";
import { useObjectDraft } from "@/hooks/useObjectDraft";
import DraftIndicator from "@/components/DraftIndicator";
import Modal from "@/components/ui/Modal";
import { useParams, useRouter } from "next/navigation";
import {
  getDailyAccountById,
  saveDailyAccount,
  submitDailyAccount,
} from "@/lib/actions/daily-account.actions";
import { formatDate } from "@/lib/utils";
import CediAmount from "@/components/CediAmount";
import {
  calculateReconciliation,
  resolveStoredDifference,
} from "@/lib/momo-reconciliation";
import { sumExpenseLines } from "@/lib/expense-lines";
import QuickTransactionSummary from "@/components/momo/QuickTransactionSummary";
import DayFiguresPanel from "@/components/momo/DayFiguresPanel";
import type { LedgerSummary } from "@/lib/momo-ledger";
import { splitDailyTransactionTotals } from "@/lib/eod-totals";
import { SuccessTick } from "@/components/ui/SuccessTick";
import Notice from "@/components/ui/Notice";
import ReauthDialog from "@/components/ReauthDialog";
import { ACTOR_PROOF_REQUIRED } from "@/lib/tenant-policy";
import {
  OPENING_EXPLANATION_MIN_LENGTH,
  OPENING_EXPLANATION_REFUSAL,
  isOpeningExplanationMissing,
} from "@/lib/opening-balance";
import {
  OPENING_ADJUSTMENT_NOTE_MIN_LENGTH,
  hasOpeningAdjustments,
  isLateEntry,
  isOpeningAdjustmentNoteMissing,
  normalizeOpeningAdjustments,
  reconcileOpening,
} from "@/lib/momo-daily-reporting";

interface Expense {
  description: string;
  amount: number;
}
interface AccountDetail {
  id: string;
  businessDate: Date;
  status: string;
  createdAt?: string | Date;
  updatedAt?: string | Date;
  submittedAt?: string | null;
  lateEntry?: boolean;
  openingCashAdded?: number;
  openingFloatAdded?: number;
  openingCashWithdrawn?: number;
  openingFloatWithdrawn?: number;
  openingAdjustmentReference?: string | null;
  openingFloatAdjustmentNote?: string | null;
  openingReconciliation?: {
    hasPrior: boolean;
    previousBusinessDate: string | null;
    previousCash: number;
    previousFloat: number;
    previousTotal: number;
    cashAdded: number;
    floatAdded: number;
    cashWithdrawn: number;
    floatWithdrawn: number;
    additionsTotal: number;
    withdrawalsTotal: number;
    expectedCash: number;
    expectedFloat: number;
    expectedTotal: number;
    actualCash: number;
    actualFloat: number;
    actualTotal: number;
    cashDifference: number;
    floatDifference: number;
    totalDifference: number;
    material: boolean;
    documentedAdjustment: boolean;
  };
  reconciliationFlags?: Array<{
    id: string;
    businessDate: string;
    sourceBusinessDate: string;
    expectedCash: number;
    expectedFloat: number;
    actualCash: number;
    actualFloat: number;
    difference: number;
    status: string;
    reason: string;
    resolutionNote: string | null;
    createdAt: string;
  }>;
  openingMomoFloat: number;
  openingCash: number;
  startOfDayConfirmedAt?: string | null;
  openingCashReason?: string | null;
  openingFloatReason?: string | null;
  totalCashIn?: number;
  totalCashOut?: number;
  manualCashIn?: number;
  manualCashOut?: number;
  manualAirtimeSale?: number;
  additionalCommission?: number;
  debtsCollected: number;
  otherIncome?: number;
  commission: number;
  closingMomoFloat: number;
  closingCash: number;
  totalAirtimeSold: number;
  totalExpenses: number;
  calculatedDifference: number;
  differenceStatus: string;
  reconciliationNote: string | null;
  openingDifference: {
    previousBusinessDate: string;
    previousStatus: string;
    previousClosingCash: number;
    previousClosingMomoFloat: number;
    previousClosingTotal: number;
    cashDifference: number;
    floatDifference: number;
    material: boolean;
  } | null;
  ledgerMode: string;
  openingBalanceSource: string;
  carriedFromAccountId: string | null;
  openingAdjustmentReason: string | null;
  location: { name: string; code: string };
  expenses: Array<{ id: string; description: string; amount: number }>;
}

export default function DailyAccountFormPage() {
  const handleRedirect = useRedirectHandler();
  const params = useParams();
  const router = useRouter();
  const [account, setAccount] = useState<AccountDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [serverSavedAt, setServerSavedAt] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saveError, setSaveError] = useState("");

  const [openingCash, setOpeningCash] = useState(0);
  const [openingMomoFloat, setOpeningMomoFloat] = useState(0);
  const [closingCash, setClosingCash] = useState(0);
  const [closingMomoFloat, setClosingMomoFloat] = useState(0);
  // Additional daily commission (not already on an individual transaction).
  const [commission, setCommission] = useState(0);
  const [debtsCollected, setDebtsCollected] = useState(0);
  // Remaining totals not recorded as individual Quick Transactions.
  const [manualCashIn, setManualCashIn] = useState(0);
  const [manualCashOut, setManualCashOut] = useState(0);
  const [manualAirtimeSale, setManualAirtimeSale] = useState(0);
  // Operational transfer only: physical cash up, E-cash down. It never enters
  // the combined expected closing total.
  const [airtimeSold, setAirtimeSold] = useState(0);
  const [reconciliationNote, setReconciliationNote] = useState("");
  const [openingAdjustmentReason, setOpeningAdjustmentReason] = useState("");
  const [openingCashAdded, setOpeningCashAdded] = useState(0);
  const [openingFloatAdded, setOpeningFloatAdded] = useState(0);
  const [openingCashWithdrawn, setOpeningCashWithdrawn] = useState(0);
  const [openingFloatWithdrawn, setOpeningFloatWithdrawn] = useState(0);
  const [openingFloatAdjustmentNote, setOpeningFloatAdjustmentNote] = useState("");
  const [openingAdjustmentReference, setOpeningAdjustmentReference] = useState("");
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [ledgerSummary, setLedgerSummary] = useState<LedgerSummary | null>(null);

  // Unfinished daily accounts survive refresh and accidental navigation. The
  // draft is only applied when it is newer than the server record.
  const dailyDraft = useObjectDraft({
    draftKey: `worker-daily:${params.id}`,
    workflow: "worker.daily_account",
    enabled: Boolean(account && account.status === "draft"),
    serverUpdatedAt: account?.updatedAt ?? null,
    value: {
      openingCash,
      openingMomoFloat,
      closingCash,
      closingMomoFloat,
      commission,
      debtsCollected,
      airtimeSold,
      reconciliationNote,
      openingAdjustmentReason,
      openingCashAdded,
      openingFloatAdded,
      openingCashWithdrawn,
      openingFloatWithdrawn,
      openingFloatAdjustmentNote,
      openingAdjustmentReference,
      expenses,
    },
    restore: (draft) => {
      const value = draft as {
        openingCash?: number;
        openingMomoFloat?: number;
        closingCash?: number;
        closingMomoFloat?: number;
        expensesTotal?: number;
        commission?: number;
        debtsCollected?: number;
        airtimeSold?: number;
        reconciliationNote?: string;
        openingAdjustmentReason?: string;
        openingCashAdded?: number;
        openingFloatAdded?: number;
        openingCashWithdrawn?: number;
        openingFloatWithdrawn?: number;
        openingFloatAdjustmentNote?: string;
        openingAdjustmentReference?: string;
        expenses?: Expense[];
      };
      // Only apply keys the draft actually contains. A missing property must
      // never zero a value that came from the server record.
      if (value.openingCash !== undefined) setOpeningCash(Number(value.openingCash));
      if (value.openingMomoFloat !== undefined) setOpeningMomoFloat(Number(value.openingMomoFloat));
      if (value.closingCash !== undefined) setClosingCash(Number(value.closingCash));
      if (value.closingMomoFloat !== undefined) setClosingMomoFloat(Number(value.closingMomoFloat));
      if (value.commission !== undefined) setCommission(Number(value.commission));
      if (value.debtsCollected !== undefined) setDebtsCollected(Number(value.debtsCollected));
      if (value.airtimeSold !== undefined) setAirtimeSold(Number(value.airtimeSold));
      if (value.reconciliationNote !== undefined) setReconciliationNote(String(value.reconciliationNote));
      if (value.openingAdjustmentReason !== undefined) {
        setOpeningAdjustmentReason(String(value.openingAdjustmentReason));
      }
      if (value.openingCashAdded !== undefined) setOpeningCashAdded(Number(value.openingCashAdded));
      if (value.openingFloatAdded !== undefined) setOpeningFloatAdded(Number(value.openingFloatAdded));
      if (value.openingCashWithdrawn !== undefined) {
        setOpeningCashWithdrawn(Number(value.openingCashWithdrawn));
      }
      if (value.openingFloatWithdrawn !== undefined) {
        setOpeningFloatWithdrawn(Number(value.openingFloatWithdrawn));
      }
      if (value.openingFloatAdjustmentNote !== undefined) {
        setOpeningFloatAdjustmentNote(String(value.openingFloatAdjustmentNote));
      }
      if (value.openingAdjustmentReference !== undefined) {
        setOpeningAdjustmentReference(String(value.openingAdjustmentReference));
      }
      if (Array.isArray(value.expenses)) {
        const restored = value.expenses.map((expense) => ({
          description: String(expense?.description ?? ""),
          amount: Number(expense?.amount ?? 0),
        }));
        // An older draft may carry only the removed aggregate field. Keep the
        // money visible as one editable line instead of silently losing it.
        if (restored.length === 0) {
          const legacyTotal = Number(value.expensesTotal ?? 0);
          if (Number.isFinite(legacyTotal) && legacyTotal > 0) {
            restored.push({
              description: "Expenses carried from earlier draft",
              amount: legacyTotal,
            });
          }
        }
        setExpenses(restored);
      } else {
        const legacyTotal = Number(value.expensesTotal ?? 0);
        if (Number.isFinite(legacyTotal) && legacyTotal > 0) {
          setExpenses([
            { description: "Expenses carried from earlier draft", amount: legacyTotal },
          ]);
        }
      }
    },
  });

  const draftReady = !account || account.status !== "draft" || dailyDraft.ready;

  async function loadAccount() {
    try {
      const data = await getDailyAccountById(params.id as string);
      if (!data) {
        setError("Account not found or you don't have access");
        return;
      }
      const detail = data as unknown as AccountDetail;
      setAccount(detail);
      setOpeningCash(Number(detail.openingCash));
      setOpeningMomoFloat(Number(detail.openingMomoFloat));
      setClosingCash(Number(detail.closingCash));
      setClosingMomoFloat(Number(detail.closingMomoFloat));
      // Legacy aggregate rows stored the whole commission in `commission`.
      // Ledger rows store only the additive part in `additionalCommission`.
      setCommission(
        detail.ledgerMode === "ledger"
          ? Number(detail.additionalCommission ?? 0)
          : Number(detail.additionalCommission || detail.commission)
      );
      setDebtsCollected(Number(detail.debtsCollected));
      setAirtimeSold(Number(detail.totalAirtimeSold));
      setManualCashIn(
        detail.ledgerMode === "ledger"
          ? Number(detail.manualCashIn ?? 0)
          : Number(detail.manualCashIn || detail.totalCashIn || 0)
      );
      setManualCashOut(
        detail.ledgerMode === "ledger"
          ? Number(detail.manualCashOut ?? 0)
          : Number(detail.manualCashOut || detail.totalCashOut || 0)
      );
      setManualAirtimeSale(
        detail.ledgerMode === "ledger"
          ? Number(detail.manualAirtimeSale ?? 0)
          : Number(detail.manualAirtimeSale || detail.totalAirtimeSold || 0)
      );
      setReconciliationNote(detail.reconciliationNote ?? "");
      setOpeningAdjustmentReason(detail.openingAdjustmentReason ?? "");
      setOpeningCashAdded(Number(detail.openingCashAdded ?? 0));
      setOpeningFloatAdded(Number(detail.openingFloatAdded ?? 0));
      setOpeningCashWithdrawn(Number(detail.openingCashWithdrawn ?? 0));
      setOpeningFloatWithdrawn(Number(detail.openingFloatWithdrawn ?? 0));
      setOpeningFloatAdjustmentNote(detail.openingFloatAdjustmentNote ?? "");
      setOpeningAdjustmentReference(detail.openingAdjustmentReference ?? "");
      setExpenses(
        (detail.expenses ?? []).map((expense) => ({
          description: expense.description,
          amount: Number(expense.amount),
        }))
      );
      setServerSavedAt(detail.updatedAt ? new Date(detail.updatedAt).toISOString() : null);
    } catch (err) {
      if (handleRedirect(err, setError, "Failed to load account")) return;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAccount();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  function addExpense() {
    setExpenses((current) => [...current, { description: "", amount: 0 }]);
  }
  function removeExpense(index: number) {
    setExpenses((current) => current.filter((_, i) => i !== index));
  }
  function updateExpense(index: number, field: keyof Expense, value: string | number) {
    setExpenses((current) =>
      current.map((expense, rowIndex) =>
        rowIndex === index ? { ...expense, [field]: value } : expense
      )
    );
  }

  // The total is always derived from the rows. There is no editable aggregate.
  const expensesTotal = useMemo(
    () => sumExpenseLines(expenses),
    [expenses]
  );

  // Ledger-mode days derive these figures from the recorded transaction rows.
  // The manual inputs are hidden and ignored, so the same money cannot be
  // counted twice between the ledger and the closing form.
  const isLedger = account?.ledgerMode === "ledger";
  const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  const transactionCommission = isLedger ? (ledgerSummary?.transactionCommission ?? 0) : 0;
  // Total commission = commission on individual transactions + additional daily commission.
  const effectiveCommission = isLedger
    ? roundMoney((ledgerSummary?.commission ?? 0) + commission)
    : commission;
  const effectiveCashIn = isLedger
    ? roundMoney((ledgerSummary?.cashIn ?? 0) + manualCashIn)
    : manualCashIn;
  const effectiveCashOut = isLedger
    ? roundMoney((ledgerSummary?.cashOut ?? 0) + manualCashOut)
    : manualCashOut;
  const effectiveDebts = isLedger ? (ledgerSummary?.debtsCollected ?? debtsCollected) : debtsCollected;
  const effectiveOtherIncome = isLedger ? (ledgerSummary?.otherIncome ?? 0) : 0;
  const effectiveAirtime = isLedger
    ? roundMoney((ledgerSummary?.airtimeSold ?? 0) + manualAirtimeSale)
    : manualAirtimeSale;
  const effectiveExpenses = isLedger ? (ledgerSummary?.expenses ?? expensesTotal) : expensesTotal;
  // Clear three-way split for the End-of-Day screen: what Quick Transaction
  // recorded digitally, the additional remainder handled but not entered
  // individually, and the combined daily total (each counted once).
  const recordedCashIn = isLedger ? roundMoney(ledgerSummary?.cashIn ?? 0) : 0;
  const recordedCashOut = isLedger ? roundMoney(ledgerSummary?.cashOut ?? 0) : 0;
  const recordedAirtime = isLedger ? roundMoney(ledgerSummary?.airtimeSold ?? 0) : 0;

  const result = calculateReconciliation({
    openingCash,
    openingMomoFloat,
    debtsCollected: effectiveDebts,
    commission: effectiveCommission,
    otherIncome: effectiveOtherIncome,
    totalExpenses: effectiveExpenses,
    closingCash,
    closingMomoFloat,
  });
  const isShortage = result.status === "shortage";
  const isPositive = result.status === "positive";
  const isBalanced = result.status === "balanced";
  const hasWithdrawnProfit = isBalanced && result.profitNotRetained > 0;
  const statusClass = isShortage ? "text-red-700" : "text-emerald-700";
  const statusBg = isShortage
    ? "border-red-200 bg-red-50"
    : "border-emerald-200 bg-emerald-50";
  const explanationRequired = isShortage;

  // The server compares today's opening with the previous close when the day is
  // submitted. The form mirrors that comparison on the live figures, using the
  // same threshold and the same helper, so the requirement appears beside the
  // right field while the agent types instead of only after a round-trip.
  const openingDifference = account?.openingDifference ?? null;
  const liveAdjustments = normalizeOpeningAdjustments({
    cashAdded: openingCashAdded,
    floatAdded: openingFloatAdded,
    cashWithdrawn: openingCashWithdrawn,
    floatWithdrawn: openingFloatWithdrawn,
  });
  const liveOpening = reconcileOpening({
    previous: openingDifference
      ? {
          cash: openingDifference.previousClosingCash,
          float: openingDifference.previousClosingMomoFloat,
          businessDate: openingDifference.previousBusinessDate,
        }
      : null,
    adjustments: liveAdjustments,
    actualCash: openingCash,
    actualFloat: openingMomoFloat,
  });
  const liveOpeningMaterial = liveOpening.material;
  const liveAdjustmentNoteMissing = isOpeningAdjustmentNoteMissing(
    liveAdjustments,
    openingFloatAdjustmentNote
  );
  // Required before submission only. Saving a draft is never blocked by it.
  const openingExplanationMissing = isOpeningExplanationMissing(
    liveOpeningMaterial,
    openingAdjustmentReason
  );
  const reportIsLate =
    account?.lateEntry ??
    (account
      ? isLateEntry({
          businessDate: account.businessDate,
          createdAt: account.createdAt,
        })
      : false);

  function focusOpeningReason() {
    // The confirmation dialog restores focus to its trigger while it unmounts.
    // Move focus on the next frame so the field wins after that restoration.
    requestAnimationFrame(() => {
      const field = document.getElementById("opening-adjustment-reason");
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      field?.scrollIntoView({
        block: "center",
        behavior: reducedMotion ? "auto" : "smooth",
      });
      field?.focus({ preventScroll: true });
    });
  }

  async function buildFormData(): Promise<FormData> {
    const formData = new FormData();
    formData.set("openingCash", String(openingCash));
    formData.set("openingMomoFloat", String(openingMomoFloat));
    formData.set("closingCash", String(closingCash));
    formData.set("closingMomoFloat", String(closingMomoFloat));
    formData.set("commission", String(commission));
    formData.set("additionalCommission", String(commission));
    formData.set("debtsCollected", String(debtsCollected));
    formData.set("totalAirtimeSold", String(manualAirtimeSale));
    formData.set("manualCashIn", String(manualCashIn));
    formData.set("manualCashOut", String(manualCashOut));
    formData.set("manualAirtimeSale", String(manualAirtimeSale));
    formData.set("reconciliationNote", reconciliationNote.trim());
    formData.set("openingAdjustmentReason", openingAdjustmentReason.trim());
    formData.set("openingCashAdded", String(openingCashAdded));
    formData.set("openingFloatAdded", String(openingFloatAdded));
    formData.set("openingCashWithdrawn", String(openingCashWithdrawn));
    formData.set("openingFloatWithdrawn", String(openingFloatWithdrawn));
    formData.set("openingFloatAdjustmentNote", openingFloatAdjustmentNote.trim());
    formData.set("openingAdjustmentReference", openingAdjustmentReference.trim());
    formData.set(
      "expenses",
      JSON.stringify(
        expenses.map((expense) => ({
          description: expense.description,
          amount: expense.amount,
        }))
      )
    );
    return formData;
  }

  async function handleSave() {
    if (saving) return;
    // Saving a draft never depends on the opening-balance explanation. An agent
    // who does not yet know why today's opening differs must still be able to
    // put the day's figures on the server and finish the explanation later; the
    // rule is enforced when the day is submitted, and the form says so beside
    // the field.
    setSaving(true);
    setError("");
    setSuccess("");
    setSaveFailed(false);
    setSaveError("");
    try {
      const formData = await buildFormData();
      const saved = await withTimeout(
        saveDailyAccount(params.id as string, formData),
        20_000
      );
      if (saved.success) {
        const savedAt =
          (saved.data as { updatedAt?: string } | undefined)?.updatedAt ??
          new Date().toISOString();
        setServerSavedAt(savedAt);
        // Removing the device copy stops a stale local draft from replacing
        // saved figures the next time this day is opened. The committed
        // timestamp is shown to the agent and used by the next server read.
        await dailyDraft.clearDraft();
        setSuccess(
          `Draft saved successfully. Last saved at ${new Date(savedAt).toLocaleTimeString("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
          })}.`
        );
      } else {
        setSaveFailed(true);
        setSaveError(saved.error || "");
        if (saved.error && /opening balance differs|float adjustment/i.test(saved.error)) {
          focusOpeningReason();
        }
      }
    } catch (err) {
      if (isRedirectError(err)) {
        handleRedirect(err, setError, "");
        return;
      }
      setSaveFailed(true);
      setSaveError("");
    } finally {
      setSaving(false);
    }
  }

  const [actorProofOpen, setActorProofOpen] = useState(false);

  async function handleSubmit(actorProofToken?: string) {
    if (submitting) return;
    setSubmitting(true);
    setError("");
    try {
      if (liveAdjustmentNoteMissing) {
        setError(
          `You recorded a management float adjustment. Enter the reason for the adjustment (at least ${OPENING_ADJUSTMENT_NOTE_MIN_LENGTH} characters) before submitting. This is not the shortage explanation.`
        );
        setConfirmOpen(false);
        focusOpeningReason();
        return;
      }
      if (openingExplanationMissing) {
        setError(OPENING_EXPLANATION_REFUSAL);
        setConfirmOpen(false);
        focusOpeningReason();
        return;
      }
      if (explanationRequired && !reconciliationNote.trim()) {
        setError(
          "This account has a shortage. Explain the shortage before submitting. Your figures stay unchanged."
        );
        setConfirmOpen(false);
        return;
      }
      const formData = await buildFormData();
      const saveResult = await withTimeout(
        saveDailyAccount(params.id as string, formData),
        20_000
      );
      if (!saveResult.success) {
        setError(saveResult.error || "Failed to save");
        setConfirmOpen(false);
        return;
      }
      const submitResult = await withTimeout(
        submitDailyAccount(params.id as string, actorProofToken),
        20_000
      );
      if (submitResult.success) {
        setSubmitted(true);
        await dailyDraft.clearDraft();
        window.setTimeout(() => router.push("/worker/dashboard"), 900);
      } else if (submitResult.error === ACTOR_PROOF_REQUIRED) {
        // The business runs shared devices: the actor proves identity again
        // before the day is closed. The server refused, so ask for the password.
        setActorProofOpen(true);
        setError("");
      } else {
        setError(submitResult.error || "Failed to submit");
      }
    } catch (err) {
      if (handleRedirect(err, setError, "An unexpected error occurred")) return;
    } finally {
      setSubmitting(false);
      setConfirmOpen(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4 py-4" role="status" aria-label="Loading daily account">
        <div className="skeleton h-24 rounded-xl" />
        <div className="skeleton h-64 rounded-xl" />
        <div className="skeleton h-40 rounded-xl" />
      </div>
    );
  }
  if (!draftReady) {
    return (
      <div className="space-y-4 py-4" role="status" aria-live="polite" aria-busy="true">
        <p className="text-sm font-medium text-slate-700">Restoring your draft…</p>
        <div className="skeleton h-24 rounded-xl" />
        <div className="skeleton h-64 rounded-xl" />
        <div className="skeleton h-40 rounded-xl" />
      </div>
    );
  }
  if (!account) {
    return (
      <div className="text-center py-20">
        <p className="text-slate-500">Account not found</p>
        <button onClick={() => router.push("/worker/dashboard")} className="btn btn-primary mt-4">
          Back to Dashboard
        </button>
      </div>
    );
  }

  if (account.status !== "draft") {
    // New records use the stored net-profit model. Historical rows keep their
    // stored difference and are never recalculated.
    const stored = resolveStoredDifference(account);
    const actualClosing =
      Number(account.closingCash) + Number(account.closingMomoFloat);
    const openingTotal =
      Number(account.openingCash) + Number(account.openingMomoFloat);
    const netIncrease =
      Number(account.commission) +
      Number(account.debtsCollected) +
      Number(account.otherIncome ?? 0) -
      Number(account.totalExpenses);
    const expectedClosing = stored.netModel
      ? openingTotal + netIncrease
      : actualClosing - stored.difference;
    const profitRetained = stored.netModel
      ? Math.max(0, Math.min(actualClosing - openingTotal, netIncrease))
      : 0;
    const profitNotRetained = stored.netModel
      ? Math.max(0, netIncrease - profitRetained)
      : 0;
    const savedShortage = stored.status === "shortage";
    const additionalDailyCommission = Number(account.additionalCommission ?? 0);
    const transactionCommission = Math.max(
      0,
      Number(account.commission) - additionalDailyCommission
    );
    const totalCashIn = Number(account.totalCashIn ?? 0);
    const totalCashOut = Number(account.totalCashOut ?? 0);
    const savedBreakdown = splitDailyTransactionTotals({
      totalCashIn,
      totalCashOut,
      totalAirtimeSold: Number(account.totalAirtimeSold ?? 0),
      manualCashIn: account.manualCashIn,
      manualCashOut: account.manualCashOut,
      manualAirtimeSale: account.manualAirtimeSale,
    });
    return (
      <div className="space-y-4">
        <button
          onClick={() => router.push("/worker/dashboard")}
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
        >
          <ArrowLeft size={15} aria-hidden /> Back to dashboard
        </button>
        <QuickTransactionSummary accountId={account.id} status={account.status} />
        {account.reconciliationFlags && account.reconciliationFlags.length > 0 && (
          <section
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4"
            aria-labelledby="saved-reconciliation-flags-heading"
          >
            <h2
              id="saved-reconciliation-flags-heading"
              className="text-sm font-bold text-amber-950"
            >
              Reconciliation with a later-entered day
            </h2>
            <p className="mt-1 text-sm text-amber-900">
              An earlier day was entered after this report. This report&rsquo;s submitted
              figures are unchanged.
            </p>
            <ul className="mt-2 space-y-2 text-xs text-amber-950">
              {account.reconciliationFlags.map((flag) => (
                <li key={flag.id} className="rounded-lg border border-amber-200 bg-white/70 p-2.5">
                  <p className="font-semibold">
                    {formatDate(flag.sourceBusinessDate)} close vs this opening · difference{" "}
                    <CediAmount amount={flag.difference} showSign />
                  </p>
                  <p className="mt-0.5 font-medium text-amber-800">
                    <span className="capitalize">Status: {flag.status}</span>
                    {flag.resolutionNote ? ` · ${flag.resolutionNote}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[var(--shadow-card)]">
          <div className="bg-brand-900 px-5 py-5 text-white sm:px-7">
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-300">
              Daily account
            </p>
            <h1 className="mt-1 flex flex-wrap items-center gap-2 text-xl font-bold sm:text-2xl">
              {formatDate(account.businessDate)}
              {reportIsLate && <span className="badge badge-amber">Entered late</span>}
            </h1>
            <p className="mt-1 text-sm text-brand-200">
              {account.location.name} · {account.status}
            </p>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-brand-200">
              <span>
                Entered {new Date(account.createdAt ?? account.businessDate).toLocaleString("en-GB")}
              </span>
              {account.submittedAt && (
                <span>Submitted {new Date(account.submittedAt).toLocaleString("en-GB")}</span>
              )}
            </p>
          </div>
          <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-7">
            <SummaryTile label="Total Physical Cash at close" amount={Number(account.closingCash)} icon={<Banknote />} />
            <SummaryTile label="Total E-cash at close" amount={Number(account.closingMomoFloat)} icon={<Smartphone />} />
            <SummaryTile label="Total Commission" amount={Number(account.commission)} icon={<Receipt />} />
            <SummaryTile label="Actual closing accountability" amount={actualClosing} icon={<Landmark />} />
          </div>
          <div className="mx-5 mb-5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 sm:mx-7 sm:mb-7">
            <h2 className="text-sm font-bold text-slate-900">Daily transaction totals</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Recorded individually in the app, plus any additional transactions handled but not
              entered digitally, equals the combined daily total. Each amount is counted once.
            </p>
            <dl className="mt-3 space-y-2.5">
              {[
                {
                  label: "Cash In",
                  recorded: savedBreakdown.recordedCashIn,
                  additional: savedBreakdown.additionalCashIn,
                  combined: savedBreakdown.combinedCashIn,
                },
                {
                  label: "Cash Out",
                  recorded: savedBreakdown.recordedCashOut,
                  additional: savedBreakdown.additionalCashOut,
                  combined: savedBreakdown.combinedCashOut,
                },
                {
                  label: "Airtime Sale",
                  recorded: savedBreakdown.recordedAirtime,
                  additional: savedBreakdown.additionalAirtime,
                  combined: savedBreakdown.combinedAirtime,
                },
              ].map((row) => (
                <div key={row.label} className="rounded-lg border border-emerald-200/70 bg-white p-3">
                  <dt className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    {row.label}
                  </dt>
                  <dd className="mt-2 grid grid-cols-3 gap-2 text-center">
                    <div>
                      <span className="block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        Recorded in app
                      </span>
                      <span className="tnum mt-0.5 block text-sm font-bold text-slate-900">
                        <CediAmount amount={row.recorded} />
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        Additional manual
                      </span>
                      <span className="tnum mt-0.5 block text-sm font-bold text-slate-900">
                        <CediAmount amount={row.additional} />
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] font-medium uppercase tracking-wide text-emerald-800">
                        Combined total
                      </span>
                      <span className="tnum mt-0.5 block text-sm font-bold text-emerald-900">
                        <CediAmount amount={row.combined} />
                      </span>
                    </div>
                  </dd>
                </div>
              ))}
            </dl>
            <dl className="mt-3 grid grid-cols-2 gap-2 rounded-lg bg-white/80 p-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-[11px] font-medium text-slate-500">Transaction commission</dt>
                <dd className="tnum font-bold text-slate-900">
                  <CediAmount amount={transactionCommission} />
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500">Additional commission</dt>
                <dd className="tnum font-bold text-slate-900">
                  <CediAmount amount={additionalDailyCommission} />
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500">Combined commission</dt>
                <dd className="tnum font-bold text-emerald-900">
                  <CediAmount amount={Number(account.commission)} />
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500">Debts collected</dt>
                <dd className="tnum font-bold text-slate-900">
                  <CediAmount amount={Number(account.debtsCollected)} />
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500">Expenses</dt>
                <dd className="tnum font-bold text-red-700">
                  <CediAmount amount={Number(account.totalExpenses)} />
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-slate-500">Net accountability increase</dt>
                <dd className="tnum font-bold text-slate-900">
                  <CediAmount amount={netIncrease} showSign />
                </dd>
              </div>
            </dl>
          </div>
          <p className="mx-5 -mt-1 mb-4 text-xs text-slate-500 sm:mx-7 sm:mb-5">
            Total Cash In and Total Cash Out add recorded Quick Transactions and any remaining
            manual totals entered at End-of-Day, each counted once. Airtime Sold moves money
            from E-cash to physical cash. It is shown for accountability but never changes the
            expected closing total or counts as commission.
          </p>
          <div className="mx-5 mb-5 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:mx-7 sm:mb-7">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-bold text-slate-900">Expenses</p>
              <p className="text-sm font-bold tnum text-slate-900">
                <CediAmount amount={Number(account.totalExpenses)} />
              </p>
            </div>
            {account.expenses.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">No expenses recorded.</p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {account.expenses.map((expense) => (
                  <li key={expense.id} className="flex justify-between gap-3 text-sm">
                    <span className="text-slate-600">{expense.description}</span>
                    <span className="font-medium tnum text-slate-800">
                      <CediAmount amount={Number(expense.amount)} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className={`m-5 mt-0 rounded-xl border p-4 sm:m-7 sm:mt-0 ${savedShortage ? "border-red-200 bg-red-50" : "border-emerald-200 bg-emerald-50"}`}>
            <div className="flex items-start gap-3">
              {savedShortage ? (
                <AlertTriangle className="mt-0.5 text-red-700" size={22} aria-hidden />
              ) : (
                <SuccessTick size={30} label={stored.status === "balanced" ? "Balanced" : "Positive surplus"} />
              )}
              <div>
                <p className={`font-semibold ${savedShortage ? "text-red-900" : "text-emerald-900"}`}>
                  {savedShortage
                    ? "SHORTAGE — INVESTIGATION REQUIRED"
                    : stored.status === "balanced"
                      ? "BALANCED"
                      : "POSITIVE SURPLUS"}
                </p>
                <p className="mt-1 text-sm text-slate-700">
                  Opening <CediAmount amount={openingTotal} /> · Net accountability increase{" "}
                  <CediAmount amount={netIncrease} showSign /> · Expected{" "}
                  <CediAmount amount={expectedClosing} /> · Actual{" "}
                  <CediAmount amount={actualClosing} /> · Difference{" "}
                  <CediAmount amount={stored.difference} showSign className="font-semibold" />
                </p>
                {stored.netModel && (
                  <p className="mt-2 text-sm text-slate-600">
                    Increase retained <CediAmount amount={profitRetained} /> · Increase withdrawn
                    / not retained <CediAmount amount={profitNotRetained} />. Withdrawn
                    increase is not a loss.
                  </p>
                )}
                {account.reconciliationNote && (
                  <p className="mt-2 text-sm text-slate-600">
                    Explanation: {account.reconciliationNote}
                  </p>
                )}
              </div>
            </div>
          </div>
          <p className="border-t border-slate-100 px-5 py-4 text-sm text-slate-500 sm:px-7">
            This report is read-only. Ask an administrator to correct a submitted figure.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-28">
      <button
        onClick={() => router.push("/worker/dashboard")}
        className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800"
      >
        <ArrowLeft size={15} aria-hidden /> Back to dashboard
      </button>

      <header className="overflow-hidden rounded-2xl bg-brand-900 text-white shadow-[var(--shadow-raised)]">
        <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-end sm:justify-between sm:px-7">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-gold-300">
              MoMo daily closing
            </p>
            <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
              {formatDate(account.businessDate)}
              {reportIsLate && <span className="badge badge-amber">Entered late</span>}
            </h1>
            <p className="mt-1 text-sm text-brand-200">{account.location.name}</p>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-brand-200">
              <span>
                Entered {new Date(account.createdAt ?? account.businessDate).toLocaleString("en-GB")}
              </span>
              {reportIsLate && <span>Business date kept as recorded</span>}
              {account.submittedAt && (
                <span>Submitted {new Date(account.submittedAt).toLocaleString("en-GB")}</span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-sm">
            <CheckCircle2 size={16} className="text-gold-300" aria-hidden />
            <span>Cash and E-cash are the two pockets of the same business money.</span>
          </div>
        </div>
      </header>

      {error && (
        <Notice type="error" className="text-sm" message={error}>
          {error}
        </Notice>
      )}
      {success && (
        <Notice type="success" className="text-sm" message={success}>
          {success}
        </Notice>
      )}
      {saveFailed && (
        <Notice
          type="error"
          className="flex flex-wrap items-center gap-3 text-sm"
          message={`We couldn't save your draft${saveError && saveError !== "Failed to save" ? `: ${saveError}` : ""}. Your changes are still on this page.`}
        >
          <span>
            We couldn&apos;t save your draft. Your changes are still on this page.
            Please try again.
            {saveError && saveError !== "Failed to save" ? ` ${saveError}` : ""}
          </span>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="btn btn-secondary btn-sm"
          >
            {saving ? "Retrying…" : "Retry save"}
          </button>
        </Notice>
      )}
      {account.reconciliationFlags && account.reconciliationFlags.length > 0 && (
        <section
          className="rounded-2xl border border-amber-300 bg-amber-50 p-4"
          aria-labelledby="reconciliation-flags-heading"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 flex-none text-amber-700" size={20} aria-hidden />
            <div className="min-w-0">
              <h2 id="reconciliation-flags-heading" className="text-sm font-bold text-amber-950">
                Reconciliation with a later-entered day
              </h2>
              <p className="mt-1 text-sm text-amber-900">
                An earlier business day was entered after this report. Its closing figures
                differ from this report&rsquo;s opening. This report has not been changed;
                management will review the difference.
              </p>
              <ul className="mt-2 space-y-2 text-xs text-amber-950">
                {account.reconciliationFlags.map((flag) => (
                  <li key={flag.id} className="rounded-lg border border-amber-200 bg-white/70 p-2.5">
                    <p className="font-semibold">
                      {formatDate(flag.sourceBusinessDate)} close vs this opening · difference{" "}
                      <CediAmount amount={flag.difference} showSign />
                    </p>
                    <p className="mt-0.5 text-amber-800">
                      Expected opening cash <CediAmount amount={flag.expectedCash} /> · E-cash{" "}
                      <CediAmount amount={flag.expectedFloat} />. Recorded opening cash{" "}
                      <CediAmount amount={flag.actualCash} /> · E-cash{" "}
                      <CediAmount amount={flag.actualFloat} />.
                    </p>
                    <p className="mt-0.5 font-medium text-amber-800">
                      <span className="capitalize">Status: {flag.status}</span>
                      {flag.resolutionNote ? ` · ${flag.resolutionNote}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
      <DraftIndicator
        status={dailyDraft.status}
        lastSavedAt={dailyDraft.lastSavedAt}
        onDiscard={dailyDraft.clearDraft}
        onAcknowledge={dailyDraft.acknowledgeRestored}
        onRetry={dailyDraft.retry}
      />
      {serverSavedAt && !saving && !success && (
        <p className="text-xs text-slate-500" role="status">
          Last saved to the server at{" "}
          {new Date(serverSavedAt).toLocaleTimeString("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
          })}
          .
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="space-y-4">
          {/* START OF DAY — blue/indigo */}
          <section className="overflow-hidden rounded-2xl border border-indigo-200 bg-white shadow-[var(--shadow-card)]">
            <div className="flex items-start gap-3 bg-indigo-50 px-4 py-3.5 sm:px-5">
              <div className="flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-indigo-600 text-white" aria-hidden>
                <Landmark size={17} />
              </div>
              <div>
                <p className="text-[11px] font-bold tracking-[0.14em] text-indigo-700">START OF DAY</p>
                <h2 className="text-base font-bold text-slate-900">Opening balances</h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  All the business money available to you when operations begin.
                </p>
              </div>
            </div>
            <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
              <MoneyField
                id="opening-cash"
                label="Total Physical Cash"
                value={openingCash}
                onChange={setOpeningCash}
                hint="All physical business cash at the start of the day."
                tone="indigo"
              />
              <MoneyField
                id="opening-float"
                label="Total E-cash"
                value={openingMomoFloat}
                onChange={setOpeningMomoFloat}
                hint="All electronic MoMo float at the start of the day."
                tone="indigo"
              />
            </div>
            <div className="mx-4 mb-4 flex items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-3 sm:mx-5 sm:mb-5">
              <span className="text-sm font-semibold text-indigo-900">Combined opening money</span>
              <span className="text-lg font-bold tnum text-indigo-950">
                <CediAmount amount={result.openingTotal} />
              </span>
            </div>
            <div className="mx-4 mb-4 space-y-3 sm:mx-5 sm:mb-5">
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-3">
                <p className="text-xs font-semibold text-indigo-900">
                  Opening source:{" "}
                  {account.openingBalanceSource === "carried"
                    ? "carried from the last reviewed close"
                    : account.openingBalanceSource === "manual_adjusted"
                      ? "manually entered with a documented adjustment or difference"
                      : "entered manually"}
                </p>

                <details
                  className="mt-2 rounded-lg border border-indigo-200 bg-white/80"
                  open={hasOpeningAdjustments(liveAdjustments)}
                >
                  <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-indigo-900">
                    Management float adjustment (optional)
                  </summary>
                  <div className="border-t border-indigo-100 p-3">
                    <p className="text-[11px] text-indigo-900">
                      Did management add, collect or change your working float before you
                      started business today? Record it here. It explains your opening
                      balance; an authorised adjustment is not a shortage.
                    </p>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      <MoneyField
                        id="opening-cash-added"
                        label="Physical cash added"
                        value={openingCashAdded}
                        onChange={setOpeningCashAdded}
                        hint="Extra physical cash management gave you."
                        tone="indigo"
                        nested
                      />
                      <MoneyField
                        id="opening-float-added"
                        label="E-cash added"
                        value={openingFloatAdded}
                        onChange={setOpeningFloatAdded}
                        hint="Extra MoMo float management gave you."
                        tone="indigo"
                        nested
                      />
                      <MoneyField
                        id="opening-cash-withdrawn"
                        label="Physical cash collected"
                        value={openingCashWithdrawn}
                        onChange={setOpeningCashWithdrawn}
                        hint="Physical cash management collected or withdrew."
                        tone="indigo"
                        nested
                      />
                      <MoneyField
                        id="opening-float-withdrawn"
                        label="E-cash collected"
                        value={openingFloatWithdrawn}
                        onChange={setOpeningFloatWithdrawn}
                        hint="E-cash management collected or withdrew."
                        tone="indigo"
                        nested
                      />
                    </div>
                    <label
                      htmlFor="opening-float-adjustment-note"
                      className="mt-3 block text-xs font-semibold text-indigo-900"
                    >
                      Reason for the adjustment
                      {hasOpeningAdjustments(liveAdjustments) && (
                        <span className="ml-1 font-bold text-amber-800">(required to submit)</span>
                      )}
                    </label>
                    <textarea
                      id="opening-float-adjustment-note"
                      rows={2}
                      maxLength={500}
                      aria-required={hasOpeningAdjustments(liveAdjustments)}
                      aria-invalid={liveAdjustmentNoteMissing}
                      aria-describedby="opening-float-adjustment-help"
                      value={openingFloatAdjustmentNote}
                      onChange={(event) => setOpeningFloatAdjustmentNote(event.target.value)}
                      placeholder="For example: management collected GH₵500 of yesterday's cash."
                      className={`mt-1 w-full ${liveAdjustmentNoteMissing ? "!border-red-400" : ""}`}
                    />
                    <p id="opening-float-adjustment-help" className="mt-1 text-[11px] text-indigo-800">
                      This records what management did before trading began. It is not the
                      opening discrepancy explanation and it is not the closing shortage
                      explanation.
                    </p>
                    <label
                      htmlFor="opening-adjustment-reference"
                      className="mt-2 block text-xs font-semibold text-indigo-900"
                    >
                      Management reference (optional)
                    </label>
                    <input
                      id="opening-adjustment-reference"
                      type="text"
                      maxLength={120}
                      value={openingAdjustmentReference}
                      onChange={(event) => setOpeningAdjustmentReference(event.target.value)}
                      placeholder="Reference, note or confirmation number"
                      className="mt-1 w-full"
                    />
                    {liveAdjustmentNoteMissing && (
                      <p className="mt-1 text-[11px] font-semibold text-amber-800" role="status">
                        Add at least {OPENING_ADJUSTMENT_NOTE_MIN_LENGTH} characters explaining
                        the adjustment to submit. You can still save this day as a draft.
                      </p>
                    )}
                  </div>
                </details>
              </div>

              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-3">
                <p className="text-xs font-semibold text-indigo-900">
                  Opening reconciliation breakdown
                </p>
                {liveOpening.hasPrior ? (
                  <dl className="mt-2 space-y-1 text-[11px] text-indigo-900">
                    <div className="flex items-start justify-between gap-2">
                      <dt className="min-w-0 break-words">
                        Previous close
                        {liveOpening.previousBusinessDate
                          ? ` (${formatDate(liveOpening.previousBusinessDate)})`
                          : ""}
                        <span className="block text-indigo-700">
                          Cash <CediAmount amount={liveOpening.previousCash} /> · E-cash{" "}
                          <CediAmount amount={liveOpening.previousFloat} />
                        </span>
                      </dt>
                      <dd className="flex-none font-semibold tnum">
                        <CediAmount amount={liveOpening.previousTotal} />
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <dt className="min-w-0 break-words">+ Added by management</dt>
                      <dd className="flex-none font-semibold tnum">
                        <CediAmount amount={liveOpening.additionsTotal} />
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <dt className="min-w-0 break-words">− Collected by management</dt>
                      <dd className="flex-none font-semibold tnum">
                        <CediAmount amount={liveOpening.withdrawalsTotal} />
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2 border-t border-indigo-200 pt-1">
                      <dt className="min-w-0 break-words">Expected opening (cash + E-cash)</dt>
                      <dd className="flex-none font-semibold tnum">
                        <CediAmount amount={liveOpening.expectedTotal} />
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <dt className="min-w-0 break-words">Actual opening (cash + E-cash)</dt>
                      <dd className="flex-none font-semibold tnum">
                        <CediAmount amount={liveOpening.actualTotal} />
                      </dd>
                    </div>
                    <div className="flex items-start justify-between gap-2">
                      <dt className="min-w-0 break-words">Remaining unexplained difference</dt>
                      <dd
                        className={`flex-none font-bold tnum ${liveOpeningMaterial ? "text-amber-800" : "text-emerald-800"}`}
                      >
                        <CediAmount amount={liveOpening.totalDifference} showSign />
                      </dd>
                    </div>
                    {liveOpening.previousBusinessDate &&
                      account.openingDifference?.previousStatus !== "reviewed" && (
                        <p className="pt-1 text-indigo-800">
                          The previous day is {account.openingDifference?.previousStatus}, so
                          its close is a reference only and cannot be carried forward
                          automatically.
                        </p>
                      )}
                  </dl>
                ) : (
                  <p className="mt-2 text-[11px] text-indigo-800">
                    There is no earlier close for this branch, so this is the first opening
                    balance. Additions and collections are still recorded for the audit trail.
                  </p>
                )}
                {liveOpening.hasPrior &&
                  liveOpening.documentedAdjustment &&
                  !liveOpeningMaterial && (
                    <p className="mt-2 rounded-lg bg-emerald-50 px-2.5 py-2 text-[11px] text-emerald-900">
                      The documented management adjustment explains the opening position. This
                      is not a shortage and no discrepancy explanation is needed.
                    </p>
                  )}
                {liveOpeningMaterial && (
                  <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-2 text-[11px] font-medium text-amber-900">
                    After accounting for documented adjustments, GH₵
                    {Math.abs(liveOpening.totalDifference).toFixed(2)} is still unexplained.
                    Explain the remaining difference below before submitting.
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 px-3.5 py-3">
                <label
                  htmlFor="opening-adjustment-reason"
                  className="block text-xs font-semibold text-indigo-900"
                >
                  Opening balance discrepancy explanation
                  {liveOpeningMaterial && (
                    <span className="ml-1 font-bold text-amber-800">(required to submit)</span>
                  )}
                </label>
                <textarea
                  id="opening-adjustment-reason"
                  rows={2}
                  maxLength={500}
                  aria-required={liveOpeningMaterial}
                  aria-invalid={openingExplanationMissing}
                  aria-describedby="opening-adjustment-help"
                  value={openingAdjustmentReason}
                  onChange={(event) => {
                    setOpeningAdjustmentReason(event.target.value);
                    if (saveFailed && /opening balance/i.test(saveError)) {
                      setSaveFailed(false);
                      setSaveError("");
                    }
                  }}
                  placeholder="Explain the remaining difference from the previous close (at least 10 characters)."
                  className={`mt-1 w-full ${openingExplanationMissing ? "!border-red-400" : ""}`}
                />
                <p id="opening-adjustment-help" className="mt-1 text-[11px] text-indigo-800">
                  Your opening balance differs from the previous recorded closing balance after
                  accounting for documented adjustments. Explain the remaining difference. This
                  is not the closing shortage explanation. Required before you submit, never
                  before you save.
                </p>
                {openingExplanationMissing && (
                  <p className="mt-1 text-[11px] font-semibold text-amber-800" role="status">
                    Add at least {OPENING_EXPLANATION_MIN_LENGTH} characters explaining the
                    difference to submit. You can still save this day as a draft without it.
                  </p>
                )}
              </div>
            </div>
          </section>

          <QuickTransactionSummary
            accountId={account.id}
            status={account.status}
            onSummaryChange={setLedgerSummary}
          />

          {/* END OF DAY — green/teal */}
          <section className="overflow-hidden rounded-2xl border border-emerald-200 bg-white shadow-[var(--shadow-card)]">
            <div className="flex items-start gap-3 bg-emerald-50 px-4 py-3.5 sm:px-5">
              <div className="flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-emerald-600 text-white" aria-hidden>
                <Wallet size={17} />
              </div>
              <div>
                <p className="text-[11px] font-bold tracking-[0.14em] text-emerald-700">END OF DAY</p>
                <h2 className="text-base font-bold text-slate-900">Closing balances and accountability</h2>
                <p className="mt-0.5 text-sm text-slate-600">
                  Enter what you actually have, plus today&apos;s expenses, commission and debts collected.
                </p>
              </div>
            </div>
            <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
              <MoneyField
                id="closing-cash"
                label="Total Physical Cash"
                value={closingCash}
                onChange={setClosingCash}
                hint="The physical cash you actually counted at closing."
                tone="emerald"
              />
              <MoneyField
                id="closing-float"
                label="Total E-cash"
                value={closingMomoFloat}
                onChange={setClosingMomoFloat}
                hint="The MoMo E-cash balance you actually see at closing."
                tone="emerald"
              />
              <MoneyField
                id="commission"
                label="Additional commission earned today"
                value={commission}
                onChange={setCommission}
                hint="Only commission that was not already entered on individual transactions. Transaction commission is added automatically."
                tone="emerald"
              />
              <div className="sm:col-span-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
                <p className="text-sm font-bold text-slate-900">Daily transaction totals</p>
                <p className="mt-0.5 text-xs text-slate-600">
                  <strong>Recorded in app</strong> comes from Quick Transactions saved today and
                  updates automatically. <strong>Additional handled</strong> is only for
                  transactions you handled but did not enter individually — enter one lump sum
                  per type, never guess missing transactions from amounts or phone numbers.
                  Both are added once to give the <strong>combined daily total</strong>.
                </p>
                <div className="mt-3 space-y-2.5">
                  <EodTotalRow
                    id="manual-cash-in"
                    label="Cash In"
                    recorded={recordedCashIn}
                    additional={manualCashIn}
                    combined={effectiveCashIn}
                    onAdditionalChange={setManualCashIn}
                    tone="emerald"
                  />
                  <EodTotalRow
                    id="manual-cash-out"
                    label="Cash Out"
                    recorded={recordedCashOut}
                    additional={manualCashOut}
                    combined={effectiveCashOut}
                    onAdditionalChange={setManualCashOut}
                    tone="sky"
                  />
                  <EodTotalRow
                    id="manual-airtime-sale"
                    label="Airtime Sale"
                    recorded={recordedAirtime}
                    additional={manualAirtimeSale}
                    combined={effectiveAirtime}
                    onAdditionalChange={setManualAirtimeSale}
                    tone="amber"
                    hint="Airtime is a transfer between cash and E-cash, not profit."
                  />
                </div>
                <div className="mt-3 rounded-lg border border-emerald-200/70 bg-white p-3">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Recorded transaction commission
                      </p>
                      <p className="tnum mt-0.5 text-sm font-bold text-slate-900">
                        <CediAmount amount={transactionCommission} />
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Additional commission
                      </p>
                      <p className="tnum mt-0.5 text-sm font-bold text-slate-900">
                        <CediAmount amount={commission} />
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                        Combined commission
                      </p>
                      <p className="tnum mt-0.5 text-sm font-bold text-emerald-900">
                        <CediAmount amount={effectiveCommission} />
                      </p>
                    </div>
                  </div>
                </div>
              </div>
              {!isLedger && (
                <>
              <div className="sm:col-span-2 overflow-hidden rounded-xl border border-emerald-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-100 bg-emerald-50/60 px-3 py-2.5">
                  <div>
                    <p className="text-sm font-bold text-slate-900">Expenses</p>
                    <p className="text-xs text-slate-600">
                      Add each cost. The total is calculated from these lines.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addExpense}
                    className="btn btn-secondary btn-sm"
                  >
                    + Add Expense
                  </button>
                </div>
                <div className="space-y-2 p-3">
                  {expenses.length === 0 && (
                    <p className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-sm text-slate-500">
                      No expenses recorded today. Total is GH₵0.00.
                    </p>
                  )}
                  {expenses.map((expense, index) => (
                    <div
                      key={index}
                      className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-end"
                    >
                      <label className="block text-xs font-semibold text-slate-700">
                        Description
                        <input
                          id={`expense-desc-${index}`}
                          type="text"
                          maxLength={200}
                          autoComplete="off"
                          placeholder="For example Transport"
                          className="mt-1 w-full"
                          value={expense.description}
                          onChange={(event) =>
                            updateExpense(index, "description", event.target.value)
                          }
                        />
                      </label>
                      <label className="block text-xs font-semibold text-slate-700">
                        Amount
                        <span className="mt-1 flex items-center rounded-lg border border-slate-300 bg-white px-2 focus-within:border-brand-500">
                          <span className="text-xs font-semibold text-slate-500" aria-hidden>
                            GH₵
                          </span>
                          <input
                            id={`expense-amount-${index}`}
                            type="number"
                            autoComplete="off"
                            inputMode="decimal"
                            step="0.01"
                            min="0.01"
                            placeholder="0.00"
                            className="!border-0 !bg-transparent !px-1.5 !py-2 !shadow-none"
                            value={expense.amount || ""}
                            onChange={(event) =>
                              updateExpense(
                                index,
                                "amount",
                                Number.parseFloat(event.target.value) || 0
                              )
                            }
                          />
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() => removeExpense(index)}
                        className="justify-self-end rounded-lg p-2 text-red-600 hover:bg-red-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                        aria-label={`Remove expense ${index + 1}`}
                      >
                        <X size={18} aria-hidden />
                      </button>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-3 rounded-lg bg-emerald-50 px-3 py-2.5">
                    <span className="text-sm font-bold text-emerald-950">Total Expenses</span>
                    <span className="text-lg font-bold tnum text-emerald-950">
                      <CediAmount amount={expensesTotal} />
                    </span>
                  </div>
                </div>
              </div>
              <div className="sm:col-span-2">
                <MoneyField
                  id="debts-collected"
                  label="Debts Collected"
                  value={debtsCollected}
                  onChange={setDebtsCollected}
                  hint="Money received today from people who previously owed you. Count each receipt once."
                  tone="emerald"
                />
              </div>
                </>
              )}
              {isLedger && (
                <DayFiguresPanel accountId={account.id} onSummaryChange={setLedgerSummary} />
              )}
              {isLedger && (
                <div className="sm:col-span-2 rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2.5 text-sm text-sky-950">
                  <p className="font-semibold">Transaction commission, debts, other income and expenses come from today&apos;s recorded entries.</p>
                  <p className="mt-1 text-xs text-sky-900">
                    They are re-derived when you submit, so nothing is counted twice. Additional commission entered above is added once to transaction commission.
                  </p>
                  <p className="mt-1 text-xs text-sky-900">
                    Transaction commission <CediAmount amount={transactionCommission} /> · Additional commission <CediAmount amount={commission} /> · Total commission <CediAmount amount={effectiveCommission} /> · Debts <CediAmount amount={effectiveDebts} /> · Other income <CediAmount amount={effectiveOtherIncome} /> · Expenses <CediAmount amount={effectiveExpenses} /> · Airtime <CediAmount amount={effectiveAirtime} />
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* Reconciliation result */}
          <section className={`rounded-2xl border p-4 shadow-[var(--shadow-card)] sm:p-5 ${statusBg}`}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                {isShortage ? (
                  <AlertTriangle size={28} className="mt-0.5 flex-none text-red-700" aria-hidden />
                ) : (
                  <SuccessTick
                    size={36}
                    label={isBalanced ? "Balanced" : "Positive surplus"}
                  />
                )}
                <div>
                  <p className={`text-lg font-bold ${statusClass}`}>
                    {isBalanced
                      ? "BALANCED"
                      : isPositive
                        ? "POSITIVE SURPLUS"
                        : "SHORTAGE — INVESTIGATION REQUIRED"}
                  </p>
                  <p className="mt-1 max-w-md text-sm text-slate-600">
                    {isBalanced
                      ? result.profitNotRetained > 0
                        ? "The counted money is within the expected range. Increase not retained is shown separately. It is not a loss."
                        : "Actual closing is within the expected accountability range."
                      : isPositive
                        ? "Actual money is above the full expected closing total. This is a positive surplus, not a shortage."
                        : "Actual money is below the opening capital floor. Explain the shortage before you submit. Do not change the counted figures to force a balance."}
                  </p>
                </div>
              </div>
              <p className={`text-2xl font-bold tnum sm:text-right ${statusClass}`}>
                <CediAmount amount={result.difference} showSign />
              </p>
            </div>

            {hasWithdrawnProfit && (
              <div className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-950" role="status">
                <p className="font-semibold">Increase withdrawn, not a loss</p>
                <p className="mt-1">
                  <CediAmount amount={result.profitNotRetained} /> of today&apos;s
                  increase is not in the counted closing total. This is the owner&apos;s
                  withdrawal or money not retained in the business. It is not a shortage.
                  A shortage is reported only when the counted money is below the opening
                  capital floor of <CediAmount amount={result.capitalFloor} />.
                </p>
              </div>
            )}

            <div className="mt-4 space-y-2 border-t border-white/60 pt-4 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Opening physical cash</span>
                <CediAmount amount={openingCash} className="font-semibold" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Opening E-cash</span>
                <CediAmount amount={openingMomoFloat} className="font-semibold" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Opening Total</span>
                <CediAmount amount={result.openingTotal} className="font-semibold" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Cash In · recorded + additional = combined</span>
                <span className="tnum text-right font-semibold text-slate-900">
                  <CediAmount amount={recordedCashIn} /> + <CediAmount amount={manualCashIn} /> ={" "}
                  <CediAmount amount={effectiveCashIn} />
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Cash Out · recorded + additional = combined</span>
                <span className="tnum text-right font-semibold text-slate-900">
                  <CediAmount amount={recordedCashOut} /> + <CediAmount amount={manualCashOut} /> ={" "}
                  <CediAmount amount={effectiveCashOut} />
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Airtime Sale · recorded + additional = combined</span>
                <span className="tnum text-right font-semibold text-slate-900">
                  <CediAmount amount={recordedAirtime} /> + <CediAmount amount={manualAirtimeSale} /> ={" "}
                  <CediAmount amount={effectiveAirtime} />
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Transaction commission</span>
                <CediAmount amount={transactionCommission} className="font-semibold text-emerald-800" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Additional daily commission</span>
                <CediAmount amount={isLedger ? commission : effectiveCommission} className="font-semibold text-emerald-800" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">+ Total Commission</span>
                <CediAmount amount={effectiveCommission} className="font-semibold text-emerald-800" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">+ Debts Collected</span>
                <CediAmount amount={effectiveDebts} className="font-semibold text-emerald-800" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">− Total Expenses</span>
                <CediAmount amount={effectiveExpenses} className="font-semibold text-red-700" />
              </div>
              <div className="flex justify-between gap-3 border-t border-white/70 pt-2">
                <span className="font-semibold text-slate-700">= Net Accountability Increase</span>
                <CediAmount
                  amount={result.netIncrease}
                  showSign
                  className={`font-bold ${result.netIncrease < 0 ? "text-red-700" : "text-emerald-800"}`}
                />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Opening Total + Net Increase</span>
                <span className="text-xs text-slate-500">Expected Closing Total (if all increase is retained)</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="font-semibold text-slate-700">Expected Closing Total</span>
                <CediAmount amount={result.expectedClosing} className="font-bold" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="font-semibold text-slate-700">Actual Closing Total</span>
                <CediAmount amount={result.actualClosing} className="font-bold" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Increase retained at closing</span>
                <CediAmount amount={result.profitRetained} className="font-semibold text-emerald-800" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Increase withdrawn / not retained</span>
                <CediAmount amount={result.profitNotRetained} className="font-semibold text-slate-700" />
              </div>
              <div className="flex justify-between gap-3">
                <span className="font-semibold text-slate-700">Accountability Difference</span>
                <CediAmount
                  amount={result.difference}
                  showSign
                  className={`font-bold ${statusClass}`}
                />
              </div>
              <p className="text-xs text-slate-500">
                A shortage is reported only when counted money is below the opening capital
                floor of <CediAmount amount={result.capitalFloor} />. Withdrawn increase
                is never treated as a loss.
              </p>
            </div>

            <div className="mt-4">
              <label htmlFor="reconciliation-note" className="form-label">
                {isShortage
                  ? "Closing shortage explanation (required)"
                  : isPositive
                    ? "Closing difference explanation (recommended)"
                    : "Closing note (optional)"}
              </label>
              <textarea
                id="reconciliation-note"
                rows={3}
                maxLength={500}
                value={reconciliationNote}
                onChange={(event) => setReconciliationNote(event.target.value)}
                placeholder={
                  isShortage
                    ? "Explain what happened to the missing money. For example: unrecorded cash removal."
                    : isPositive
                      ? "Explain the extra money. For example: commission paid in cash was higher than the statement."
                      : "Anything the administrator should know about today's account."
                }
              />
              <p className="form-hint">
                Your actual closing balance is <CediAmount amount={result.actualClosing} /> against
                an opening capital of <CediAmount amount={result.openingTotal} />. This explains
                the <strong>closing totals</strong>: what happened to money missing at the close.
                It is not the opening balance explanation, which belongs in the Opening balances
                (start of day) card, and it cannot be used to satisfy that requirement. This
                explanation is saved with the reconciliation and shown to the administrator.
              </p>
            </div>
          </section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-4" aria-label="Live accountability summary">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[var(--shadow-card)]">
            <div className="border-b border-slate-100 px-4 py-3">
              <h2 className="text-sm font-bold text-slate-900">Live accountability</h2>
              <p className="text-xs text-slate-500">Updates as you type.</p>
            </div>
            <div className="space-y-2.5 p-4 text-sm">
              <SummaryRow label="Opening total" amount={result.openingTotal} />
              <SummaryRow label="Debts collected" amount={effectiveDebts} tone="positive" />
              <SummaryRow label="Commission" amount={effectiveCommission} tone="positive" />
              <SummaryRow label="Expenses" amount={-effectiveExpenses} tone="negative" />
              <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-2">
                <span className="text-xs font-medium text-amber-900">
                  Airtime Sold
                  <span className="block text-[11px] font-normal text-amber-800">
                    Operational transfer only
                  </span>
                </span>
                <span className="tnum text-sm font-semibold text-amber-950">
                  <CediAmount amount={effectiveAirtime} />
                </span>
              </div>
              {!isLedger && (
              <details className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
                <summary className="cursor-pointer text-xs font-semibold text-slate-700">
                  View expense breakdown ({expenses.length})
                </summary>
                <div className="mt-2 space-y-1.5 border-t border-slate-200 pt-2 text-xs">
                  {expenses.length === 0 ? (
                    <p className="text-slate-500">No expenses recorded.</p>
                  ) : (
                    expenses.map((expense, index) => (
                      <div key={index} className="flex justify-between gap-3">
                        <span className="text-slate-600">
                          {expense.description.trim() || `Expense ${index + 1}`}
                        </span>
                        <span className="font-semibold tnum text-slate-800">
                          <CediAmount amount={Number(expense.amount) || 0} />
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </details>
              )}
              <div className="border-t border-slate-100 pt-2.5">
                <SummaryRow
                  label="Net accountability increase"
                  amount={result.netIncrease}
                  tone={result.netIncrease < 0 ? "negative" : "positive"}
                  strong
                />
              </div>
              <div className="border-t border-slate-100 pt-2.5">
                <SummaryRow label="Expected closing" amount={result.expectedClosing} strong />
              </div>
              <SummaryRow label="Actual closing" amount={result.actualClosing} strong />
              <SummaryRow label="Increase retained" amount={result.profitRetained} tone="positive" />
              <SummaryRow label="Increase withdrawn / not retained" amount={result.profitNotRetained} />
              <div className={`mt-2 rounded-xl border p-3 ${statusBg}`}>
                <p className="text-xs font-medium text-slate-500">Accountability difference</p>
                <p className={`mt-1 text-xl font-bold tnum ${statusClass}`}>
                  <CediAmount amount={result.difference} showSign />
                </p>
                <p className={`mt-1 text-xs font-semibold ${statusClass}`}>
                  {isBalanced ? "BALANCED" : isPositive ? "POSITIVE SURPLUS" : "SHORTAGE — INVESTIGATION REQUIRED"}
                </p>
              </div>
            </div>
            <div className="border-t border-slate-100 p-4">
              <div className="mb-3 grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-emerald-50 p-2.5">
                  <p className="text-[11px] font-medium text-emerald-800">Physical cash</p>
                  <p className="mt-0.5 text-sm font-bold tnum text-emerald-950">
                    <CediAmount amount={closingCash} />
                  </p>
                </div>
                <div className="rounded-lg bg-teal-50 p-2.5">
                  <p className="text-[11px] font-medium text-teal-800">E-cash</p>
                  <p className="mt-0.5 text-sm font-bold tnum text-teal-950">
                    <CediAmount amount={closingMomoFloat} />
                  </p>
                </div>
              </div>
              <button
                onClick={handleSave}
                className="btn btn-secondary w-full"
                disabled={saving || submitting}
                aria-busy={saving}
              >
                <Save size={15} aria-hidden />
                {saving ? "Saving…" : "Save as Draft"}
              </button>
              <button
                onClick={() => setConfirmOpen(true)}
                className="btn btn-primary mt-2 w-full"
                disabled={submitting}
              >
                <Send size={15} aria-hidden />
                Review and submit
              </button>
              {openingExplanationMissing && (
                <p className="mt-2 text-xs text-amber-800" role="status">
                  You can save this draft now. To submit, add the opening balance difference
                  explanation in Opening balances (start of day).
                </p>
              )}
            </div>
          </div>
          <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-slate-800">
              How the day is calculated
              <ChevronDown size={16} aria-hidden />
            </summary>
            <div className="mt-3 space-y-2 text-xs text-slate-600">
              <p>
                Net accountability increase = commission + debts collected − expenses.
                Expected closing = opening total + net accountability increase.
              </p>
              <p>
                Actual closing = closing physical cash + closing E-cash. A shortage is
                reported only when the actual closing is below the opening capital floor.
                Increase withdrawn or not retained is shown separately and is never a loss.
              </p>
              <p>
                Customer deposits, withdrawals and airtime move money between cash and
                E-cash. They do not change the combined total. Airtime Sold is recorded
                above for information only and never enters the expected closing
                formula.
              </p>
            </div>
          </details>
        </aside>
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => {
          if (!submitting) setConfirmOpen(false);
        }}
        title="Submit today's account?"
        description="The account becomes read-only after submission. Check the figures before you continue."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmOpen(false)}
              className="btn btn-secondary"
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleSubmit()}
              className="btn btn-primary"
              disabled={submitting || (explanationRequired && !reconciliationNote.trim())}
              aria-busy={submitting}
            >
              {submitting ? "Submitting…" : "Submit account"}
            </button>
          </>
        }
      >
        <dl className="space-y-2 rounded-xl bg-slate-50 p-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Opening physical cash</dt>
            <dd className="font-semibold tnum"><CediAmount amount={openingCash} /></dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Opening E-cash</dt>
            <dd className="font-semibold tnum"><CediAmount amount={openingMomoFloat} /></dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Cash In / Cash Out / Airtime</dt>
            <dd className="font-semibold tnum">
              <CediAmount amount={effectiveCashIn} /> / <CediAmount amount={effectiveCashOut} /> / <CediAmount amount={effectiveAirtime} />
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Transaction commission + Additional</dt>
            <dd className="font-semibold tnum">
              <CediAmount amount={transactionCommission} /> + <CediAmount amount={isLedger ? commission : effectiveCommission} /> = <CediAmount amount={effectiveCommission} />
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Net accountability increase</dt>
            <dd className="font-semibold tnum"><CediAmount amount={result.netIncrease} showSign /></dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Closing physical cash</dt>
            <dd className="font-semibold tnum"><CediAmount amount={closingCash} /></dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Closing E-cash</dt>
            <dd className="font-semibold tnum"><CediAmount amount={closingMomoFloat} /></dd>
          </div>
          <div className="flex justify-between gap-3 border-t border-slate-200 pt-2">
            <dt className="text-slate-500">Expected closing</dt>
            <dd className="font-semibold tnum"><CediAmount amount={result.expectedClosing} /></dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Actual closing</dt>
            <dd className="font-semibold tnum"><CediAmount amount={result.actualClosing} /></dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Increase retained</dt>
            <dd className="font-semibold tnum"><CediAmount amount={result.profitRetained} /></dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Increase withdrawn / not retained</dt>
            <dd className="font-semibold tnum"><CediAmount amount={result.profitNotRetained} /></dd>
          </div>
          <div className="flex justify-between gap-3 border-t border-slate-200 pt-2">
            <dt className="font-medium text-slate-700">Accountability difference</dt>
            <dd className={`font-bold tnum ${statusClass}`}><CediAmount amount={result.difference} showSign /></dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Status</dt>
            <dd className={`font-semibold ${statusClass}`}>
              {isBalanced ? "BALANCED" : isPositive ? "POSITIVE SURPLUS" : "SHORTAGE — INVESTIGATION REQUIRED"}
            </dd>
          </div>
        </dl>
        {openingExplanationMissing && (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
            Your opening balance differs from the previous close. Add an explanation of at least
            {` ${OPENING_EXPLANATION_MIN_LENGTH} `}characters in the Opening balances section.
          </p>
        )}
        {isShortage && !reconciliationNote.trim() && (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
            Explain the shortage in the reconciliation section before submitting.
          </p>
        )}
        {isShortage && (
          <p className="mt-3 text-xs text-slate-500">
            The counted cash and E-cash stay exactly as entered. Only an administrator can correct a submitted figure.
          </p>
        )}
      </Modal>

      <ReauthDialog
        open={actorProofOpen}
        onClose={() => setActorProofOpen(false)}
        onConfirmed={async (token) => {
          setActorProofOpen(false);
          await handleSubmit(token);
        }}
        title="Confirm your identity"
        description="This business requires your own password before a daily close is submitted from a shared device."
        actionLabel="Submit account"
        module="momo"
        purpose="finance.daily_close.submit"
        targetType="dailyAccount"
        targetId={typeof params.id === "string" ? params.id : undefined}
        context={{}}
      />

      <Modal
        open={submitted}
        onClose={() => {}}
        title="Account submitted"
        description="The reconciliation is saved. Returning to your dashboard."
        size="sm"
      >
        <div className="flex justify-center py-2">
          <SuccessTick size={56} label="Account submitted successfully" />
        </div>
      </Modal>
    </div>
  );
}

function EodTotalRow({
  id,
  label,
  recorded,
  additional,
  combined,
  onAdditionalChange,
  tone,
  hint,
}: {
  id: string;
  label: string;
  recorded: number;
  additional: number;
  combined: number;
  onAdditionalChange: (value: number) => void;
  tone: "emerald" | "sky" | "amber";
  hint?: string;
}) {
  const toneClass =
    tone === "emerald"
      ? "border-emerald-200 bg-white"
      : tone === "sky"
        ? "border-sky-200 bg-white"
        : "border-amber-200 bg-white";
  return (
    <div className={`rounded-xl border p-3 ${toneClass}`}>
      <p className="text-sm font-bold text-slate-900">{label}</p>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1.2fr_1fr] sm:items-end">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Recorded in app
          </p>
          <p className="tnum mt-1 text-base font-bold text-slate-900">
            <CediAmount amount={recorded} />
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">From Quick Transactions</p>
        </div>
        <label htmlFor={id} className="block">
          <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
            Additional handled (not entered individually)
          </span>
          <span className="mt-1 flex min-h-[44px] items-center rounded-lg border border-slate-300 bg-white px-2.5 focus-within:border-brand-600">
            <span className="text-sm font-semibold text-slate-500" aria-hidden>
              GH₵
            </span>
            <input
              id={id}
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              autoComplete="off"
              placeholder="0.00"
              aria-label={`${label} additional handled not entered individually`}
              value={additional || ""}
              onChange={(event) => onAdditionalChange(Number.parseFloat(event.target.value) || 0)}
              className="amount-input w-full !border-0 !bg-transparent !px-2 !py-2 !text-base !font-semibold !shadow-none focus:!ring-0"
            />
          </span>
        </label>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
            Combined daily total
          </p>
          <p className="tnum mt-1 text-base font-bold text-emerald-900">
            <CediAmount amount={combined} />
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">Recorded + additional</p>
        </div>
      </div>
      {hint && <p className="mt-1.5 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

function MoneyField({
  id,
  label,
  value,
  onChange,
  hint,
  tone = "indigo",
  nested = false,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  hint: string;
  tone?: "indigo" | "emerald";
  nested?: boolean;
}) {
  const toneClasses =
    tone === "indigo"
      ? "border-indigo-200 bg-indigo-50/40 focus-within:border-indigo-400 focus-within:bg-white"
      : "border-emerald-200 bg-emerald-50/40 focus-within:border-emerald-400 focus-within:bg-white";
  return (
    <label
      htmlFor={id}
      className={`block rounded-xl border p-3 ${nested ? "border-transparent bg-transparent p-0 focus-within:bg-transparent" : toneClasses}`}
    >
      <span className="text-sm font-semibold text-slate-800">{label}</span>
      <span className="mt-1 flex items-center rounded-lg border border-slate-200 bg-white px-2.5 focus-within:border-brand-500">
        <span className="text-sm font-semibold text-slate-500" aria-hidden>
          GH₵
        </span>
        <input
          id={id}
          type="number" autoComplete="off"
          inputMode="decimal"
          step="0.01"
          min="0"
          value={value || ""}
          onChange={(event) => onChange(Number.parseFloat(event.target.value) || 0)}
          placeholder="0.00"
          className="!border-0 !bg-transparent !px-2 !py-2 !shadow-none"
        />
      </span>
      <span className="mt-1.5 block text-xs leading-relaxed text-slate-500">{hint}</span>
    </label>
  );
}

function SummaryRow({
  label,
  amount,
  tone,
  strong,
}: {
  label: string;
  amount: number;
  tone?: "positive" | "negative";
  strong?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className={strong ? "font-semibold text-slate-800" : "text-slate-500"}>{label}</span>
      <span
        className={`tnum ${
          strong ? "font-bold text-slate-900" : "font-medium text-slate-700"
        } ${tone === "positive" ? "text-emerald-700" : tone === "negative" ? "text-red-700" : ""}`}
      >
        <CediAmount amount={amount} showSign={tone != null} />
      </span>
    </div>
  );
}

function SummaryTile({
  label,
  amount,
  icon,
}: {
  label: string;
  amount: number;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-center gap-2 text-slate-500">
        <span className="[&>svg]:h-4 [&>svg]:w-4" aria-hidden>
          {icon}
        </span>
        <p className="text-xs font-medium">{label}</p>
      </div>
      <p className="mt-1.5 text-xl font-bold tnum text-slate-900">
        <CediAmount amount={amount} />
      </p>
    </div>
  );
}

/**
 * A server action that never settles must not pin the UI in a saving state.
 * The caller shows a retryable error instead of waiting indefinitely.
 */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("The save took too long. Please try again."));
    }, ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
