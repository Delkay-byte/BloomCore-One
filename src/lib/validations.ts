import { z } from "zod";
import { expenseLinesSchema, hasCurrencyPrecision } from "@/lib/expense-lines";
import { validatePasswordPolicy } from "@/lib/security/password-policy";

/** Authoritative password policy, shared by every form schema. */
export const strongPasswordSchema = z.string().superRefine((value, ctx) => {
  const error = validatePasswordPolicy(value);
  if (error) ctx.addIssue({ code: "custom", message: error });
});

export const loginSchema = z.object({
  email: z.string().min(1, "Email is required").email("Please enter a valid email"),
  password: z.string().min(1, "Password is required"),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: strongPasswordSchema,
    confirmPassword: z.string().min(1, "Please confirm your password"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

export const locationSchema = z.object({
  name: z.string().min(2, "Location name must be at least 2 characters").max(100),
  code: z
    .string()
    .min(2, "Location code must be at least 2 characters")
    .max(20)
    .regex(/^[A-Z0-9_-]+$/i, "Code must contain only letters, numbers, hyphens, or underscores"),
  description: z.string().max(500).optional(),
  address: z.string().max(500).optional(),
  contactPhone: z.string().max(20).optional(),
  status: z.enum(["active", "inactive"]).default("active"),
});

/**
 * Location details without a code.
 *
 * The code is generated on the server and is not part of any client payload.
 * A request that posts a `code` field is not rejected — it is ignored — so an
 * old cached form cannot fail, and no client can choose or overwrite a code.
 */
export const locationDetailsSchema = z.object({
  name: z.string().min(2, "Location name must be at least 2 characters").max(100),
  description: z.string().max(500).optional(),
  address: z.string().max(500).optional(),
  contactPhone: z.string().max(20).optional(),
  status: z.enum(["active", "inactive"]).default("active"),
});

export const createWorkerSchema = z.object({
  fullName: z.string().min(2, "Full name must be at least 2 characters").max(100),
  email: z.string().email("Please enter a valid email"),
  phone: z.string().max(20).optional(),
  password: strongPasswordSchema,
  locationId: z.string().min(1, "Please select a location"),
  status: z.enum(["active", "inactive"]).default("active"),
});

export const editWorkerSchema = z.object({
  fullName: z.string().min(2, "Full name must be at least 2 characters").max(100),
  email: z.string().email("Please enter a valid email"),
  phone: z.string().max(20).optional(),
  locationId: z.string().min(1, "Please select a location"),
  status: z.enum(["active", "inactive"]),
});

export const createStaffSchema = z.object({
  fullName: z.string().min(2, "Full name must be at least 2 characters").max(100),
  email: z.string().email("Please enter a valid email"),
  phone: z.string().max(20).optional(),
  password: strongPasswordSchema,
  role: z.enum(["worker", "collector"]),
  status: z.enum(["active", "inactive"]).default("active"),
});

export const expenseSchema = z.object({
  description: z.string().min(1, "Description is required").max(200),
  amount: z.number().min(0.01, "Amount must be greater than 0").max(999999.99),
});

const positiveDecimal = z.number().min(0, "Value cannot be negative").max(999999.99, "Value is too large");

export const dailyAccountSchema = z.object({
  businessDate: z.string().min(1, "Business date is required"),
  openingMomoFloat: positiveDecimal,
  openingCash: positiveDecimal,
  additionalCashReceived: positiveDecimal.optional(),
  additionalMomoFloat: positiveDecimal.optional(),
  totalCashIn: positiveDecimal,
  totalCashOut: positiveDecimal,
  // Operational transfer between physical cash and E-cash. It is recorded for
  // information and never enters the combined accountability formula.
  totalAirtimeSold: positiveDecimal
    .refine(
      hasCurrencyPrecision,
      "Airtime Sold must use no more than two decimal places."
    )
    .optional(),
  // Retired duplicate fields. Accepted only so historical correction payloads
  // stay parseable; they never enter the corrected formula.
  totalCashReceived: positiveDecimal.optional(),
  totalCashPaid: positiveDecimal.optional(),
  commission: positiveDecimal,
  debtsCollected: positiveDecimal.optional(),
  otherIncome: positiveDecimal.optional(),
  reconciliationNote: z.string().max(500).optional(),
  // Management float adjustment recorded before trading began. Amounts are
  // per pocket and are declarations, never silent rewrites of a previous close.
  openingCashAdded: positiveDecimal.optional(),
  openingFloatAdded: positiveDecimal.optional(),
  openingCashWithdrawn: positiveDecimal.optional(),
  openingFloatWithdrawn: positiveDecimal.optional(),
  openingAdjustmentReference: z.string().max(120).optional(),
  openingFloatAdjustmentNote: z.string().max(500).optional(),
  closingMomoFloat: positiveDecimal,
  closingCash: positiveDecimal,
  expenses: expenseLinesSchema.optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type LocationInput = z.infer<typeof locationSchema>;
export type CreateWorkerInput = z.infer<typeof createWorkerSchema>;
export type EditWorkerInput = z.infer<typeof editWorkerSchema>;
export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type DailyAccountInput = z.infer<typeof dailyAccountSchema>;
export type ExpenseInput = z.infer<typeof expenseSchema>;
