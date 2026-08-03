import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/site/site-header";
import { SiteFooter } from "@/components/site/site-footer";

export const Route = createFileRoute("/refund-policy")({
  head: () => ({
    meta: [
      { title: "Refund and Cancellation Policy — Memodrop" },
      { name: "description", content: "Read the Refund and Cancellation Policy for Memodrop.io. Learn how to cancel subscriptions and request refunds." },
      { property: "og:title", content: "Refund and Cancellation Policy — Memodrop" },
      { property: "og:description", content: "Read the Refund and Cancellation Policy for Memodrop.io." },
      { property: "og:url", content: "https://memodrop.io/refund-policy" },
    ],
    links: [{ rel: "canonical", href: "https://memodrop.io/refund-policy" }],
  }),
  component: RefundPolicy,
});

function RefundPolicy() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />

      {/* Decorative top accent */}
      <div className="h-1 w-full bg-gradient-primary" />

      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-12 sm:py-16 md:py-20">
        {/* Header */}
        <div className="mb-10 border-b border-border/60 pb-8">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground sm:text-4xl md:text-5xl">
            Refund and Cancellation Policy
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            Last Updated: June 2026
          </p>
        </div>

        {/* Content */}
        <article className="prose prose-neutral max-w-none text-foreground/90">
          {/* Section 1 */}
          <section className="mb-10">
            <h2 className="mb-3 font-display text-xl font-semibold text-foreground sm:text-2xl">
              1. Subscription Cancellation
            </h2>
            <p className="mb-4 leading-relaxed text-foreground/80">
              Users can cancel their recurring monthly or annual subscription tier at any time directly through the &ldquo;Account &amp; Subscription&rdquo; section of their User Dashboard.
            </p>
            <ul className="space-y-4">
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Timing of Cancellation
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Cancellations take effect at the end of the current paid billing cycle.
                </span>
              </li>
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Access Retention
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Upon cancelling, the user will maintain full access to all premium features, higher upload quotas, and active learning queues until the current billing period officially expires. No further renewal charges will be issued.
                </span>
              </li>
            </ul>
          </section>

          {/* Section 2 */}
          <section className="mb-6">
            <h2 className="mb-3 font-display text-xl font-semibold text-foreground sm:text-2xl">
              2. Refund Policy
            </h2>
            <p className="mb-4 leading-relaxed text-foreground/80">
              Because Memodrop.io provides a robust, fully functional free tier allowing users to thoroughly test processing limitations and WhatsApp delivery mechanics prior to upgrading, we generally operate under a strict no-refund policy for partially used billing periods.
            </p>
            <ul className="space-y-4">
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Review on Case-by-Case Basis
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  If an exceptional service disruption occurs, or a technical fault prevents automated content delivery, users may contact customer support within 7 days of the transaction. Refund claims under these circumstances will be evaluated on a case-by-case basis.
                </span>
              </li>
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Prorated Upgrades
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Standard tier upgrades take immediate effect, and any proration or adjustment is calculated automatically by our Merchant of Record payment gateway.
                </span>
              </li>
            </ul>
          </section>
        </article>

        {/* Bottom CTA */}
        <div className="mt-12 rounded-2xl border border-border/60 bg-muted/30 p-6 text-center sm:p-8">
          <p className="text-sm text-muted-foreground">
            Need help with a cancellation or refund?{" "}
            <a
              href="https://wa.me/"
              target="_blank"
              rel="noreferrer"
              className="font-medium text-primary underline underline-offset-4 hover:text-primary-glow"
            >
              Contact us on WhatsApp
            </a>
            .
          </p>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
