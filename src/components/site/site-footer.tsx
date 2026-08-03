import { Link } from "@tanstack/react-router";
import { Brand } from "@/components/brand";
import { WA_LINK } from "@/components/landing/whatsapp-cta-button";

export function SiteFooter() {
  return (
    <footer className="border-t border-border/60 bg-muted/30">
      <div className="mx-auto grid max-w-6xl gap-8 px-6 py-12 sm:grid-cols-2 md:grid-cols-4">
        <div className="sm:col-span-2">
          <Brand />
          <p className="mt-3 max-w-sm text-sm text-muted-foreground">
            Learn anything. Remember everything. On WhatsApp.
          </p>
        </div>
        <div>
          <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-brand-gradient">Product</div>
          <ul className="space-y-2 text-sm">
            <li><Link to="/pricing" className="hover:text-foreground text-muted-foreground">Pricing</Link></li>
            <li><a href={WA_LINK} target="_blank" rel="noreferrer" className="hover:text-foreground text-muted-foreground">Try on WhatsApp</a></li>
            <li><a href="/#how" className="hover:text-foreground text-muted-foreground">How it works</a></li>
            <li><a href="/#faq" className="hover:text-foreground text-muted-foreground">FAQ</a></li>
          </ul>
        </div>
        <div>
          <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-brand-gradient">Company</div>
          <ul className="space-y-2 text-sm">
            <li><Link to="/privacy" className="hover:text-foreground text-muted-foreground">Privacy</Link></li>
            <li><Link to="/terms" className="hover:text-foreground text-muted-foreground">Terms</Link></li>
            <li><Link to="/refund-policy" className="hover:text-foreground text-muted-foreground">Refund Policy</Link></li>
            <li><a href={WA_LINK} target="_blank" rel="noreferrer" className="hover:text-foreground text-muted-foreground">Contact on WhatsApp</a></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-border/60 py-6 text-center text-xs text-muted-foreground">
        © {new Date().getFullYear()} Memodrop.io · Learn. Remember. Grow.
      </div>
    </footer>
  );
}
