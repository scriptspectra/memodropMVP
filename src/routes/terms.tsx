import { createFileRoute } from "@tanstack/react-router";
import { SiteHeader } from "@/components/site/site-header";
import { SiteFooter } from "@/components/site/site-footer";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service & Product Delivery Policy — Memodrop" },
      { name: "description", content: "Read the Terms of Service and Product Delivery Policy for Memodrop.io, the AI-powered micro-learning platform." },
      { property: "og:title", content: "Terms of Service & Product Delivery Policy — Memodrop" },
      { property: "og:description", content: "Read the Terms of Service and Product Delivery Policy for Memodrop.io." },
    ],
  }),
  component: Terms,
});

function Terms() {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />

      {/* Decorative top accent */}
      <div className="h-1 w-full bg-gradient-primary" />

      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-12 sm:py-16 md:py-20">
        {/* Header */}
        <div className="mb-10 border-b border-border/60 pb-8">
          <h1 className="font-display text-3xl font-bold tracking-tight text-foreground sm:text-4xl md:text-5xl">
            Terms of Service and Product Delivery Policy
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
              1. Description of Service
            </h2>
            <p className="leading-relaxed text-foreground/80">
              Memodrop.io is a digital Software-as-a-Service (SaaS) platform that utilizes backend parsing tools and AI to convert user-submitted educational content (including YouTube links and PDF files) into micro-learning flashcards and adaptive interactive quizzes.
            </p>
          </section>

          {/* Section 2 */}
          <section className="mb-10">
            <h2 className="mb-3 font-display text-xl font-semibold text-foreground sm:text-2xl">
              2. Digital Delivery Policy
            </h2>
            <p className="mb-4 leading-relaxed text-foreground/80">
              Because Memodrop.io provides exclusively digital, cloud-based software services, there are no physical shipping requirements, shipping charges, or physical delivery lifecycles.
            </p>
            <ul className="space-y-4">
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Immediate Fulfillment
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Upon successful subscription purchase or account registration, premium capabilities are provisioned instantly to the user&apos;s digital profile.
                </span>
              </li>
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Content Delivery Timeframe
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  When a user submits a source document or link via the web dashboard or WhatsApp integration, processing occurs dynamically. The system timeout is capped at 5 minutes.
                </span>
              </li>
              <li className="rounded-xl border border-border/60 bg-muted/30 p-4 sm:p-5">
                <span className="mb-1 block font-semibold text-foreground">
                  Automated Delivery Schedules
                </span>
                <span className="text-sm leading-relaxed text-foreground/80">
                  Generated study flashcards and interactive multiple-choice quizzes are automatically pushed to the user&apos;s registered WhatsApp account. The delivery cadence depends entirely on the interval selected by the user during onboarding (ranging from every 15 minutes up to a maximum gap of once daily).
                </span>
              </li>
            </ul>
          </section>

          {/* Section 3 */}
          <section className="mb-6">
            <h2 className="mb-3 font-display text-xl font-semibold text-foreground sm:text-2xl">
              3. Account Restrictions & Fair Use
            </h2>
            <p className="leading-relaxed text-foreground/80">
              Users are responsible for ensuring that the content they submit does not violate international copyright or intellectual property laws. Memodrop.io reserves the right to suspend or lock accounts that exceed fair-use security boundaries, including automated rate-limit abuse or multiple failed security verifications.
            </p>
          </section>
        </article>

        {/* Bottom CTA / reassurance */}
        <div className="mt-12 rounded-2xl border border-border/60 bg-muted/30 p-6 text-center sm:p-8">
          <p className="text-sm text-muted-foreground">
            Questions about these terms?{" "}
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
