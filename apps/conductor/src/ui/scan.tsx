import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";
import { useApp } from "../app/context";
import { recordScan, type ScanDecision } from "../lib/actions";
import { feedback } from "../lib/feedback";
import { cn } from "../lib/util";
import type { ConsoleData } from "./console";

/** Camera + QR decoding. Works fully offline: jsQR runs on the phone; nothing is sent anywhere from here. */
function Camera({ onCode }: { onCode: (code: string) => void }) {
  const { t } = useApp();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState(false);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer = 0;
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("2d", { willReadFrequently: true })!;
    let last = "";
    let lastAt = 0;

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false });
        if (stopped || !video.current) return stream.getTracks().forEach((x) => x.stop());
        video.current.srcObject = stream;
        await video.current.play();
        const loop = () => {
          const v = video.current;
          if (stopped || !v) return;
          if (v.readyState >= 2 && v.videoWidth > 0) {
            const scale = Math.min(1, 640 / v.videoWidth);
            canvas.width = Math.round(v.videoWidth * scale);
            canvas.height = Math.round(v.videoHeight * scale);
            g.drawImage(v, 0, 0, canvas.width, canvas.height);
            const img = g.getImageData(0, 0, canvas.width, canvas.height);
            const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
            if (hit?.data) {
              const now = Date.now();
              if (hit.data !== last || now - lastAt > 3000) {
                last = hit.data;
                lastAt = now;
                onCodeRef.current(hit.data);
              }
            }
          }
          timer = window.setTimeout(loop, 110); // ~9 fps is plenty and keeps the phone cool
        };
        loop();
      } catch {
        setError(true);
      }
    })();

    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((x) => x.stop());
    };
  }, []);

  if (error) return <div className="grid aspect-[4/3] place-items-center rounded-2xl bg-ink-900 p-6 text-center text-sm font-semibold text-mist-100">{t("conductor.cameraOff")}</div>;
  return (
    <div className="relative overflow-hidden rounded-2xl bg-black">
      <video ref={video} muted playsInline className="aspect-[4/3] w-full object-cover" />
      <div className="pointer-events-none absolute inset-0 grid place-items-center">
        <div className="h-48 w-48 rounded-3xl border-4 border-flame-400/90 shadow-[0_0_0_999px_rgba(0,0,0,.35)]" />
      </div>
      <p className="absolute inset-x-0 bottom-2 text-center text-xs font-bold text-white drop-shadow">{t("conductor.pointCamera")}</p>
    </div>
  );
}

const LOOK: Record<ScanDecision["result"], { bg: string; key: string; help?: string }> = {
  // the text colour lives here (not on the shared container): two `text-*` classes on one element fight by CSS order
  CHECKED_IN: { bg: "bg-emerald-600 text-white", key: "conductor.resCheckedIn" },
  DUPLICATE: { bg: "bg-flame-500 text-ink-950", key: "conductor.resDuplicate", help: "conductor.helpDuplicate" },
  NON_VERIFIED: { bg: "bg-orange-600 text-white", key: "conductor.resNonVerified", help: "conductor.helpNonVerified" },
  INVALID: { bg: "bg-danger-600 text-white", key: "conductor.resInvalid", help: "conductor.helpInvalid" },
};

export function Scan({ data }: { data: ConsoleData }) {
  const { t, bump, online } = useApp();
  const [camera, setCamera] = useState(true);
  const [shown, setShown] = useState<{ d: ScanDecision; n: number } | null>(null);
  const [code, setCode] = useState("");
  const busy = useRef(false);

  async function handle(raw: string) {
    if (busy.current) return;
    busy.current = true;
    try {
      const d = await recordScan(data.manifest, raw);
      feedback(d.result);
      setShown((s) => ({ d, n: (s?.n ?? 0) + 1 }));
      await data.reload();
      bump();
    } finally {
      busy.current = false;
    }
  }

  // a successful boarding clears itself so the next passenger can step up; problems stay until acknowledged
  useEffect(() => {
    if (!shown || shown.d.result !== "CHECKED_IN") return;
    const id = setTimeout(() => setShown(null), 1500);
    return () => clearTimeout(id);
  }, [shown]);

  const look = shown ? LOOK[shown.d.result] : null;
  const p = shown?.d.passenger;

  return (
    <div className="space-y-3 p-3">
      {camera ? <Camera onCode={(c) => void handle(c)} /> : null}
      <button onClick={() => setCamera((c) => !c)} className="h-11 w-full rounded-xl bg-white text-sm font-bold ring-1 ring-ink-900/10">{camera ? t("conductor.stopCamera") : t("conductor.startCamera")}</button>

      <form onSubmit={(e) => { e.preventDefault(); if (code.trim()) { void handle(code); setCode(""); } }} className="flex gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t("conductor.manualEntry")} aria-label={t("conductor.manualEntry")} autoCapitalize="off" autoCorrect="off" spellCheck={false} className="h-12 min-w-0 flex-1 rounded-xl border border-ink-300 bg-white px-3 font-mono text-sm" />
        <button type="submit" className="h-12 rounded-xl bg-ink-900 px-5 text-sm font-extrabold uppercase text-white">{t("conductor.check")}</button>
      </form>

      {shown && look ? (
        <div role="alertdialog" aria-live="assertive" aria-label={t(look.key as never)} onClick={() => setShown(null)} className={cn("pop fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-6 text-center", look.bg)}>
          <p className="text-4xl font-black uppercase leading-tight">{t(look.key as never)}</p>
          {p ? (
            <div>
              <p className="text-5xl font-black tabular-nums">{p.seat}</p>
              <p className="mt-1 text-2xl font-bold">{p.name}</p>
              <p className="text-sm font-semibold opacity-90">{p.nationality} · {p.reference} · {p.from} → {p.to}</p>
            </div>
          ) : null}
          {look.help ? <p className="max-w-xs text-lg font-semibold">{t(look.help as never)}</p> : null}
          {!online && shown.d.result !== "INVALID" ? <p className="max-w-xs rounded-lg bg-black/20 px-3 py-2 text-sm font-semibold">{t("conductor.helpPendingSync")}</p> : null}
          {shown.d.result !== "CHECKED_IN" ? <p className="mt-2 rounded-xl bg-white/20 px-6 py-3 text-base font-extrabold uppercase">{t("conductor.nextPassenger")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
