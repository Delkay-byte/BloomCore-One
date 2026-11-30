"use client";

import { useState, useTransition } from "react";
import { publishDraftFinancialControlPolicy } from "@/lib/actions/financial-control.actions";

export function PublishDraftButton({
  policyId,
  version,
  isAuthor,
}: {
  policyId: string;
  version: number;
  isAuthor: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        disabled={pending || isAuthor}
        title={isAuthor ? "A different administrator must publish this draft" : undefined}
        onClick={() => {
          setError("");
          startTransition(async () => {
            const result = await publishDraftFinancialControlPolicy(policyId);
            if (!result.success) setError(result.error ?? "Could not publish the draft.");
          });
        }}
        className="rounded border border-slate-300 px-2 py-1 text-[11px] font-medium text-slate-700 disabled:opacity-50"
      >
        {pending ? "Publishing…" : `Publish v${version}`}
      </button>
      {error ? <span className="text-[11px] text-red-700">{error}</span> : null}
    </span>
  );
}