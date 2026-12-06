import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Barlow_Condensed, Inter } from "next/font/google";

const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter", display: "swap" });
const barlow = Barlow_Condensed({ subsets: ["latin", "latin-ext"], weight: ["600", "700", "800"], style: ["normal", "italic"], variable: "--font-barlow", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Back-office · Babadok Express", template: "%s · Babadok Express Back-office" },
  robots: { index: false, follow: false },
  icons: { icon: "/brand/logo-sm.png" },
};
export const viewport: Viewport = { themeColor: "#160c0c", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${barlow.variable}`}>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
