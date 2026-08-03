import { Link } from "@tanstack/react-router";
import { forwardRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "secondary" | "ghost" | "dark";
type Size = "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 rounded-full font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none";

const variants: Record<Variant, string> = {
  primary:
    "bg-primary text-primary-foreground shadow-[0_8px_24px_-8px_rgba(217,119,54,0.55)] hover:shadow-[0_12px_32px_-8px_rgba(217,119,54,0.7)] hover:-translate-y-0.5",
  secondary:
    "bg-white text-foreground border border-foreground/10 hover:border-foreground/25 hover:-translate-y-0.5",
  ghost: "text-foreground/80 hover:text-foreground hover:bg-foreground/5",
  dark: "bg-foreground text-white hover:bg-foreground/90 hover:-translate-y-0.5",
};

const sizes: Record<Size, string> = {
  md: "h-11 px-5 text-sm",
  lg: "h-14 px-7 text-base",
};

type Props = {
  children: ReactNode;
  variant?: Variant;
  size?: Size;
  to?: string;
  href?: string;
  onClick?: () => void;
  className?: string;
  type?: "button" | "submit";
};

export const CTAButton = forwardRef<HTMLButtonElement | HTMLAnchorElement, Props>(
  ({ children, variant = "primary", size = "md", to, href, onClick, className, type = "button" }, _ref) => {
    const cls = cn(base, variants[variant], sizes[size], className);
    if (to) {
      return (
        <Link to={to} className={cls}>
          {children}
        </Link>
      );
    }
    if (href) {
      return (
        <a href={href} className={cls}>
          {children}
        </a>
      );
    }
    return (
      <button type={type} onClick={onClick} className={cls}>
        {children}
      </button>
    );
  },
);
CTAButton.displayName = "CTAButton";
