import type { Locale } from "@babadok/shared";

/**
 * Round national flags for the language picker. Drawn as inline SVG on purpose: flag emoji render as plain letters
 * on Windows, and a picker that looks different per device isn't one.
 *   en → United Kingdom · tet → Timor-Leste · pt → Portugal · id → Indonesia
 */
const FLAGS: Record<Locale, { viewBox: string; align: string; body: React.ReactNode }> = {
  en: {
    viewBox: "0 0 60 30",
    align: "xMidYMid",
    body: (
      <>
        <rect width="60" height="30" fill="#012169" />
        <path d="M0 0 60 30M60 0 0 30" stroke="#fff" strokeWidth="6" />
        <path d="M0 0 60 30M60 0 0 30" stroke="#C8102E" strokeWidth="2" />
        <path d="M30 0v30M0 15h60" stroke="#fff" strokeWidth="10" />
        <path d="M30 0v30M0 15h60" stroke="#C8102E" strokeWidth="6" />
      </>
    ),
  },
  tet: {
    viewBox: "0 0 30 20",
    align: "xMinYMid", // the round crop keeps the hoist side: the triangle and the star
    body: (
      <>
        <rect width="30" height="20" fill="#DC241F" />
        <path d="M0 0 15 10 0 20Z" fill="#FFC72C" />
        <path d="M0 0 10 10 0 20Z" fill="#000" />
        <path d="M3.4 7.9 4.1 9.6 5.9 9.7 4.5 10.8 5 12.6 3.4 11.6 1.9 12.6 2.3 10.8 1 9.7 2.7 9.6Z" fill="#fff" />
      </>
    ),
  },
  pt: {
    viewBox: "0 0 30 20",
    align: "xMidYMid",
    body: (
      <>
        <rect width="30" height="20" fill="#DA291C" />
        <rect width="12" height="20" fill="#046A38" />
        <circle cx="12" cy="10" r="3.6" fill="#FFCC00" />
        <circle cx="12" cy="10" r="2.2" fill="#DA291C" stroke="#fff" strokeWidth="0.5" />
        <path d="M10.9 9h2.2v1.6a1.1 1.1 0 0 1-2.2 0Z" fill="#fff" />
      </>
    ),
  },
  id: {
    viewBox: "0 0 30 20",
    align: "xMidYMid",
    body: (
      <>
        <rect width="30" height="10" fill="#E70011" />
        <rect y="10" width="30" height="10" fill="#fff" />
      </>
    ),
  },
};

export function Flag({ locale, className }: { locale: Locale; className?: string }) {
  const f = FLAGS[locale];
  return (
    <span className={`inline-block overflow-hidden rounded-full ring-1 ring-black/15 ${className ?? "h-7 w-7"}`}>
      <svg viewBox={f.viewBox} preserveAspectRatio={`${f.align} slice`} className="block h-full w-full" aria-hidden focusable="false">
        {f.body}
      </svg>
    </span>
  );
}
