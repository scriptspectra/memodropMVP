import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/site/site-header";
import { SiteFooter } from "@/components/site/site-footer";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — Memodrop" },
      { name: "description", content: "Memodrop's Privacy Policy. Learn how we collect, retain, and protect your data." },
      { property: "og:title", content: "Privacy Policy — Memodrop" },
      { property: "og:description", content: "Memodrop's Privacy Policy. Learn how we collect, retain, and protect your data." },
      { property: "og:url", content: "https://memodrop.io/privacy" },
    ],
    links: [
      { rel: "canonical", href: "https://memodrop.io/privacy" },
    ],
  }),
  component: Privacy,
});

function Privacy() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />

      {/* Decorative top accent */}
      <div className="h-1 w-full bg-gradient-primary" />

      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-12 sm:py-16 md:py-20">
        {/* Header */}
        <div className="mb-10 border-b border-border/60 pb-8">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground sm:text-4xl md:text-5xl">
            Privacy Policy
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
              1. Information We Collect
            </h2>
            <p className="mb-4 leading-relaxed text-foreground/80">
              We collect minimal necessary information required to operate our micro-learning services:
            </p>
            <ul className="space-y-4">
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Authentication Data
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Phone numbers (collected via WhatsApp OTP verification), email addresses, or names provided during onboarding or Google OAuth authentication.
                </span>
              </li>
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Billing Data
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Transaction records and invoice details. Please note that no raw debit/credit card data ever touches or resides on Memodrop.io servers; all sensitive payment credentials are securely handled by our Merchant of Record gateway.
                </span>
              </li>
            </ul>
          </section>

          {/* Section 2 */}
          <section className="mb-10">
            <h2 className="mb-3 font-display text-xl font-semibold text-foreground sm:text-2xl">
              2. Strict Content Retention and Clearance Policy
            </h2>
            <p className="mb-4 leading-relaxed text-foreground/80">
              We respect your privacy and do not store your educational materials indefinitely.
            </p>
            <ul className="space-y-4">
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Immediate PDF Destruction
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Uploaded binary PDF files are processed instantly in ephemeral edge function memory to extract raw text and are permanently destroyed immediately after parsing. No local disk or permanent storage writes occur.
                </span>
              </li>
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  30-Day Automated Clearance
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Processed markdown files and video transcripts held in our database for re-processing or debugging are automatically set to NULL and completely purged by a daily automated cron job exactly 30 days after creation.
                </span>
              </li>
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Permanent Retention
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Generated flashcards and quizzes are considered derived study materials and are kept permanently in your profile history for your ongoing learning use unless you request account deletion.
                </span>
              </li>
            </ul>
          </section>

          {/* Section 3 */}
          <section className="mb-6">
            <h2 className="mb-3 font-display text-xl font-semibold text-foreground sm:text-2xl">
              3. Third-Party Data Sharing
            </h2>
            <p className="leading-relaxed text-foreground/80">
              Your contact information is shared exclusively with our automated delivery infrastructure networks (such as WhatsApp delivery routing engines) strictly to facilitate sending your daily quiz metrics. We never sell or distribute your data to outside marketing firms.
            </p>
          </section>
        </article>

        {/* Bottom CTA */}
        <div className="mt-12 rounded-2xl border border-border/60 bg-muted/30 p-6 text-center sm:p-8">
          <p className="text-sm text-muted-foreground">
            Questions about your privacy?{" "}
            <a
              href="/contact"
              className="font-medium text-primary underline underline-offset-4 hover:text-primary-glow"
            >
              Contact us
            </a>
            .
          </p>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
