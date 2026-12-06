import { en, type Dictionary } from "./en";
import { id } from "./id";
import { pt } from "./pt";
import { tet } from "./tet";

export const LOCALES = ["en", "tet", "pt", "id"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_LABELS: Record<Locale, { native: string; short: string; intl: string }> = {
  en: { native: "English", short: "EN", intl: "en-GB" },
  tet: { native: "Tetun", short: "TET", intl: "pt-TL" }, // no CLDR "tet" date data; pt-TL is the closest
  pt: { native: "Português", short: "PT", intl: "pt-PT" },
  id: { native: "Bahasa Indonesia", short: "ID", intl: "id-ID" },
};

export const dictionaries: Record<Locale, Dictionary> = { en, tet, pt, id };

export const isLocale = (v: string | undefined | null): v is Locale => !!v && (LOCALES as readonly string[]).includes(v);

/** Dotted-path keys such as "search.submit", derived from the dictionary shape. */
type Paths<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Paths<T[K], `${P}${K}.`>;
}[keyof T & string];
export type TranslationKey = Paths<typeof en>;

function lookup(dict: Dictionary, key: string): string | undefined {
  let cur: unknown = dict;
  for (const part of key.split(".")) {
    if (cur && typeof cur === "object" && part in cur) cur = (cur as Record<string, unknown>)[part];
    else return undefined;
  }
  return typeof cur === "string" ? cur : undefined;
}

/** Translate with `{param}` interpolation. Falls back to English, then to the key itself (visible in QA). */
export function translate(locale: Locale, key: TranslationKey, params?: Record<string, string | number>): string {
  const raw = lookup(dictionaries[locale], key) ?? lookup(en, key) ?? key;
  return params ? raw.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? `{${k}}`)) : raw;
}

export const createT = (locale: Locale) => (key: TranslationKey, params?: Record<string, string | number>) => translate(locale, key, params);
export type T = ReturnType<typeof createT>;

/** Pick the best supported locale from an Accept-Language header. */
export function negotiateLocale(acceptLanguage: string | null | undefined): Locale {
  if (!acceptLanguage) return DEFAULT_LOCALE;
  const wanted = acceptLanguage
    .split(",")
    .map((p) => p.trim().split(";")[0]?.toLowerCase() ?? "")
    .filter(Boolean);
  for (const w of wanted) {
    const base = w.split("-")[0];
    if (base === "tet") return "tet";
    if (base === "in" || base === "id") return "id"; // legacy "in" code
    if (isLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}

export type { Dictionary };
