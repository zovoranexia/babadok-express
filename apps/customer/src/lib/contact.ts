/**
 * Public contact details, from the Babadok Express information sheet and flyers.
 * Phone numbers double as WhatsApp numbers (`wa` = international format without "+" or spaces).
 */
export const PHONES = [
  { display: "+670 7783 2999", wa: "67077832999" },
  { display: "+670 7604 3777", wa: "67076043777" },
  { display: "+62 896 6928 4879", wa: "6289669284879" },
] as const;

export const EMAIL = "babadokexpress2022@gmail.com";
export const INSTAGRAM = { handle: "babadokexpressofficial", url: "https://www.instagram.com/babadokexpressofficial/" } as const;
/** The Facebook page is named "Babadok Express"; the exact page URL is not in the brief, so link to a search for it. */
export const FACEBOOK = { name: "Babadok Express", url: "https://www.facebook.com/search/top?q=Babadok%20Express" } as const;

export const whatsappLink = (wa: string = PHONES[0].wa, text?: string) => `https://wa.me/${wa}${text ? `?text=${encodeURIComponent(text)}` : ""}`;

/** Published fares (USD / IDR), as printed on the current price list. */
export const PUBLISHED_FARES = {
  oneWay: { usd: 40, idr: 400_000 },
  roundTrip: { usd: 75, idr: 750_000 },
  groupRoundTrip: { usd: 70, idr: 700_000 },
  diliAtambua: { usd: 25 },
  kupangAtambua: { idr: 350_000 },
} as const;
