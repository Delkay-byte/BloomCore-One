"use client";

import { CreditCard, Smartphone } from "lucide-react";
import {
  HOSTED_CHECKOUT_CHANNEL_LABELS,
  PRIMARY_HOSTED_CHECKOUT_CHANNELS,
  type HostedCheckoutChannel,
} from "@/lib/payments/checkout-url";

const ICONS: Record<(typeof PRIMARY_HOSTED_CHECKOUT_CHANNELS)[number], typeof Smartphone> = {
  mobile_money: Smartphone,
  card: CreditCard,
};

const DESCRIPTIONS: Record<(typeof PRIMARY_HOSTED_CHECKOUT_CHANNELS)[number], string> = {
  mobile_money: "Pay using your mobile wallet.",
  card: "Pay securely with your bank card.",
};

/**
 * Top-level payment-method choice before Paystack opens.
 *
 * Only Mobile Money and Card are offered. The mobile money network (MTN,
 * Telecel or AT Money) is chosen inside the Mobile Money form, never here, so
 * the two payment methods never look like five competing choices.
 *
 * The selection only changes which single channel MaaCash sends. It never
 * collects a PIN, OTP, wallet number or card detail and never creates a payment
 * by itself.
 */
export default function PaymentMethodSelector({
  channels,
  value,
  onChange,
  disabled = false,
  lockedReason = null,
}: {
  channels: HostedCheckoutChannel[];
  value: HostedCheckoutChannel;
  onChange: (channel: HostedCheckoutChannel) => void;
  disabled?: boolean;
  lockedReason?: string | null;
}) {
  const offered = PRIMARY_HOSTED_CHECKOUT_CHANNELS.filter((channel) =>
    channels.includes(channel)
  );

  return (
    <fieldset className="mt-3" disabled={disabled}>
      <legend className="text-sm font-medium text-slate-900">Choose how to pay</legend>
      <p className="mt-0.5 text-xs text-slate-600">
        Pay with your mobile wallet or a bank card. Paystack handles the secure authorisation.
      </p>
      <div className="mt-2 grid gap-2 lg:grid-cols-2">
        {offered.map((channel) => {
          const Icon = ICONS[channel];
          const checked = value === channel;
          return (
            <label
              key={channel}
              className={`flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm transition ${
                checked
                  ? "border-brand-500 bg-brand-50/60 text-brand-900"
                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
              } ${disabled ? "cursor-not-allowed opacity-70" : ""}`}
            >
              <input
                type="radio"
                name="checkout-payment-method"
                value={channel}
                checked={checked}
                onChange={() => onChange(channel)}
                className="mt-0.5"
              />
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 font-medium">
                  <Icon size={14} aria-hidden /> {HOSTED_CHECKOUT_CHANNEL_LABELS[channel]}
                </span>
                <span className="mt-0.5 block text-xs text-slate-600">
                  {DESCRIPTIONS[channel]}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {lockedReason && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status">
          {lockedReason}
        </p>
      )}
    </fieldset>
  );
}