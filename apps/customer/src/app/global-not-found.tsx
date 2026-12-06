import "./globals.css";
import type { Metadata } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import { NotFoundView } from "@/components/not-found-view";

const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter", display: "swap" });
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin", "latin-ext"], weight: ["500", "600", "700", "800"], variable: "--font-jakarta", display: "swap" });

export const metadata: Metadata = { title: "404 · Babadok Express" };

// A URL that matches no route at all bypasses the layout, so this page brings its own <html>.
export default function GlobalNotFound() {
  return (
    <html lang="en" className={`${inter.variable} ${jakarta.variable}`}>
      <body className="min-h-dvh">
        <NotFoundView />
      </body>
    </html>
  );
}
