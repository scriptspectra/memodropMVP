import { Link } from "@tanstack/react-router";
import logoLight from "@/assets/memodrop-logo-light.png.asset.json";
import logoDark from "@/assets/memodrop-logo-dark.png.asset.json";

export function Brand({ className = "" }: { className?: string }) {
  return (
    <Link
      to="/"
      className={`inline-flex items-center leading-none ${className}`}
      aria-label="Memodrop home"
    >
      <img
        src={logoLight.url}
        alt="Memodrop"
        className="h-9 w-auto object-contain block dark:hidden"
      />
      <img
        src={logoDark.url}
        alt="Memodrop"
        className="h-11 w-auto object-contain hidden dark:block"
      />
    </Link>
  );
}
