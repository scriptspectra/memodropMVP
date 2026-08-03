import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useLemonSqueezyCheckout } from "@/hooks/useLemonSqueezyCheckout";
import { getBillingSummary } from "@/lib/payments/billing.functions";
import { toast } from "sonner";

type Plan = {
  id: string;
  display_name: string;
  price_lkr: number;
  display_price_label: string | null;
  display_features: string[];
  highlight_plan: boolean;
  is_free: boolean;
  cta_text: string;
  lemon_squeezy_variant_id: string | null;
};

export function PricingGrid({ compact = false }: { compact?: boolean }) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [waVerified, setWaVerified] = useState(false);
  const [currentPlanId, setCurrentPlanId] = useState<string | null>(null);
  const { openCheckout, loading } = useLemonSqueezyCheckout();
  const fetchSummary = useServerFn(getBillingSummary);
  const [activeId, setActiveId] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    supabase
      .from("plans")
      .select(
        "id,display_name,price_lkr,display_price_label,display_features,highlight_plan,is_free,cta_text,lemon_squeezy_variant_id",
      )
      .eq("is_active", true)
      .order("sort_order")
      .then(({ data }) => setPlans((data as unknown as Plan[]) ?? []));
    supabase.auth.getUser().then(async ({ data }) => {
      setSignedIn(!!data.user);
      if (data.user) {
        const [{ data: prof }, summary] = await Promise.all([
          supabase.from("profiles").select("whatsapp_verified").eq("id", data.user.id).maybeSingle(),
          fetchSummary({}).catch(() => null),
        ]);
        setWaVerified(!!(prof as any)?.whatsapp_verified);
        setCurrentPlanId(summary?.plan?.id ?? null);
      }
    });
  }, [fetchSummary]);

  if (plans.length === 0) {
    return <p className="text-center text-sm text-muted-foreground">Pricing loading…</p>;
  }

  function handleCheckoutClick(p: Plan) {
    if (!signedIn) {
      toast.message("Sign in to subscribe");
      navigate({ to: "/auth" });
      return;
    }
    if (!waVerified) {
      toast.message("Verify your WhatsApp number to subscribe");
      navigate({ to: "/dashboard/onboarding" });
      return;
    }
    setActiveId(p.id);
    openCheckout(p.id);
  }

  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 ${compact ? "max-w-5xl mx-auto" : "w-full"}`}>
      {plans.map((p) => {
        const featured = p.highlight_plan;
        const isCurrent = signedIn && currentPlanId === p.id;
        const canBuy = !p.is_free && !!p.lemon_squeezy_variant_id && !isCurrent;
        const isLoading = loading && activeId === p.id;
        return (
          <div
            key={p.id}
            className={`relative rounded-2xl border bg-card p-7 shadow-elegant transition-transform hover:-translate-y-0.5 ${
              featured ? "border-brand-mid shadow-glow" : "border-border"
            } ${isCurrent ? "ring-1 ring-brand-mid" : ""}`}
          >
            {featured && (
              <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-gradient-brand px-3 py-1 text-xs font-semibold text-white">
                Most popular
              </span>
            )}
            <h3 className="font-display text-xl font-semibold">{p.display_name}</h3>
            <div className="mt-3 font-display text-4xl font-bold">
              {p.display_price_label ?? (
                p.is_free ? "Free" : <>LKR {Number(p.price_lkr).toLocaleString()}<span className="text-sm font-normal text-muted-foreground"> /mo</span></>
              )}
            </div>
            <ul className="mt-6 space-y-2.5 text-sm">
              {(p.display_features ?? []).map((f, i) => (
                <li key={i} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-mid" />
                  <span className="text-foreground/90">{f}</span>
                </li>
              ))}
            </ul>
            {isCurrent ? (
              <Button className="mt-7 w-full" variant="secondary" disabled>
                Your Current Plan
              </Button>
            ) : canBuy ? (
              <Button
                className={`mt-7 w-full ${featured ? "bg-gradient-brand text-white border-0 hover:opacity-90" : ""}`}
                variant={featured ? "default" : "outline"}
                disabled={isLoading}
                onClick={() => handleCheckoutClick(p)}
              >
                {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : p.cta_text}
              </Button>
            ) : (
              <Link to={signedIn ? "/dashboard/billing" : "/auth"} className="mt-7 block">
                <Button className={`w-full ${featured ? "bg-gradient-brand text-white border-0 hover:opacity-90" : ""}`} variant={featured ? "default" : "outline"}>
                  {p.is_free ? p.cta_text : signedIn ? "Manage in billing" : p.cta_text}
                </Button>
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
}
