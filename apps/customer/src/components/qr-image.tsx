"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";

/** Renders `value` as a crisp QR code (data URL). White quiet zone is baked in so it scans on any background. */
export function QrImage({ value, size = 220, label }: { value: string; size?: number; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: "M", color: { dark: "#160c0c", light: "#ffffff" } }).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [value, size]);

  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt={label} width={size} height={size} className="rounded-lg bg-white" /> : <div style={{ width: size, height: size }} className="animate-pulse-soft rounded-lg bg-ink-300/30" aria-hidden />;
}
