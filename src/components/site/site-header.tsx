import { Link } from "@tanstack/react-router";
import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";

export function SiteHeader() {
  const { user } = useAuth();
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/70 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
        <Brand />
        <nav className="hidden items-center gap-6 text-sm font-medium text-muted-foreground md:flex">
          <Link to="/" activeOptions={{ exact: true }} activeProps={{ className: "text-foreground" }} className="hover:text-foreground">Home</Link>
          <a href="/#pricing" className="hover:text-foreground">Pricing</a>
          <a href="https://wa.me/94724492017" target="_blank" rel="noopener noreferrer" className="hover:text-foreground">Demo</a>
          <a href="/#how" className="hover:text-foreground">How it works</a>
          <a href="/#faq" className="hover:text-foreground">FAQ</a>
        </nav>
        <div className="flex items-center gap-2">
          {user ? (
            <Link to="/dashboard"><Button size="sm" className="bg-gradient-brand text-white shadow-cta-glow hover:opacity-90">Dashboard</Button></Link>
          ) : (
            <>
              <Link to="/auth"><Button size="sm" variant="ghost">Log in</Button></Link>
              <Link to="/auth">
                <Button
                  size="sm"
                  className="bg-gradient-brand text-white shadow-cta-glow hover:opacity-90 hover:bg-gradient-brand"
                >
                  Get started
                </Button>
              </Link>
            </>
          )}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
