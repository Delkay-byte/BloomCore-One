import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PaymentMethodSelector from "@/components/billing/PaymentMethodSelector";
import MobileMoneyForm from "@/components/billing/MobileMoneyForm";
import {
  PRIMARY_HOSTED_CHECKOUT_CHANNELS,
  isPrimaryHostedCheckoutChannel,
} from "@/lib/payments/checkout-url";

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe("checkout payment-method presentation", () => {
  it("offers only Mobile Money and Card at the top level", () => {
    const html = renderToStaticMarkup(
      createElement(PaymentMethodSelector, {
        channels: ["mobile_money", "card", "bank_transfer"],
        value: "mobile_money",
        onChange: () => undefined,
      })
    );

    expect(html).toContain("Choose how to pay");
    expect(html).toContain("Mobile Money");
    expect(html).toContain("Card");
    expect(html).toContain("Pay using your mobile wallet.");
    expect(html).toContain("Pay securely with your bank card.");
    expect(html).not.toContain("Bank Transfer");
    expect(occurrences(html, 'name="checkout-payment-method"')).toBe(2);
    // Side by side once the content column is wide enough; stacked on tablets.
    expect(html).toContain("lg:grid-cols-2");
  });

  it("keeps Bank Transfer out of the top level even when the backend enables it", () => {
    for (const channels of [
      ["mobile_money", "card"],
      ["mobile_money", "card", "bank_transfer"],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(PaymentMethodSelector, {
          channels: [...channels],
          value: "card",
          onChange: () => undefined,
        })
      );
      expect(occurrences(html, 'name="checkout-payment-method"')).toBe(2);
      expect(html).not.toContain("bank_transfer");
    }
  });

  it("exposes exactly mobile money and card as primary channels", () => {
    expect([...PRIMARY_HOSTED_CHECKOUT_CHANNELS]).toEqual(["mobile_money", "card"]);
    expect(isPrimaryHostedCheckoutChannel("mobile_money")).toBe(true);
    expect(isPrimaryHostedCheckoutChannel("card")).toBe(true);
    expect(isPrimaryHostedCheckoutChannel("bank_transfer")).toBe(false);
    expect(isPrimaryHostedCheckoutChannel(null)).toBe(false);
  });
});

describe("mobile money provider selection", () => {
  it("keeps the three providers inside the Mobile Money form as a compact selector", () => {
    const html = renderToStaticMarkup(
      createElement(MobileMoneyForm, {
        planName: "Starter",
        amountLabel: "GH₵99.00",
        onConfirm: () => undefined,
      })
    );

    expect(html).toContain("<select");
    expect(html).toContain('value="mtn"');
    expect(html).toContain('value="vod"');
    expect(html).toContain('value="atl"');
    expect(html).toContain("MTN MoMo");
    expect(html).toContain("Telecel Cash");
    expect(html).toContain("AT Money (AirtelTigo)");
    // The providers are no longer rendered as full method cards with radios.
    expect(occurrences(html, 'name="momo-network"')).toBe(0);
    expect(html).toContain("MaaCash never guesses it from the number");
  });

  it("does not preselect a network for a new payment", () => {
    const html = renderToStaticMarkup(
      createElement(MobileMoneyForm, {
        planName: "Starter",
        amountLabel: "GH₵99.00",
        onConfirm: () => undefined,
      })
    );
    expect(/value=""[^>]*selected/.test(html)).toBe(true);
    expect(/value="mtn"[^>]*selected/.test(html)).toBe(false);
  });

  it("preselects only the network already recorded on a resumed attempt", () => {
    const html = renderToStaticMarkup(
      createElement(MobileMoneyForm, {
        planName: "Starter",
        amountLabel: "GH₵99.00",
        initialNetwork: "vod",
        onConfirm: () => undefined,
      })
    );
    expect(/value="vod"[^>]*selected/.test(html)).toBe(true);
  });

  it("never renders a PIN, OTP or card field inside the Mobile Money form", () => {
    const html = renderToStaticMarkup(
      createElement(MobileMoneyForm, {
        planName: "Starter",
        amountLabel: "GH₵99.00",
        onConfirm: () => undefined,
      })
    ).toLowerCase();
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('name="otp"');
    expect(html).not.toContain('name="pin"');
  });
});