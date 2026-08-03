import { useEffect, useRef, useState } from "react";
import { Check, Circle, Pin } from "lucide-react";

type Step =
  | { kind: "user"; text: string }
  | { kind: "bot"; text: string }
  | { kind: "card"; title: string; bullets: string[]; footer: string }
  | { kind: "choices"; question: string; options: string[] }
  | {
      kind: "quiz";
      question: string;
      subtext: string;
      options: { label: string; text: string; votes: number }[];
    }
  | { kind: "select"; label: string };

const SCRIPT: Step[] = [
  { kind: "user", text: "youtu.be/dQw4w9WgXcQ" },
  { kind: "bot", text: "🧠 Got it! Processing your video… ~60 seconds." },
  {
    kind: "choices",
    question: "How often would you like flashcards?",
    options: ["Every 2 hours", "Every 4 hours", "Once daily"],
  },
  { kind: "user", text: "Every 4 hours" },
  { kind: "bot", text: "Perfect — first card coming right up. 👇" },
  {
    kind: "quiz",
    question: "Quiz 1: Which sentence uses the idiom correctly?",
    subtext: "Select one",
    options: [
      { label: "A", text: "The course was paid off my street.", votes: 0 },
      { label: "B", text: "The course was right up my street and all the hard work paid off.", votes: 0 },
      { label: "C", text: "The course paid me off and suited my street.", votes: 0 },
      { label: "D", text: "The course was down to the ground and paid my effort.", votes: 0 },
    ],
  },
  { kind: "select", label: "B" },
  {
    kind: "bot",
    text: "🎉 You nailed it!\n\nB is correct.\n\n✅ Right up my street = exactly my thing\n✅ Paid off = produced good results",
  },
];

const DELAYS = [800, 1400, 2200, 1200, 1400, 2600, 800, 1800];

