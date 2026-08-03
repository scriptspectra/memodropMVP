import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { startCheckout } from "@/lib/payments/billing.functions";
import { toast } from "sonner";

/**
 * Opens a Lemon Squeezy hosted checkout for the given plan.
 * The server function validates auth + WhatsApp verification, creates the
 * checkout session via the LS API, and returns the hosted URL.
 */
export function useLemonSqueezyCheckout() {
  const [loading, setLoading] = useState(false);
  const start = useServerFn(startCheckout);

  async function openCheckout(planId: string) {
    setLoading(true);
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const { checkoutUrl } = await start({ data: { planId, origin } });
      if (typeof window !== "undefined") window.location.href = checkoutUrl;
    } catch (e: any) {
      toast.error(e?.message ?? "Could not start checkout");
      setLoading(false);
    }
  }

  return { openCheckout, loading };
}
