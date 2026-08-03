import { createFileRoute } from "@tanstack/react-router";
import { motion } from "framer-motion";
import {
  MessageCircle,
  Mail,
  Send,
  HelpCircle,
  ChevronDown,
  Clock,
  ShieldCheck,
  Zap,
  Smartphone,
  CheckCircle2,
} from "lucide-react";
import { SiteHeader } from "@/components/site/site-header";
import { SiteFooter } from "@/components/site/site-footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useState } from "react";
import { toast } from "sonner";
import { submitContactForm } from "@/lib/contact.functions";

export const Route = createFileRoute("/contact")({
  head: () => ({
    meta: [
      { title: "Contact & Support — Memodrop" },
      {
        name: "description",
        content:
          "Get in touch with Memodrop. Reach us via WhatsApp, email, or our contact form. Browse our FAQ for quick answers.",
      },
      {
        property: "og:title",
        content: "Contact & Support — Memodrop",
      },
      {
        property: "og:description",
        content:
          "Get in touch with Memodrop. Reach us via WhatsApp, email, or our contact form.",
      },
      { property: "og:url", content: "https://memodrop.io/contact" },
    ],
    links: [
      { rel: "canonical", href: "https://memodrop.io/contact" },
    ],
  }),
  component: ContactPage,
});

const faqs = [
  {
    question: "What is Memodrop.io and how does it work?",
    answer:
      "Memodrop.io is an AI-powered micro-learning platform. You submit a YouTube video link or PDF, and our backend extracts the key concepts, turning them into flashcards and interactive quizzes. These are then delivered to your WhatsApp on a spaced-repetition schedule that you control.",
  },
  {
    question: "How do I connect my WhatsApp number?",
    answer:
      "During onboarding, you will be prompted to enter your WhatsApp number. We will send a one-time verification code via WhatsApp to confirm ownership. Once verified, all your learning cards will be delivered to that number automatically.",
  },
  {
    question: "Is there a free trial available?",
    answer:
      "Yes. Memodrop offers a robust free tier that allows you to test the full content processing pipeline and WhatsApp delivery mechanics. You can upgrade anytime to unlock higher upload quotas and advanced features.",
  },
  {
    question: "Can I cancel my subscription at any time?",
    answer:
      "Absolutely. You can cancel your subscription directly from the 'Account & Subscription' section in your dashboard. You will retain full premium access until the end of your current billing cycle.",
  },
  {
    question: "What types of content can I upload?",
    answer:
      "Currently, Memodrop supports YouTube video links and PDF documents. We are working on adding support for more formats in the near future.",
  },
];

