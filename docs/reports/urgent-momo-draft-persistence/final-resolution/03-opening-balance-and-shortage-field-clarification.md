# 03 - Opening balance and shortage field clarification

## The two rules, as implemented

| | Opening balance difference | Closing shortage |
|---|---|---|
| Field id | `#opening-adjustment-reason` | `#reconciliation-note` |
| Column | `DailyAccount.openingAdjustmentReason` | `DailyAccount.reconciliationNote` |
| Card | Opening balances (start of day) | Closing totals |
| Trigger | today's opening differs from the previous close by GH₵1.00 or more | the day reconciles to a shortage |
| Enforced on | **submit** (before this change: save) | submit (unchanged) |
| Minimum length | 10 characters | non-empty |
| Max length | 500 | 500 |

They are separate columns read by separate checks. Nothing about this change makes one satisfy the other.

## Changes to the form

**Opening balances card**

- Label: "Opening balance difference explanation", with `(required to submit)` shown only when the difference is material.
- New comparison block: previous close (with date and status), today's opening (cash + E-cash), and the signed difference; the difference is highlighted when material.
- When the previous day is not `reviewed`, a line explains that its close is a reference only.
- Help text states it is the start-of-day explanation, that it is not the shortage explanation, and that it is required before submitting, never before saving.
- Inline amber message when outstanding: "Add at least 10 characters explaining the difference to submit. You can still save this day as a draft without it."
- `aria-required` and `aria-invalid` follow the rule; the label is bound with `htmlFor`.

**Closing totals card**

- Label: "Closing shortage explanation (required)" / "Closing difference explanation (recommended)" / "Closing note (optional)".
- Help text states it explains the closing totals and is not the opening balance explanation, which belongs in the Opening balances card.

**Actions**

- Field-level errors appear beside the relevant card; the review dialog repeats the exact outstanding item.
- The opening refusal focuses and scrolls to the opening field.
- The two messages never share wording, so a support call can identify which rule fired from the text alone.

## Agent instruction until this is deployed

> When MaaCash says your opening balance differs from the last recorded close, put the explanation in **Opening balance explanation**, in the **Opening balances (start of day)** card at the top of the form. Do not put it in "Shortage explanation (required)" under closing totals - that box explains a closing shortage and will not clear the opening-balance error. Enter at least 10 characters, then save. If you cannot explain it yet, save the draft anyway once this release is live; before the release the save is refused and your figures stay on the screen only.
