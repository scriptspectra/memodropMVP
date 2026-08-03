export function ForgettingCurveChart({ className = "" }: { className?: string }) {
  return (
    <div className={`${className}`}>
      <svg viewBox="0 0 400 220" className="w-full h-auto" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="brandLineGradient" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#FF8C00" />
            <stop offset="50%" stopColor="#FF4444" />
            <stop offset="100%" stopColor="#FF3366" />
          </linearGradient>
        </defs>
        {/* Background grid */}
        <line x1="45" y1="20" x2="380" y2="20" stroke="#e5e5e5" strokeDasharray="3 3" />
        <line x1="45" y1="75" x2="380" y2="75" stroke="#e5e5e5" strokeDasharray="3 3" />
        <line x1="45" y1="130" x2="380" y2="130" stroke="#e5e5e5" strokeDasharray="3 3" />
        <line x1="45" y1="185" x2="380" y2="185" stroke="#e5e5e5" strokeDasharray="3 3" />

        {/* Y-axis labels */}
        <text x="15" y="24" fill="#9ca3af" fontSize="10" textAnchor="middle">100%</text>
        <text x="15" y="79" fill="#9ca3af" fontSize="10" textAnchor="middle">50%</text>
        <text x="15" y="189" fill="#9ca3af" fontSize="10" textAnchor="middle">0%</text>

        {/* Axes */}
        <line x1="45" y1="20" x2="45" y2="185" stroke="#e5e5e5" strokeWidth="1" />
        <line x1="45" y1="185" x2="380" y2="185" stroke="#e5e5e5" strokeWidth="1" />

        {/* X-axis labels */}
        <text x="45" y="205" fill="#9ca3af" fontSize="10" textAnchor="middle">Day 1</text>
        <text x="129" y="205" fill="#9ca3af" fontSize="10" textAnchor="middle">Day 2</text>
        <text x="213" y="205" fill="#9ca3af" fontSize="10" textAnchor="middle">Day 3</text>
        <text x="297" y="205" fill="#9ca3af" fontSize="10" textAnchor="middle">Day 5</text>
        <text x="380" y="205" fill="#9ca3af" fontSize="10" textAnchor="middle">Day 7</text>

        {/* Without review - dashed red line */}
        <path
          d="M 45,25 C 60,35 75,55 87,75 C 100,100 115,120 129,130 C 145,145 170,160 213,170 C 260,178 320,182 380,184"
          fill="none"
          stroke="#C94A4A"
          strokeWidth="2.5"
          strokeDasharray="6 4"
          strokeLinecap="round"
        />

        {/* With Memodrop - solid orange line */}
        <path
          d="M 45,25 C 60,30 75,40 87,55 C 100,70 110,60 129,65 C 150,72 180,68 213,72 C 260,76 320,78 380,80"
          fill="none"
          stroke="url(#brandLineGradient)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />

        {/* 70% forgotten annotation dot */}
        <circle cx="129" cy="130" r="4" fill="#C94A4A" />
        <line x1="129" y1="130" x2="170" y2="105" stroke="#C94A4A" strokeWidth="1" />
        <text x="175" y="108" fill="#C94A4A" fontSize="9" fontWeight="600">70% forgotten</text>
      </svg>
    </div>
  );
}
