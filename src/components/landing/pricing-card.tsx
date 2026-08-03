import { Check } from "lucide-react";
import { motion } from "framer-motion";
import { CTAButton } from "./cta-button";
import { cn } from "@/lib/utils";

export type PricingPlan = {
  id: string;
  name: string;
  tagline: string;
  price: string;
  interval?: string;
  features: string[];
  cta: string;
  featured?: boolean;
};

export function PricingCard({ plan, index = 0 }: { plan: PricingPlan; index?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.5, delay: index * 0.08, ease: "easeOut" }}
      className={cn(
        "relative flex flex-col rounded-3xl border bg-white p-8 transition-all duration-300",
        plan.featured
          ? "border-primary/50 shadow-[0_30px_80px_-40px_rgba(217,119,54,0.55)] md:-translate-y-3 md:scale-[1.02]"
          : "border-foreground/8 hover:-translate-y-1 hover:shadow-[0_20px_50px_-30px_rgba(26,18,8,0.2)]",
      )}
    >
      {plan.featured && (
        <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-white shadow-[0_6px_18px_-6px_rgba(217,119,54,0.6)]">
          Most popular
        </span>
      )}
      <div>
        <h3 className="font-display text-xl font-semibold text-foreground">{plan.name}</h3>
        <p className="mt-1 text-sm text-foreground/55">{plan.tagline}</p>
      </div>
      <div className="mt-6 flex items-baseline gap-1.5">
        <span className="font-display text-5xl font-bold tracking-tight text-foreground">
          {plan.price}
        </span>
        {plan.interval && <span className="text-sm text-foreground/50">/ {plan.interval}</span>}
      </div>
      <ul className="mt-7 flex-1 space-y-3">
        {plan.features.map((f) => (
          <li key={f} className="flex items-start gap-2.5 text-sm text-foreground/75">
            <Check
              className={cn(
                "mt-0.5 h-4 w-4 shrink-0",
                plan.featured ? "text-primary" : "text-foreground/40",
              )}
            />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      <div className="mt-8">
        <CTAButton
          to="/auth"
          variant={plan.featured ? "primary" : "secondary"}
          className="w-full"
        >
          {plan.cta}
        </CTAButton>
      </div>
    </motion.div>
  );
}
