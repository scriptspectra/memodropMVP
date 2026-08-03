import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export function FeatureCard({
  icon: Icon,
  title,
  description,
  highlight = false,
  index = 0,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  highlight?: boolean;
  index?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.45, delay: index * 0.05, ease: "easeOut" }}
      className={cn(
        "group relative rounded-3xl border bg-white p-7 transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_24px_60px_-30px_rgba(26,18,8,0.25)]",
        highlight ? "border-primary/40 ring-1 ring-primary/20" : "border-foreground/8",
      )}
    >
      {highlight && (
        <span className="absolute right-5 top-5 rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-primary">
          Core
        </span>
      )}
      <div
        className={cn(
          "inline-flex h-12 w-12 items-center justify-center rounded-2xl",
          highlight ? "bg-primary text-white" : "bg-primary/10 text-primary",
        )}
      >
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="mt-5 font-display text-lg font-semibold text-foreground">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-foreground/60">{description}</p>
    </motion.div>
  );
}
