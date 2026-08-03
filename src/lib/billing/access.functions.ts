import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { evaluatePremiumAccess } from "./access";

/**
 * Returns whether the signed-in user currently has premium access, honoring
 * the 48-hour past-due grace window. Use this from server-side gates.
 */
export const checkPremiumAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;
    const { data } = await supabase
      .from("subscriptions")
      .select("billing_status, payment_failed_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return evaluatePremiumAccess(data ?? null);
  });
