import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Zap, Brain, Youtube, FileText, Repeat2, MessageCircle, Play, Check, Users, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteHeader } from "@/components/site/site-header";
import { SiteFooter } from "@/components/site/site-footer";
import { PricingGrid } from "@/components/site/pricing-grid";
import { FAQItem } from "@/components/landing/faq-item";
import { WhatsappDemo } from "@/components/landing/whatsapp-demo";
import { AnimatedCounter } from "@/components/landing/animated-counter";
import { ForgettingCurveChart } from "@/components/landing/forgetting-curve-chart";
import { WhatsappCTAButton, WA_LINK } from "@/components/landing/whatsapp-cta-button";
import { Link2, Clock, MessageSquare } from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Memodrop, Learn anything on WhatsApp" },
      { name: "description", content: "Turn YouTube videos and PDFs into spaced-repetition flashcards delivered to your WhatsApp. Built on the science of how memory actually works." },
      { property: "og:title", content: "Memodrop, Learn anything on WhatsApp" },
      { property: "og:description", content: "Turn YouTube and PDFs into flashcards delivered on WhatsApp." },
    ],
  }),
  component: Landing,
});

function Landing() {
  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden bg-gradient-to-b from-cream/60 via-background to-background">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-32 mx-auto h-[560px] max-w-5xl bg-gradient-primary opacity-[0.07] blur-3xl" />
          <div className="mx-auto max-w-5xl px-5 py-16 text-center sm:px-6 sm:py-24 md:py-32">
            <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-[11px] font-semibold text-brand-gradient sm:px-4 sm:text-sm">
              Your WhatsApp. Now a learning machine.
            </div>
            <h1 className="mx-auto mt-6 max-w-4xl font-display text-4xl font-extrabold leading-[1.05] tracking-tight sm:mt-8 sm:text-6xl md:text-7xl lg:text-[72px]">
              Turn any YouTube video or PDF into{" "}
              <span className="text-brand-gradient">lessons that actually stick</span>
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:mt-8 sm:text-xl">
              Send anything to Memodrop on WhatsApp. We break it into bite sized flashcards and deliver them back on a schedule your brain actually respects.
            </p>

            <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <WhatsappCTAButton />
              <a href="#how">
                <Button size="lg" variant="outline" className="w-full gap-1.5 sm:w-auto">
                  <Play className="h-4 w-4" /> See how it works
                </Button>
              </a>
            </div>

            <ul className="mx-auto mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
              {["No app download", "Free plan included", "Setup in 30 seconds"].map((t) => (
                <li key={t} className="inline-flex items-center gap-1.5">
                  <Check className="h-4 w-4 text-[#FF4444]" /> {t}
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="border-t border-border/60 bg-background py-20 sm:py-28 scroll-mt-20">
          <div className="mx-auto grid max-w-6xl items-start gap-12 px-6 lg:grid-cols-2 lg:gap-16">
            <div>
              <h2 className="font-display text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl md:text-6xl">
                Set up in seconds.
                <br />
                Learn forever.
              </h2>
              <p className="mt-5 max-w-md text-base text-muted-foreground sm:text-lg">
                No new app. No new habit. Just send your content and we handle everything else.
              </p>

              <ul className="mt-10 space-y-7">
                {[
                  {
                    icon: Link2,
                    title: "Send your content on WhatsApp",
                    body: "Send the Memodrop WhatsApp number a YouTube link or PDF. That is the only step you do.",
                  },
                  {
                    icon: Brain,
                    title: "AI builds your flashcard deck",
                    body: "We extract the key concepts and generate flashcards and quizzes, ready in under 60 seconds.",
                  },
                  {
                    icon: Clock,
                    title: "Pick your delivery pace",
                    body: "Every 30 minutes, every few hours, or once a day. You choose what fits your schedule.",
                  },
                  {
                    icon: MessageSquare,
                    title: "Flashcards arrive. You just read them.",
                    body: "Cards and quizzes land in your WhatsApp automatically. No app, no login, no effort required.",
                  },
                ].map((s) => (
                  <li key={s.title} className="flex gap-4">
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-[#FF4444]">
                      <s.icon className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-lg font-bold text-foreground">{s.title}</h3>
                      <p className="mt-1 text-sm text-muted-foreground sm:text-base">{s.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:sticky lg:top-24">
              <WhatsappDemo />
            </div>
          </div>
        </section>


        {/* The science */}
        <section className="py-20">
          <div className="mx-auto max-w-6xl px-6">
            <div className="grid gap-10 md:grid-cols-2 md:gap-16 items-start">
              <div>
                <h2 className="font-display text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl md:text-6xl">
                  Your brain forgets<br />before you realise.
                </h2>
                <p className="mt-5 max-w-md text-base leading-relaxed text-muted-foreground sm:text-lg">
                  Without reinforcement, up to 70% of what you learn disappears within 24 hours. Memodrop sends each card at the exact moment your brain is about to forget it, that's when reviewing locks it in permanently.
                </p>
              </div>

              <div className="flex flex-col items-center md:items-end text-center md:text-right">
                <div className="flex items-baseline gap-1">
                  <span className="text-3xl font-display font-bold text-[#FF4444]/70">~</span>
                  <AnimatedCounter
                    target={70}
                    suffix="%"
                    className="font-display text-8xl font-extrabold text-brand-gradient sm:text-9xl"
                  />
                </div>
                <p className="mt-2 max-w-xs text-sm text-muted-foreground">
                  of new information forgotten within 24 hours without review
                </p>
              </div>
            </div>

            <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-2xl border border-border bg-card p-6 sm:p-8">
                <div className="font-display text-5xl font-extrabold text-brand-gradient sm:text-6xl">5–10x</div>
                <p className="mt-3 text-sm text-muted-foreground sm:text-base">
                  better long-term recall with spaced repetition
                </p>
              </div>

              <div className="rounded-2xl border border-border bg-card p-5 sm:p-6">
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-[3px] w-5 rounded-full border-b-2 border-dashed border-[#C94A4A]" />
                    Without review
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-[3px] w-5 rounded-full bg-gradient-brand" />
                    With Memodrop
                  </span>
                </div>
                <ForgettingCurveChart className="mt-2" />
              </div>

              <div className="rounded-2xl border border-border bg-card p-6 sm:p-8">
                <div className="font-display text-5xl font-extrabold text-brand-gradient sm:text-6xl">30s</div>
                <p className="mt-3 text-sm text-muted-foreground sm:text-base">
                  to read each flashcard on WhatsApp
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section className="border-t border-border/60 bg-muted/30 py-20">
          <div className="mx-auto max-w-6xl px-6">
            <SectionHeader eyebrow="Features" title="Everything handled. Nothing to manage." />
            <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {[
                { icon: MessageCircle, title: "Zero new app", body: "Everything happens inside WhatsApp. The app already on your phone that you open without thinking." },
                { icon: Youtube, title: "YouTube transcripts", body: "Paste any video. We grab the transcript and pull the most teachable concepts." },
                { icon: FileText, title: "PDFs that talk back", body: "Lecture notes, textbooks, research papers, all become flashcards." },
                { icon: Repeat2, title: "Adaptive spacing", body: "Intervals tune to your responses, so easy cards space out and tough ones come back." },
                { icon: Zap, title: "Polls & quizzes", body: "Mix recall, multiple-choice, and reflection, keeps your brain engaged." },
                { icon: Shield, title: "Safe & Private", body: "We process your files securely. Your private data is never sold, tracking is minimal and your study material stays strictly yours." },
              ].map((f) => (
                <div key={f.title} className="rounded-2xl border border-border bg-card p-6">
                  <f.icon className="h-5 w-5 text-[#FF4444]" />
                  <h3 className="mt-3 font-display text-lg font-semibold">{f.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{f.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="py-20">
          <div className="mx-auto max-w-6xl px-6">
            <SectionHeader eyebrow="Pricing" title="Build for every learner" subtitle="Start free. Upgrade when you are ready." />
            <div className="mt-12">
              <PricingGrid />
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="border-t border-border/60 bg-muted/30 py-20">
          <div className="mx-auto max-w-3xl px-6">
            <SectionHeader eyebrow="FAQ" title="Quick answers" />
            <div className="mt-10">
              <FAQItem
                question="Do I need to download anything?"
                answer="No. Memodrop works entirely inside WhatsApp. There is no app to install, no account to create beyond a quick signup, and no new habit to build. If you have WhatsApp, you have Memodrop."
              />
              <FAQItem
                question="What content can I send?"
                answer="YouTube links and PDFs are fully supported. Paste any YouTube URL or send lecture notes, a textbook chapter, or a research paper. Our AI extracts the key concepts and turns them into flashcards automatically."
              />
              <FAQItem
                question="How long does processing take?"
                answer="Most decks are ready in under 60 seconds. For longer videos or dense PDFs, it may take a minute or two. You will get a WhatsApp message as soon as your cards are ready."
              />
              <FAQItem
                question="Can I choose when flashcards arrive?"
                answer="Yes. After your deck is built, you pick the delivery interval that suits your schedule, every hour, every few hours, or once a day. You can change this anytime from your dashboard."
              />
              <FAQItem
                question="What languages are supported?"
                answer="Memodrop currently works best with English content. PDFs and videos in other languages may work depending on transcript or text extraction quality, but results are optimized for English."
              />
              <FAQItem
                question="How do I cancel?"
                answer="You can cancel anytime from your dashboard billing page. There are no contracts, no cancellation fees, and no support tickets required. Your access continues until the end of your current billing period."
              />
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="py-20">
          <div className="mx-auto max-w-3xl rounded-3xl bg-gradient-brand p-[2px]" style={{ borderRadius: 24 }}>
            <div className="rounded-3xl bg-white p-10 text-center" style={{ borderRadius: 22 }}>
              <h2 className="font-display text-3xl font-bold sm:text-4xl text-foreground">You watched it. Now actually remember it.</h2>
              <p className="mt-3 text-muted-foreground">Send any YouTube video or PDF to Memodrop on WhatsApp. Free, no signup, takes 30 seconds.</p>
              <div className="mt-6 flex justify-center">
                <WhatsappCTAButton />
              </div>
              <noscript><a href={WA_LINK}>Open WhatsApp</a></noscript>
              <Link to="/auth" className="sr-only">Start free<ArrowRight className="ml-1.5 h-4 w-4" /></Link>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

function SectionHeader({ eyebrow, title, subtitle, align = "center" }: { eyebrow: string; title: string; subtitle?: string; align?: "left" | "center" }) {
  return (
    <div className={align === "center" ? "text-center" : ""}>
      <div className="text-xs font-semibold uppercase tracking-[0.18em] text-brand-gradient">{eyebrow}</div>
      <h2 className={`mt-2 font-display text-3xl font-bold tracking-tight sm:text-4xl ${align === "center" ? "mx-auto max-w-2xl" : ""}`}>{title}</h2>
      {subtitle && <p className="mt-3 text-sm text-muted-foreground sm:text-base">{subtitle}</p>}
    </div>
  );
}
