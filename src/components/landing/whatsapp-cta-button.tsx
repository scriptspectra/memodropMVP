export const WA_LINK = "https://wa.me/94724492017";

export function WhatsappIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        fill="#25D366"
        d="M16.001 3C8.82 3 3 8.82 3 16c0 2.293.6 4.523 1.738 6.49L3 29l6.66-1.7A12.94 12.94 0 0 0 16 29c7.18 0 13-5.82 13-13S23.18 3 16.001 3z"
      />
      <path
        fill="#FFFFFF"
        d="M22.93 19.6c-.33-.17-1.95-.96-2.25-1.07-.3-.11-.52-.17-.74.17-.22.33-.85 1.07-1.04 1.29-.19.22-.39.25-.72.08-.33-.17-1.4-.52-2.66-1.64-.98-.87-1.65-1.95-1.84-2.28-.19-.33-.02-.51.15-.68.15-.15.33-.39.49-.58.16-.19.22-.33.33-.55.11-.22.06-.41-.03-.58-.08-.17-.74-1.79-1.01-2.45-.27-.65-.54-.56-.74-.57h-.63c-.22 0-.58.08-.88.41-.3.33-1.16 1.14-1.16 2.77 0 1.63 1.19 3.21 1.36 3.43.16.22 2.33 3.56 5.65 4.99.79.34 1.4.55 1.88.7.79.25 1.5.21 2.07.13.63-.09 1.95-.8 2.22-1.57.27-.77.27-1.43.19-1.57-.08-.14-.3-.22-.63-.39z"
      />
    </svg>
  );
}

export function WhatsappCTAButton({ children = "Try it free on WhatsApp" }: { children?: React.ReactNode }) {
  return (
    <a
      href={WA_LINK}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center justify-center gap-2.5 rounded-full bg-gradient-brand px-8 py-[18px] text-base font-bold text-white shadow-cta-glow transition-transform hover:-translate-y-0.5"
      style={{ borderRadius: 50 }}
    >
      <WhatsappIcon />
      <span>{children}</span>
    </a>
  );
}
