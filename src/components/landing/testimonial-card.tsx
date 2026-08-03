import { Star } from "lucide-react";
import { motion } from "framer-motion";

export type Testimonial = {
  name: string;
  context: string;
  rating: number;
  quote: string;
  initials: string;
};

export function TestimonialCard({ t, index = 0 }: { t: Testimonial; index?: number }) {
  return (
    <motion.figure
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ duration: 0.5, delay: index * 0.06, ease: "easeOut" }}
      className="flex h-full min-w-[300px] max-w-sm flex-col rounded-3xl border border-foreground/8 bg-white p-7 sm:min-w-[340px]"
    >
      <div className="flex gap-0.5">
        {Array.from({ length: 5 }).map((_, i) => (
          <Star
            key={i}
            className={i < t.rating ? "h-4 w-4 fill-primary text-primary" : "h-4 w-4 text-foreground/15"}
          />
        ))}
      </div>
      <blockquote className="mt-4 flex-1 text-[15px] leading-relaxed text-foreground/85">
        "{t.quote}"
      </blockquote>
      <figcaption className="mt-6 flex items-center gap-3 border-t border-foreground/8 pt-5">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
          {t.initials}
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-foreground">{t.name}</div>
          <div className="truncate text-xs text-foreground/55">{t.context}</div>
        </div>
      </figcaption>
    </motion.figure>
  );
}