export function WhatsappDemo() {
  const [visibleCount, setVisibleCount] = useState(1);
  const chatRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (visibleCount >= SCRIPT.length) {
      const reset = setTimeout(() => setVisibleCount(1), 4500);
      return () => clearTimeout(reset);
    }
    const t = setTimeout(
      () => setVisibleCount((c) => c + 1),
      DELAYS[visibleCount - 1] ?? 1200
    );
    return () => clearTimeout(t);
  }, [visibleCount]);

  // Auto-scroll: scroll only the chat container, not the whole page
  useEffect(() => {
    const el = chatRef.current;
    if (!el) return;
    const lastMsg = el.lastElementChild;
    if (!lastMsg) return;

    if (visibleCount > 4) {
      const target = lastMsg as HTMLElement;
      el.scrollTo({
        top: target.offsetTop - el.clientHeight + target.clientHeight + 16,
        behavior: "smooth",
      });
    }
  }, [visibleCount]);

  const items = SCRIPT.slice(0, visibleCount);

  // Determine if a quiz option should show as selected
  const isOptionSelected = (quizStep: Extract<Step, { kind: "quiz" }>, optLabel: string) => {
    const quizIndex = items.indexOf(quizStep);
    return items.some(
      (s, i) => i > quizIndex && s.kind === "select" && s.label === optLabel
    );
  };

  return (
    <div className="mx-auto w-full max-w-md overflow-hidden rounded-3xl border border-gray-200 bg-white shadow-elegant">
      {/* Header */}
      <div className="flex items-center gap-3 bg-[#075E54] px-4 py-3 text-white">
        <div className="grid h-10 w-10 place-items-center rounded-full bg-gradient-brand font-display text-base font-bold text-white">
          M
        </div>
        <div className="leading-tight">
          <div className="text-sm font-semibold">Memodrop</div>
          <div className="text-[11px] opacity-80">online</div>
        </div>
      </div>

      {/* Chat */}
      <div
        ref={chatRef}
        className="space-y-2.5 bg-[#ECE5DD] px-3 py-4 min-h-[360px] max-h-[420px] overflow-y-auto scroll-smooth"
      >
        {items.map((step, i) => (
          <div key={i} className="animate-fade-in">
            {step.kind === "user" && (
              <div className="flex justify-end">
                <div className="max-w-[78%] rounded-2xl rounded-br-sm bg-[#DCF8C6] px-3 py-2 text-sm text-[#111827] shadow-sm">
                  {step.text}
                </div>
              </div>
            )}
            {step.kind === "bot" && (
              <div className="flex justify-start">
                <div className="max-w-[80%] rounded-2xl rounded-bl-sm bg-white px-3 py-2 text-sm text-[#111827] shadow-sm whitespace-pre-line">
                  {step.text}
                </div>
              </div>
            )}
            {step.kind === "card" && (
              <div className="flex justify-start">
                <div className="max-w-[88%] rounded-2xl rounded-bl-sm border-l-4 border-primary bg-white px-3.5 py-3 shadow-sm">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                    <Pin className="h-3 w-3" /> Flashcard 1 of 10
                  </div>
                  <div className="mt-1.5 text-sm font-bold text-[#111827]">
                    {step.title}
                  </div>
                  <ul className="mt-1.5 space-y-1 text-xs text-[#667781]">
                    {step.bullets.map((b) => (
                      <li key={b} className="flex gap-1.5">
                        <span className="text-primary">•</span>
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 text-[11px] italic text-[#667781]">
                    {step.footer}
                  </div>
                </div>
              </div>
            )}
            {step.kind === "choices" && (
              <div className="flex justify-start">
                <div className="w-[88%] overflow-hidden rounded-2xl rounded-bl-sm bg-white shadow-sm">
                  <div className="border-b border-gray-200 px-3.5 py-2.5 text-sm font-semibold text-[#111827]">
                    {step.question}
                  </div>
                  {step.options.map((opt) => (
                    <div
                      key={opt}
                      className="border-b border-gray-200 px-3.5 py-2.5 text-sm text-[#075E54] last:border-b-0"
                    >
                      {opt}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {step.kind === "quiz" && (
              <div className="flex justify-start">
                <div className="w-[92%] overflow-hidden rounded-2xl rounded-bl-sm bg-white shadow-sm">
                  {/* Quiz header */}
                  <div className="px-3.5 pt-3 pb-1">
                    <div className="text-sm font-semibold text-[#111827] leading-snug">
                      🎯 {step.question}
                    </div>
                    <div className="mt-1 flex items-center gap-1 text-[11px] text-[#667781]">
                      <Check className="h-3 w-3" />
                      {step.subtext}
                    </div>
                  </div>

                  {/* Options */}
                  <div className="px-2 pb-1">
                    {step.options.map((opt) => {
                      const selected = isOptionSelected(step, opt.label);
                      return (
                        <div
                          key={opt.label}
                          className="px-2 py-2 border-b border-gray-200 last:border-b-0"
                        >
                          <div className="flex items-start gap-2">
                            {selected ? (
                              <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-white">
                                <Check className="h-3 w-3" />
                              </div>
                            ) : (
                              <Circle className="mt-0.5 h-5 w-5 shrink-0 text-[#667781]" />
                            )}
                            <div className="flex-1 min-w-0">
                              <div className="text-sm text-[#111827] leading-snug">
                                <span className="font-medium">{opt.label})</span>{" "}
                                {opt.text}
                              </div>
                              {selected && (
                                <div className="mt-1.5 h-1.5 w-full rounded-full bg-emerald-500" />
                              )}
                              {!selected && (
                                <div className="mt-1.5 h-1.5 w-full rounded-full bg-gray-200" />
                              )}
                            </div>
                            <div className="text-xs text-[#667781] tabular-nums shrink-0 pt-0.5">
                              {selected ? 1 : opt.votes}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* View votes link */}
                  <div className="px-3.5 py-2 text-center">
                    <span className="text-sm font-medium text-[#075E54]">
                      View votes
                    </span>
                  </div>
                </div>
              </div>
            )}
            {/* select step renders nothing visible */}
          </div>
        ))}
      </div>
    </div>
  );
}
