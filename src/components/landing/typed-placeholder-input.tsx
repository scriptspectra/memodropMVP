import { useEffect, useState } from "react";
import { Link2 } from "lucide-react";

const PHRASES = [
  "Paste a YouTube link to get started",
  "Upload your lecture notes",
  "Upload a PDF",
  "Drop a study link or article",
  "Paste any video URL",
];

export function TypedPlaceholderInput() {
  const [text, setText] = useState("");
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [focused, setFocused] = useState(false);
  const [value, setValue] = useState("");

  useEffect(() => {
    if (focused || value) return;
    const current = PHRASES[phraseIdx];
    const atEnd = !deleting && text === current;
    const atStart = deleting && text === "";

    const delay = atEnd ? 1400 : atStart ? 300 : deleting ? 30 : 55;
    const t = setTimeout(() => {
      if (atEnd) setDeleting(true);
      else if (atStart) {
        setDeleting(false);
        setPhraseIdx((i) => (i + 1) % PHRASES.length);
      } else {
        setText(deleting ? current.slice(0, text.length - 1) : current.slice(0, text.length + 1));
      }
    }, delay);
    return () => clearTimeout(t);
  }, [text, deleting, phraseIdx, focused, value]);

  return (
    <form
      onSubmit={(e) => e.preventDefault()}
      className="mx-auto mt-10 flex w-full max-w-xl items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-elegant focus-within:border-primary/40 focus-within:ring-4 focus-within:ring-primary/10"
    >
      <Link2 className="h-5 w-5 shrink-0 text-muted-foreground" />
      <div className="relative w-full min-w-0">
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          aria-label="Paste a link or upload"
          className="w-full bg-transparent text-sm outline-none sm:text-base"
        />
        {!value && !focused && (
          <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center truncate text-sm text-muted-foreground/70 sm:text-base">
            <span className="truncate">{text}</span>
            <span className="ml-0.5 inline-block h-4 w-px animate-pulse bg-muted-foreground/70 sm:h-5" />
          </div>
        )}
      </div>
    </form>
  );
}