function ContactPage() {
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    message: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name || !formData.email || !formData.message) {
      toast.error("Please fill in all fields.");
      return;
    }
    setIsSubmitting(true);
    try {
      await submitContactForm({ data: formData });
      toast.success("Message sent! We'll get back to you soon.");
      setFormData({ name: "", email: "", message: "" });
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to send message."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-border/40 bg-background pt-16 pb-20 sm:pt-20 sm:pb-24">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-primary/5 via-transparent to-transparent" />
        <div className="relative mx-auto max-w-5xl px-6 text-center">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
          >
            <Badge
              variant="outline"
              className="mb-4 border-primary/20 bg-primary/5 px-3 py-1 text-xs font-medium text-primary"
            >
              We&apos;re here to help
            </Badge>
            <h1 className="font-display text-4xl font-bold tracking-tight text-foreground sm:text-5xl md:text-6xl">
              Contact & Support
            </h1>
            <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground">
              Have a question, feedback, or need help? Reach out via WhatsApp,
              email, or the form below. We typically respond within 24 hours.
            </p>
          </motion.div>
        </div>
      </section>

      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-12 sm:py-16">
        {/* Contact Channels */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="grid gap-6 sm:grid-cols-3"
        >
          {/* WhatsApp */}
          <Card className="group relative overflow-hidden border-border/60 bg-card/50 backdrop-blur transition-all hover:border-primary/30 hover:shadow-glow">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
            <CardContent className="flex flex-col items-center p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <MessageCircle className="h-6 w-6" />
              </div>
              <h3 className="mt-4 font-display text-lg font-semibold text-foreground">
                WhatsApp
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Fastest response. Chat with us directly.
              </p>
              <p className="mt-3 text-sm font-medium text-foreground">
                +94 76 721 4071
              </p>
              <a
                href="https://wa.me/94767214071"
                target="_blank"
                rel="noreferrer"
                className="mt-4"
              >
                <Button
                  size="sm"
                  className="bg-gradient-primary text-primary-foreground shadow-glow hover:opacity-90"
                >
                  <MessageCircle className="mr-2 h-4 w-4" />
                  Start Chat
                </Button>
              </a>
            </CardContent>
          </Card>

          {/* Email */}
          <Card className="group relative overflow-hidden border-border/60 bg-card/50 backdrop-blur transition-all hover:border-primary/30 hover:shadow-glow">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
            <CardContent className="flex flex-col items-center p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Mail className="h-6 w-6" />
              </div>
              <h3 className="mt-4 font-display text-lg font-semibold text-foreground">
                Email
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                For detailed inquiries and business proposals.
              </p>
              <p className="mt-3 text-sm font-medium text-foreground">
                hello@memodrop.io
              </p>
              <a href="mailto:hello@memodrop.io" className="mt-4">
                <Button
                  size="sm"
                  variant="outline"
                  className="border-primary/20 text-primary hover:bg-primary/5"
                >
                  <Mail className="mr-2 h-4 w-4" />
                  Send Email
                </Button>
              </a>
            </CardContent>
          </Card>

          {/* Response Time */}
          <Card className="group relative overflow-hidden border-border/60 bg-card/50 backdrop-blur transition-all hover:border-primary/30 hover:shadow-glow">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
            <CardContent className="flex flex-col items-center p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Clock className="h-6 w-6" />
              </div>
              <h3 className="mt-4 font-display text-lg font-semibold text-foreground">
                Response Time
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                We aim to reply to all messages quickly.
              </p>
              <p className="mt-3 text-sm font-medium text-foreground">
                Usually within 24 hours
              </p>
              <div className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground">
                <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                <span>Active support team</span>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        <Separator className="my-12 bg-border/40" />

        {/* Contact Form + FAQ Grid */}
        <div className="grid gap-10 lg:grid-cols-5">
          {/* Form */}
          <motion.div
            initial={{ opacity: 0, x: -20 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5 }}
            className="lg:col-span-3"
          >
            <Card className="relative overflow-hidden border-border/60 bg-card/50 backdrop-blur">
              <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-primary/40 via-primary/20 to-transparent" />
              <CardContent className="p-6 sm:p-8">
                <div className="mb-6 flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Send className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-display text-xl font-semibold text-foreground">
                      Send us a message
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      Fill out the form and we&apos;ll get back to you.
                    </p>
                  </div>
                </div>

                <form onSubmit={handleSubmit} className="space-y-5">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="name" className="text-foreground/80">
                        Name
                      </Label>
                      <Input
                        id="name"
                        placeholder="Your name"
                        value={formData.name}
                        onChange={(e) =>
                          setFormData({ ...formData, name: e.target.value })
                        }
                        className="border-border/60 bg-background/50 focus-visible:ring-primary/30"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="email" className="text-foreground/80">
                        Email
                      </Label>
                      <Input
                        id="email"
                        type="email"
                        placeholder="you@example.com"
                        value={formData.email}
                        onChange={(e) =>
                          setFormData({ ...formData, email: e.target.value })
                        }
                        className="border-border/60 bg-background/50 focus-visible:ring-primary/30"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="message" className="text-foreground/80">
                      Message
                    </Label>
                    <Textarea
                      id="message"
                      placeholder="How can we help you?"
                      rows={5}
                      value={formData.message}
                      onChange={(e) =>
                        setFormData({ ...formData, message: e.target.value })
                      }
                      className="border-border/60 bg-background/50 resize-none focus-visible:ring-primary/30"
                    />
                  </div>
                  <Button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full bg-gradient-primary text-primary-foreground shadow-glow hover:opacity-90 disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <span className="flex items-center gap-2">
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary-foreground/30 border-t-primary-foreground" />
                        Sending...
                      </span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <Send className="h-4 w-4" />
                        Send Message
                      </span>
                    )}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </motion.div>

          {/* FAQ */}
          <motion.div
            initial={{ opacity: 0, x: 20 }}
            whileInView={{ opacity: 1, x: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="lg:col-span-2"
          >
            <div className="mb-6 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <HelpCircle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-display text-xl font-semibold text-foreground">
                  Frequently Asked
                </h2>
                <p className="text-sm text-muted-foreground">
                  Quick answers to common questions.
                </p>
              </div>
            </div>

            <Accordion type="single" collapsible className="space-y-3">
              {faqs.map((faq, i) => (
                <AccordionItem
                  key={i}
                  value={`faq-${i}`}
                  className="overflow-hidden rounded-xl border border-border/60 bg-card/50 px-4 backdrop-blur data-[state=open]:border-primary/20"
                >
                  <AccordionTrigger className="py-4 text-left text-sm font-medium text-foreground hover:no-underline">
                    {faq.question}
                  </AccordionTrigger>
                  <AccordionContent className="pb-4 text-sm leading-relaxed text-muted-foreground">
                    {faq.answer}
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </motion.div>
        </div>

        {/* Bottom Trust Badges */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="mt-16"
        >
          <div className="relative overflow-hidden rounded-2xl border border-border/40 bg-gradient-soft p-8 sm:p-10">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/30 to-transparent" />
            <div className="grid gap-8 sm:grid-cols-3">
              <div className="flex flex-col items-center text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Zap className="h-5 w-5" />
                </div>
                <h4 className="mt-3 font-display font-semibold text-foreground">
                  Instant Delivery
                </h4>
                <p className="mt-1 text-sm text-muted-foreground">
                  Flashcards generated and sent within minutes.
                </p>
              </div>
              <div className="flex flex-col items-center text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <h4 className="mt-3 font-display font-semibold text-foreground">
                  Secure & Private
                </h4>
                <p className="mt-1 text-sm text-muted-foreground">
                  Your data is encrypted and never shared.
                </p>
              </div>
              <div className="flex flex-col items-center text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Smartphone className="h-5 w-5" />
                </div>
                <h4 className="mt-3 font-display font-semibold text-foreground">
                  WhatsApp Native
                </h4>
                <p className="mt-1 text-sm text-muted-foreground">
                  Learn where you already chat every day.
                </p>
              </div>
            </div>
          </div>
        </motion.div>
      </main>

      <SiteFooter />
    </div>
  );
}
