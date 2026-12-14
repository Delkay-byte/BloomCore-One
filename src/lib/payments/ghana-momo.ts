/**
 * Ghana mobile money helpers shared by the browser and the server.
 *
 * Dependency-free on purpose: the checkout form imports this module, so it
 * must never reach environment, crypto or database code. The server re-checks
 * and re-normalises every number it receives; the browser copy only gives the
 * customer fast feedback.
 */
import { normalizeGhanaPhone } from "@/lib/utils";

/** Paystack's Ghana mobile money provider codes. */
export type GhanaMomoNetwork = "mtn" | "vod" | "atl";

export const GHANA_MOMO_NETWORKS: ReadonlyArray<{
  code: GhanaMomoNetwork;
  label: string;
  hint: string;
}> = [
  { code: "mtn", label: "MTN MoMo", hint: "Approve the prompt on your MTN phone." },
  { code: "vod", label: "Telecel Cash", hint: "Approve the prompt on your Telecel phone." },
  {
    code: "atl",
    label: "AT Money (AirtelTigo)",
    hint: "Approve the prompt on your AT Money phone.",
  },
];

/** Mobile Money is the intended default; card is an explicit alternative. */
export const DEFAULT_GHANA_MOMO_NETWORK: GhanaMomoNetwork = "mtn";

export function isGhanaMomoNetwork(value: unknown): value is GhanaMomoNetwork {
  return value === "mtn" || value === "vod" || value === "atl";
}

export function momoNetworkLabel(code: string | null | undefined): string {
  const row = GHANA_MOMO_NETWORKS.find((network) => network.code === code);
  return row?.label ?? "Mobile money";
}

/**
 * Return the local Ghana number (`0XXXXXXXXX`) for a local or international
 * input, or null when the input cannot be a Ghana mobile number.
 */
export function momoLocalNumber(input: string): string | null {
  return normalizeGhanaPhone(String(input ?? "").trim()).find((value) => /^0\d{9}$/.test(value)) ?? null;
}

/** Customer-safe form of a wallet number: `05••••••87`. */
export function maskMomoNumber(input: string): string {
  const local = momoLocalNumber(input);
  if (!local) return "";
  return `${local.slice(0, 2)}${"•".repeat(local.length - 4)}${local.slice(-2)}`;
}
