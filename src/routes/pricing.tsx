import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/site/site-header";
import { SiteFooter } from "@/components/site/site-footer";
import { PricingGrid } from "@/components/site/pricing-grid";
import { FaqList } from "@/components/site/faq-list";

export const Route = createFileRoute("/pricing")({
  head: () => ({
    meta: [
      { title: "Pricing — Memodrop" },
      { name: "description", content: "Simple, transparent pricing for Memodrop. Free to start, upgrade when you're hooked." },
      { property: "og:title", content: "Memodrop pricing" },
      { property: "og:description", content: "Simple, transparent pricing for spaced-repetition learning on WhatsApp." },
    ],
  }),
  component: Pricing,
});

function Pricing() {
  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-6 py-20">
        <div className="text-center">
          <div className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Pricing</div>
          <h1 className="mx-auto mt-2 max-w-2xl font-display text-5xl font-bold tracking-tight">Built for every learner</h1>
          <p className="mx-auto mt-4 max-w-xl text-muted-foreground">Start free. Move up when you're learning more than your plan allows. Cancel anytime.</p>
        </div>
        <div className="mt-12"><PricingGrid /></div>
        <div className="mt-24">
          <h2 className="mb-8 text-center font-display text-2xl font-semibold">Common questions</h2>
          <FaqList />
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
